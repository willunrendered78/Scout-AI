"""Assign a prospect owner's unassigned prospects to one of their agencies.

Used only when migration prospects.0009 could not decide automatically (the owner belongs
to several agencies, or only to client organizations). Run between 0009 and 0010:

    python manage.py migrate prospects 0009
    python manage.py assign_prospect_organization --owner alice --organization 3
    python manage.py migrate
"""
from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db import connection, transaction

from core.audit import record_audit_event
from organizations.models import AccessType, Membership, Organization, OrganizationKind


class Command(BaseCommand):
    help = "Assign a prospect owner's unassigned prospects to an agency they belong to."

    def add_arguments(self, parser):
        parser.add_argument("--owner", required=True, help="Username of the prospect owner.")
        parser.add_argument("--organization", required=True, type=int, help="Agency organization id.")

    def handle(self, *args, owner, organization, **options):
        user = get_user_model().objects.filter(username=owner).first()
        if user is None:
            raise CommandError(f"No user named {owner!r}.")
        agency = Organization.objects.filter(pk=organization, kind=OrganizationKind.AGENCY).first()
        if agency is None:
            raise CommandError(f"Organization {organization} is not an agency.")
        if not Membership.objects.filter(
            user=user, organization=agency, is_active=True, access_type=AccessType.DIRECT
        ).exists():
            raise CommandError(f"{owner} is not an active member of {agency.name}.")
        # Raw SQL so this works between migrations 0009 and 0010, whatever the model says.
        with transaction.atomic(), connection.cursor() as cursor:
            cursor.execute(
                "UPDATE prospects_prospect SET organization_id = %s "
                "WHERE owner_id = %s AND organization_id IS NULL",
                [agency.pk, user.pk],
            )
            count = cursor.rowcount
            record_audit_event(
                action="prospects.organization_assigned", organization=agency,
                metadata={"owner_id": user.pk, "count": count},
            )
        self.stdout.write(self.style.SUCCESS(f"Assigned {count} prospect(s) owned by {owner} to {agency.name}."))
