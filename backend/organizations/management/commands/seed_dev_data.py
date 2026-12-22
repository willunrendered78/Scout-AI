"""Create SYNTHETIC demonstration data for LOCAL DEVELOPMENT only.

    docker compose run --rm backend python manage.py seed_dev_data

Prompts for one password shared by all synthetic users (or pass --password). Refuses to
run unless DEBUG is True. Idempotent: records are matched by name and updated in place,
never duplicated. Every business, person, phone number, email and website is fictional
(".test" domains, 555-01xx numbers) and marked "[Synthetic demo data]".
"""
import getpass
from datetime import date, timedelta
from decimal import Decimal

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from organizations import services
from organizations.models import (
    AccessType,
    AgreementStatus,
    Membership,
    OnboardingStatus,
    Organization,
    OrganizationKind,
    OrganizationStatus,
    Role,
    ServiceAgreement,
)
from prospects.models import Prospect, ProspectStage
from prospects.services import change_stage, convert_prospect_to_client, record_activity

MARK = "[Synthetic demo data]"
AGENCY = "ScoutAI Dev Agency (synthetic)"

USERS = {
    # username: (first name, last name)
    "dev_agency_owner": ("Avery", "Synthetic"),
    "dev_agency_admin": ("Blake", "Synthetic"),
    "dev_agency_staff": ("Casey", "Synthetic"),
    "dev_hvac_owner": ("Devon", "Synthetic"),
    "dev_hvac_viewer": ("Emery", "Synthetic"),
    "dev_plumbing_owner": ("Finley", "Synthetic"),
    "dev_legal_owner": ("Harper", "Synthetic"),
}
AGENCY_ROLES = {"dev_agency_owner": Role.OWNER, "dev_agency_admin": Role.ADMIN, "dev_agency_staff": Role.STAFF}

# Prospects owned by dev_agency_owner: (name, industry, category, city, stage, est. monthly $, lat, lng)
PROSPECTS = [
    ("Synthetic Peak Air Conditioning", "hvac", "Residential HVAC", "Raleigh", "new", 650, "35.7796", "-78.6382"),
    ("Synthetic Triangle Heat Pumps", "hvac", "Heat pump installer", "Cary", "researched", 700, "35.7915", "-78.7811"),
    ("Synthetic Oakwood Furnace Repair", "hvac", "Furnace repair", "Durham", "audited", 600, "35.9940", "-78.8986"),
    ("Synthetic Capital Cooling", "hvac", "Commercial HVAC", "Raleigh", "outreach_drafted", 950, "35.8032", "-78.6440"),
    ("Synthetic Brightside HVAC", "hvac", "Residential HVAC", "Wake Forest", "discovery_call_scheduled", 750, "35.9799", "-78.5097"),
    ("Synthetic Clearwater Plumbing", "plumbing", "Residential plumbing", "Raleigh", "contacted", 550, "35.7721", "-78.6386"),
    ("Synthetic Pipeline Pros", "plumbing", "Drain cleaning", "Garner", "follow_up_required", 500, "35.7113", "-78.6142"),
    ("Synthetic Rapid Rooter", "plumbing", "Emergency plumbing", "Apex", "proposal_sent", 600, "35.7327", "-78.8503"),
    ("Synthetic Hometown Water Heaters", "plumbing", "Water heater service", "Durham", "lost", 450, "35.9886", "-78.9072"),
    ("Synthetic Main Street Family Law", "legal", "Family law", "Raleigh", "researched", 1200, "35.7780", "-78.6390"),
    ("Synthetic Harbor Injury Attorneys", "legal", "Personal injury", "Durham", "negotiating", 1500, "35.9960", "-78.9010"),
    ("Synthetic Elm Estate Planning", "legal", "Estate planning", "Chapel Hill", "contacted", 900, "35.9132", "-79.0558"),
]
STAFF_PROSPECTS = [
    ("Synthetic Northside Plumbing (staff)", "plumbing", "Residential plumbing", "Raleigh", "new", 500, "35.8600", "-78.6200"),
]

# Clients: (name, industry, status, onboarding status, monthly $, start offset days, converted from prospect?)
CLIENTS = [
    ("Synthetic Comfort HVAC", "hvac", OrganizationStatus.ACTIVE, OnboardingStatus.COMPLETED, 899, -120, True),
    ("Synthetic Summit Heating & Air", "hvac", OrganizationStatus.ACTIVE, OnboardingStatus.COMPLETED, 749, -60, True),
    ("Synthetic Flow Plumbing", "plumbing", OrganizationStatus.ACTIVE, OnboardingStatus.COMPLETED, 649, -90, False),
    ("Synthetic Legal Partners", "legal", OrganizationStatus.ONBOARDING, OnboardingStatus.IN_PROGRESS, 1200, 14, False),
]
CLIENT_USERS = [
    ("dev_hvac_owner", "Synthetic Comfort HVAC", Role.OWNER),
    ("dev_hvac_viewer", "Synthetic Comfort HVAC", Role.VIEWER),
    ("dev_plumbing_owner", "Synthetic Flow Plumbing", Role.OWNER),
    ("dev_legal_owner", "Synthetic Legal Partners", Role.OWNER),
]


def slug_phone(index):
    return f"919-555-01{index:02d}"


def site(name):
    words = name.replace("Synthetic ", "").replace("&", "and").lower().split()
    return "https://" + "-".join(w.strip("()") for w in words[:3]) + ".example.test"


class Command(BaseCommand):
    help = "Create synthetic agency, prospects, clients and agreements (local development only)."

    def add_arguments(self, parser):
        parser.add_argument("--password", help="Password for all synthetic users (prompted if omitted).")

    def handle(self, *args, **options):
        if not settings.DEBUG:
            raise CommandError("seed_dev_data only runs with DEBUG=True (local development).")
        password = options.get("password") or getpass.getpass("Password for synthetic dev users: ")
        try:
            validate_password(password)
        except ValidationError as exc:
            raise CommandError(" ".join(exc.messages))

        with transaction.atomic():
            users = self._users(password)
            agency = self._agency(users)
            owner_m = Membership.objects.get(user=users["dev_agency_owner"], organization=agency)
            admin_m = Membership.objects.get(user=users["dev_agency_admin"], organization=agency)
            for index, row in enumerate(PROSPECTS, start=1):
                self._prospect(agency, users["dev_agency_owner"], index, row)
            for index, row in enumerate(STAFF_PROSPECTS, start=50):
                self._prospect(agency, users["dev_agency_staff"], index, row)
            clients = {row[0]: self._client(agency, owner_m, admin_m, users, i, row) for i, row in enumerate(CLIENTS, start=20)}
            for username, client_name, role in CLIENT_USERS:
                Membership.objects.get_or_create(user=users[username], organization=clients[client_name],
                                                 defaults={"role": role})
            staff_m = Membership.objects.get(user=users["dev_agency_staff"], organization=agency)
            comfort = clients["Synthetic Comfort HVAC"]
            if not Membership.objects.filter(user=staff_m.user, organization=comfort).exists():
                services.grant_managed_access(agency_membership=owner_m, client=comfort,
                                              agency_member=staff_m, role=Role.STAFF)

        mrr = services.calculate_mrr(agency)
        self.stdout.write(self.style.SUCCESS(f"Synthetic development data is ready in {AGENCY}."))
        self.stdout.write(f"  Prospects: {Prospect.objects.filter(organization=agency).count()} "
                          f"| Clients: {agency.managed_clients.count()} "
                          f"| Projected MRR: ${mrr['projected_mrr_cents'] / 100:,.2f}"
                          f" (+ ${mrr['scheduled_mrr_cents'] / 100:,.2f} scheduled)")
        self.stdout.write("  Users (all share the password you entered):")
        for username in USERS:
            orgs = ", ".join(
                f"{m.organization.name} [{m.role}{', managed' if m.access_type == AccessType.MANAGED_SERVICE else ''}]"
                for m in Membership.objects.active().filter(user__username=username).select_related("organization")
            )
            self.stdout.write(f"    {username:20} {orgs}")

    # ----------------------------------------------------------------------- parts

    def _users(self, password):
        User = get_user_model()
        users = {}
        for username, (first, last) in USERS.items():
            user, _ = User.objects.get_or_create(username=username, defaults={"email": f"{username}@example.test"})
            user.first_name, user.last_name, user.email = first, last, f"{username}@example.test"
            user.set_password(password)
            user.save()
            users[username] = user
        return users

    def _agency(self, users):
        agency = Organization.objects.filter(kind=OrganizationKind.AGENCY, name__in=[AGENCY, "ScoutAI Dev Agency"]).first()
        if agency is None:
            agency = services.create_agency_organization(name=AGENCY, owner=users["dev_agency_owner"])
        elif agency.name != AGENCY:
            agency.name = AGENCY  # rename the B1 seed's agency instead of creating a second one
            agency.save(update_fields=["name", "updated_at"])
        for username, role in AGENCY_ROLES.items():
            membership, created = Membership.objects.get_or_create(
                user=users[username], organization=agency, defaults={"role": role})
            if not created and (membership.role != role or not membership.is_active):
                membership.role, membership.is_active, membership.revoked_at = role, True, None
                membership.save()
        return agency

    def _prospect(self, agency, owner, index, row):
        name, industry, category, city, stage, monthly, lat, lng = row
        prospect, created = Prospect.objects.get_or_create(
            organization=agency, owner=owner, business_name=name,
            defaults=dict(
                industry=industry, category=category, city=city, state="NC",
                zip_code="27601", street_address=f"{100 + index} Example Street",
                contact_name=f"Contact {index} Synthetic", phone=slug_phone(index),
                email=f"contact{index}@example.test", website_url=site(name),
                latitude=Decimal(lat), longitude=Decimal(lng),
                estimated_monthly_value_cents=monthly * 100,
                next_follow_up_date=date.today() + timedelta(days=index % 10 + 1),
                google_place_id=f"synthetic-place-{index}", notes=MARK,
            ),
        )
        if created:
            record_activity(prospect=prospect, kind="created", actor=owner, to_stage=ProspectStage.NEW,
                            note=MARK)
            if stage != ProspectStage.NEW:
                change_stage(prospect=prospect, new_stage=stage, actor=owner, note=f"{MARK} seeded stage")
        return prospect

    def _client(self, agency, owner_m, admin_m, users, index, row):
        name, industry, status, onboarding, monthly, start_offset, converted = row
        client = Organization.objects.filter(name=name, managed_by=agency).first()
        start = timezone.localdate() + timedelta(days=start_offset)
        if client is None:
            if converted:
                prospect = self._prospect(agency, users["dev_agency_owner"], index, (
                    f"{name}", industry, "Residential HVAC" if industry == "hvac" else "Services",
                    "Raleigh", ProspectStage.NEGOTIATING, monthly, "35.7800", "-78.6400"))
                client = convert_prospect_to_client(
                    agency_membership=owner_m, prospect=prospect, monthly_fee_cents=monthly * 100,
                    account_manager=admin_m, contract_start_date=start,
                )
            else:
                client = services.create_client_organization(
                    agency=agency, name=name, industry=industry, created_by=owner_m.user,
                    website_url=site(name), primary_contact_name=f"Primary {index} Synthetic",
                    primary_contact_email=f"primary{index}@example.test",
                    primary_contact_phone=slug_phone(index), account_manager=admin_m,
                    contract_start_date=start, internal_notes=MARK,
                )
        if not ServiceAgreement.objects.filter(organization=client).exists():
            ServiceAgreement.objects.create(
                organization=client, agency=agency, monthly_fee_cents=monthly * 100,
                status=AgreementStatus.ACTIVE, start_date=start, notes=MARK, created_by=owner_m.user,
            )
        client.status = status
        client.save(update_fields=["status", "updated_at"])
        profile = client.client_profile
        profile.onboarding_status = onboarding
        if onboarding == OnboardingStatus.COMPLETED:
            profile.onboarding_checklist = [{**item, "done": True} for item in profile.onboarding_checklist]
        if MARK not in profile.internal_notes:
            profile.internal_notes = f"{profile.internal_notes} {MARK}".strip()
        profile.save()
        return client
