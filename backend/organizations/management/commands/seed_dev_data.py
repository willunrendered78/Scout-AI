"""Create synthetic organizations and users for LOCAL DEVELOPMENT only.

    docker compose run --rm backend python manage.py seed_dev_data

Prompts for a password shared by all synthetic users (or pass --password). Refuses to
run unless DEBUG is True. Idempotent: running it again changes nothing except, when a
password is supplied, resetting the synthetic users' passwords. All names and emails
are fictional (.test domain).
"""
import getpass

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from organizations.models import Membership, Organization, OrganizationKind, Role
from organizations.services import create_agency_organization, create_client_organization

AGENCY = "ScoutAI Dev Agency"
CLIENTS = [("Synthetic Comfort HVAC", "hvac"), ("Synthetic Flow Plumbing", "plumbing"),
           ("Synthetic Legal Partners", "legal")]
USERS = [
    # username, organization name (None = agency), role
    ("dev_agency_owner", None, Role.OWNER),
    ("dev_agency_staff", None, Role.STAFF),
    ("dev_hvac_owner", "Synthetic Comfort HVAC", Role.OWNER),
    ("dev_hvac_viewer", "Synthetic Comfort HVAC", Role.VIEWER),
    ("dev_plumbing_owner", "Synthetic Flow Plumbing", Role.OWNER),
]


class Command(BaseCommand):
    help = "Create synthetic agency/client organizations and users (local development only)."

    def add_arguments(self, parser):
        parser.add_argument("--password", help="Password for all synthetic users (prompted if omitted).")

    def handle(self, *args, **options):
        if not settings.DEBUG:
            raise CommandError("seed_dev_data only runs with DEBUG=True (local development).")

        password = options.get("password")
        if not password:
            password = getpass.getpass("Password for synthetic dev users: ")
        try:
            validate_password(password)
        except ValidationError as exc:
            raise CommandError(" ".join(exc.messages))

        with transaction.atomic():
            users = {}
            User = get_user_model()
            for username, _, _ in USERS:
                user, _ = User.objects.get_or_create(
                    username=username, defaults={"email": f"{username}@example.test"}
                )
                user.set_password(password)
                user.save()
                users[username] = user

            agency = Organization.objects.filter(name=AGENCY, kind=OrganizationKind.AGENCY).first()
            if agency is None:
                agency = create_agency_organization(name=AGENCY, owner=users["dev_agency_owner"])
            orgs = {None: agency}
            for name, industry in CLIENTS:
                client = Organization.objects.filter(name=name, managed_by=agency).first()
                if client is None:
                    client = create_client_organization(
                        agency=agency, name=name, industry=industry, created_by=users["dev_agency_owner"]
                    )
                orgs[name] = client

            for username, org_name, role in USERS:
                Membership.objects.get_or_create(
                    user=users[username], organization=orgs[org_name], defaults={"role": role}
                )

        self.stdout.write(self.style.SUCCESS("Synthetic development data is ready:"))
        for username, org_name, role in USERS:
            self.stdout.write(f"  {username:22} {role:7} {org_name or AGENCY}")
        self.stdout.write("  (dev_agency_owner is also an owner of every synthetic client)")
