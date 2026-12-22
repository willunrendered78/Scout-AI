"""Data step of the managed-service change (kept separate from schema changes: Postgres
cannot ALTER a table that has pending row updates in the same transaction).

* status "churned" -> "cancelled"
* onboarding checklist object -> list of {key, label, done}
* B1 agency creator memberships in client orgs -> managed-service admin access
* ClientProfile fees -> ServiceAgreement rows (reverse copies them back)
"""
from django.db import migrations

DEFAULT_CHECKLIST = [
    ("kickoff_call", "Kickoff call completed"),
    ("primary_contact_confirmed", "Primary contact confirmed"),
    ("service_area_recorded", "Service area and business hours recorded"),
    ("lead_sources_identified", "Lead sources identified"),
    ("booking_link_configured", "Booking link configured"),
    ("client_users_invited", "Client users invited"),
    ("reporting_baseline_captured", "Reporting baseline captured"),
]


def churned_to_cancelled(apps, schema_editor):
    apps.get_model("organizations", "Organization").objects.filter(status="churned").update(status="cancelled")


def cancelled_to_churned(apps, schema_editor):
    apps.get_model("organizations", "Organization").objects.filter(status="cancelled").update(status="churned")


def checklist_dict_to_list(apps, schema_editor):
    ClientProfile = apps.get_model("organizations", "ClientProfile")
    for profile in ClientProfile.objects.all():
        old = profile.onboarding_checklist
        if isinstance(old, list):
            continue
        items = [{"key": k, "label": label, "done": False} for k, label in DEFAULT_CHECKLIST]
        if isinstance(old, dict):
            # Preserve any existing true/false answers keyed by item key.
            for item in items:
                if isinstance(old.get(item["key"]), bool):
                    item["done"] = old[item["key"]]
            known = {k for k, _ in DEFAULT_CHECKLIST}
            for key, value in old.items():
                if key not in known:
                    items.append({"key": str(key), "label": str(key), "done": bool(value)})
        profile.onboarding_checklist = items
        profile.save(update_fields=["onboarding_checklist"])


def checklist_list_to_dict(apps, schema_editor):
    ClientProfile = apps.get_model("organizations", "ClientProfile")
    for profile in ClientProfile.objects.all():
        if isinstance(profile.onboarding_checklist, list):
            profile.onboarding_checklist = {
                item.get("key"): bool(item.get("done")) for item in profile.onboarding_checklist
                if isinstance(item, dict) and item.get("key")
            }
            profile.save(update_fields=["onboarding_checklist"])


def agency_creators_to_managed_service(apps, schema_editor):
    """B1 gave the agency user who created a client a DIRECT owner membership there
    (recognisable because B1 set invited_by = the user themself). Under the managed-service
    model that access becomes MANAGED_SERVICE admin access. Real client members (invited by
    someone else) are left untouched, even if they also belong to the agency."""
    Membership = apps.get_model("organizations", "Membership")
    for membership in Membership.objects.filter(organization__kind="client", access_type="direct"):
        agency_id = membership.organization.managed_by_id
        is_creator_grant = membership.invited_by_id == membership.user_id
        if agency_id and is_creator_grant and Membership.objects.filter(
            user_id=membership.user_id, organization_id=agency_id, access_type="direct"
        ).exists():
            membership.access_type = "managed_service"
            if membership.role == "owner":
                membership.role = "admin"
            membership.save(update_fields=["access_type", "role"])


def managed_service_to_agency_creators(apps, schema_editor):
    Membership = apps.get_model("organizations", "Membership")
    for membership in Membership.objects.filter(access_type="managed_service"):
        membership.access_type = "direct"
        if membership.invited_by_id == membership.user_id and membership.role == "admin":
            membership.role = "owner"  # restore the B1 creator grant exactly
        membership.save(update_fields=["access_type", "role"])


def fees_to_agreements(apps, schema_editor):
    ClientProfile = apps.get_model("organizations", "ClientProfile")
    ServiceAgreement = apps.get_model("organizations", "ServiceAgreement")
    import datetime

    for profile in ClientProfile.objects.select_related("organization"):
        org = profile.organization
        if not profile.monthly_fee_cents:
            continue
        if not org.managed_by_id:
            # 0004 drops the fee columns; never lose a fee silently.
            raise RuntimeError(
                f"Client organization {org.pk} has a fee but no managing agency. Set managed_by "
                "(or clear the fee deliberately) before migrating."
            )
        start = profile.contract_start_date or org.created_at.date() or datetime.date.today()
        ServiceAgreement.objects.create(
            organization=org, agency_id=org.managed_by_id, name="Managed service",
            monthly_fee_cents=profile.monthly_fee_cents, setup_fee_cents=profile.setup_fee_cents,
            status="ended" if org.status in ("churned", "cancelled") else "active",
            start_date=start, end_date=start if org.status in ("churned", "cancelled") else None,
            notes="Migrated from ClientProfile fees (organizations.0002).",
        )


def agreements_to_fees(apps, schema_editor):
    ClientProfile = apps.get_model("organizations", "ClientProfile")
    ServiceAgreement = apps.get_model("organizations", "ServiceAgreement")
    for profile in ClientProfile.objects.all():
        agreement = (
            ServiceAgreement.objects.filter(organization_id=profile.organization_id)
            .order_by("status", "-start_date").first()  # "active" sorts before "ended"/"paused"
        )
        if agreement:
            profile.monthly_fee_cents = agreement.monthly_fee_cents
            profile.setup_fee_cents = agreement.setup_fee_cents
            profile.save(update_fields=["monthly_fee_cents", "setup_fee_cents"])


class Migration(migrations.Migration):
    dependencies = [
        ("organizations", "0002_managed_service_and_agreements"),
    ]

    operations = [
        migrations.RunPython(churned_to_cancelled, cancelled_to_churned),
        migrations.RunPython(checklist_dict_to_list, checklist_list_to_dict),
        migrations.RunPython(agency_creators_to_managed_service, managed_service_to_agency_creators),
        migrations.RunPython(fees_to_agreements, agreements_to_fees),
    ]
