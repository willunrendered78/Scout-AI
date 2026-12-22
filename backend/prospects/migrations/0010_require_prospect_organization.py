"""Make Prospect.organization required.

Stops with instructions (and changes nothing) if any prospect is still unassigned after
0009, so an ambiguous organization is never chosen silently.
"""
import django.db.models.deletion
from django.db import migrations, models


def ensure_all_assigned(apps, schema_editor):
    Prospect = apps.get_model("prospects", "Prospect")
    missing = Prospect.objects.filter(organization__isnull=True)
    if missing.exists():
        owners = sorted(set(missing.values_list("owner__username", flat=True)))
        raise RuntimeError(
            f"{missing.count()} prospect(s) have no agency organization (owners: {', '.join(owners)}). "
            "These owners belong to several agencies (or only to client organizations), so the "
            "migration will not guess. For each owner run:\n"
            "  python manage.py assign_prospect_organization --owner <username> --organization <agency id>\n"
            "then run `python manage.py migrate` again."
        )


class Migration(migrations.Migration):
    dependencies = [
        ("prospects", "0009_assign_prospect_organizations"),
    ]

    operations = [
        migrations.RunPython(ensure_all_assigned, migrations.RunPython.noop),
        migrations.AlterField(
            model_name="prospect",
            name="organization",
            field=models.ForeignKey(
                blank=True, on_delete=django.db.models.deletion.PROTECT, related_name="prospects",
                to="organizations.organization",
            ),
        ),
    ]
