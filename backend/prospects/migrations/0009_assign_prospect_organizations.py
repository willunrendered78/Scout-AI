"""Assign every existing prospect to an agency organization and backfill its stage.

Rule per prospect owner (counting only ACTIVE, DIRECT memberships in AGENCY orgs):
  * exactly one agency membership -> use that agency (no duplicate organizations)
  * no memberships at all          -> create a personal agency with the owner as OWNER
  * anything else (several agencies, or only client memberships)
                                   -> leave organization NULL. Nothing is guessed.
    Migration 0010 then stops with instructions until a person resolves it with
    `python manage.py assign_prospect_organization`.

Ownership (`owner`) and all original fields are untouched.

Stage backfill from existing data: contacted -> "contacted"; else has an outreach draft
-> "outreach_drafted"; else has a website finding -> "audited"; else "new".

Reverse: clears `organization` (and resets stage to "new"). Organizations created here are
kept, so reversing never deletes data and re-applying reuses them instead of duplicating.
"""
from django.db import migrations
from django.utils.text import slugify


def _unique_slug(Organization, name):
    base = slugify(name)[:70] or "organization"
    slug, n = base, 2
    while Organization.objects.filter(slug=slug).exists():
        slug = f"{base}-{n}"
        n += 1
    return slug


def assign_organizations(apps, schema_editor):
    Prospect = apps.get_model("prospects", "Prospect")
    Organization = apps.get_model("organizations", "Organization")
    Membership = apps.get_model("organizations", "Membership")
    User = apps.get_model("auth", "User")

    unresolved = []
    owner_ids = Prospect.objects.filter(organization__isnull=True).values_list("owner_id", flat=True).distinct()
    for owner_id in owner_ids:
        agency_ids = list(
            Membership.objects.filter(
                user_id=owner_id, is_active=True, user__is_active=True, access_type="direct",
                organization__kind="agency",
            ).values_list("organization_id", flat=True)
        )
        if len(agency_ids) == 1:
            agency_id = agency_ids[0]
        elif not agency_ids and not Membership.objects.filter(user_id=owner_id).exists():
            user = User.objects.get(pk=owner_id)
            name = f"{user.username} (personal agency)"
            agency = Organization.objects.create(
                name=name, slug=_unique_slug(Organization, name), kind="agency",
                industry="other", status="active", timezone="America/New_York",
            )
            Membership.objects.create(user_id=owner_id, organization=agency, role="owner",
                                      access_type="direct", is_active=True)
            agency_id = agency.pk
        else:
            unresolved.append(owner_id)
            continue
        Prospect.objects.filter(owner_id=owner_id, organization__isnull=True).update(organization_id=agency_id)

    if unresolved:
        print(
            f"\n  prospects.0009: {len(unresolved)} prospect owner(s) need a manual organization "
            f"choice (user ids: {sorted(unresolved)}). Run "
            "`python manage.py assign_prospect_organization --owner <username> --organization <id>` "
            "before migrating further."
        )


def backfill_stages(apps, schema_editor):
    Prospect = apps.get_model("prospects", "Prospect")
    WebSiteFinding = apps.get_model("prospects", "WebSiteFinding")
    OutreachDraft = apps.get_model("prospects", "OutreachDraft")
    with_draft = set(OutreachDraft.objects.values_list("finding__prospect_id", flat=True))
    with_finding = set(WebSiteFinding.objects.values_list("prospect_id", flat=True))
    for prospect in Prospect.objects.all().only("pk", "contacted", "stage"):
        if prospect.contacted:
            stage = "contacted"
        elif prospect.pk in with_draft:
            stage = "outreach_drafted"
        elif prospect.pk in with_finding:
            stage = "audited"
        else:
            stage = "new"
        if prospect.stage != stage:
            Prospect.objects.filter(pk=prospect.pk).update(stage=stage)


def unassign(apps, schema_editor):
    Prospect = apps.get_model("prospects", "Prospect")
    Prospect.objects.update(organization=None, stage="new")


class Migration(migrations.Migration):
    dependencies = [
        ("prospects", "0008_organization_pipeline_fields"),
        ("organizations", "0004_finalize_managed_service"),
    ]

    operations = [
        migrations.RunPython(assign_organizations, unassign),
        migrations.RunPython(backfill_stages, migrations.RunPython.noop),
    ]
