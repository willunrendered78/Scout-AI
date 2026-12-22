"""Finalize: re-add the status constraint with the new values, drop the old fee columns
(their data now lives in ServiceAgreement, copied by 0003)."""
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("organizations", "0003_managed_service_data"),
    ]

    operations = [
        migrations.AddConstraint(
            model_name='organization',
            constraint=models.CheckConstraint(condition=models.Q(('status__in', ['onboarding', 'active', 'paused', 'cancelled'])), name='org_status_valid'),
        ),
        migrations.RemoveField(
            model_name='clientprofile',
            name='monthly_fee_cents',
        ),
        migrations.RemoveField(
            model_name='clientprofile',
            name='setup_fee_cents',
        ),
    ]
