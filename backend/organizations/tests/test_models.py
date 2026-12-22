from datetime import timedelta

from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.test import TestCase
from django.utils import timezone

from organizations.models import (
    ClientProfile,
    Invitation,
    Membership,
    Organization,
    OrganizationKind,
    Role,
    hash_invitation_token,
)

from .factories import add_member, make_agency, make_client, make_user


class OrganizationConstraintTests(TestCase):
    """Database constraints are the last line of defence: they hold even if a bug in
    Python code tries to save bad data."""

    def setUp(self):
        self.owner = make_user()
        self.agency = make_agency(owner=self.owner)

    def assert_db_rejects(self, fn):
        with self.assertRaises(IntegrityError), transaction.atomic():
            fn()

    def test_agency_cannot_be_managed(self):
        other_agency = make_agency()
        self.agency.managed_by = other_agency
        self.assert_db_rejects(self.agency.save)

    def test_organization_cannot_manage_itself(self):
        client = make_client(self.agency, self.owner)
        client.managed_by_id = client.pk
        self.assert_db_rejects(client.save)

    def test_invalid_kind_industry_and_status_are_rejected(self):
        for field, value in (("kind", "partner"), ("industry", "dentistry"), ("status", "deleted")):
            with self.subTest(field=field):
                org = Organization(name="X", slug=f"x-{field}", kind=OrganizationKind.AGENCY)
                setattr(org, field, value)
                self.assert_db_rejects(org.save)

    def test_slug_is_unique(self):
        self.assert_db_rejects(
            lambda: Organization.objects.create(name="Dup", slug=self.agency.slug, kind="agency")
        )

    def test_manager_must_be_an_agency(self):
        client_a = make_client(self.agency, self.owner)
        client_b = make_client(self.agency, self.owner)
        client_b.managed_by = client_a
        with self.assertRaises(ValidationError):
            client_b.full_clean()

    def test_timezone_is_validated(self):
        self.agency.timezone = "Mars/Olympus_Mons"
        with self.assertRaises(ValidationError):
            self.agency.full_clean()

    def test_industries_include_law_firms(self):
        self.assertEqual(
            sorted(Organization._meta.get_field("industry").choices),
            sorted([("hvac", "HVAC"), ("plumbing", "Plumbing"), ("legal", "Legal"), ("other", "Other")]),
        )


class MembershipConstraintTests(TestCase):
    def setUp(self):
        self.user = make_user()
        self.agency = make_agency(owner=self.user)

    def test_one_membership_per_user_and_organization(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            add_member(self.user, self.agency, Role.STAFF)

    def test_invalid_role_is_rejected(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            add_member(make_user(), self.agency, "superadmin")

    def test_revocation_fields_must_agree(self):
        membership = Membership.objects.get(user=self.user)
        membership.is_active = False  # revoked without a timestamp
        with self.assertRaises(IntegrityError), transaction.atomic():
            membership.save()

    def test_active_excludes_revoked_memberships_and_disabled_users(self):
        revoked = add_member(make_user(), self.agency, Role.STAFF)
        revoked.is_active, revoked.revoked_at = False, timezone.now()
        revoked.save()
        disabled_user = make_user(is_active=False)
        add_member(disabled_user, self.agency, Role.STAFF)
        self.assertEqual(
            list(Membership.objects.active().filter(organization=self.agency).values_list("user", flat=True)),
            [self.user.pk],
        )

    def test_role_ranking(self):
        membership = Membership.objects.get(user=self.user)
        self.assertTrue(membership.has_role(Role.ADMIN))
        membership.role = Role.VIEWER
        self.assertFalse(membership.has_role(Role.STAFF))
        self.assertTrue(membership.has_role(Role.VIEWER))


class ClientProfileTests(TestCase):
    def setUp(self):
        self.owner = make_user()
        self.agency = make_agency(owner=self.owner)
        self.client_org = make_client(self.agency, self.owner)

    def test_client_creation_makes_profile_and_explicit_membership(self):
        self.assertEqual(self.client_org.kind, OrganizationKind.CLIENT)
        self.assertEqual(self.client_org.managed_by, self.agency)
        self.assertTrue(ClientProfile.objects.filter(organization=self.client_org).exists())
        self.assertTrue(
            Membership.objects.active().filter(user=self.owner, organization=self.client_org).exists()
        )

    def test_account_manager_must_belong_to_managing_agency(self):
        profile = self.client_org.client_profile
        profile.account_manager = Membership.objects.get(user=self.owner, organization=self.client_org)
        with self.assertRaises(ValidationError):
            profile.full_clean()
        profile.account_manager = Membership.objects.get(user=self.owner, organization=self.agency)
        profile.full_clean()

    def test_profile_only_for_client_organizations(self):
        with self.assertRaises(ValidationError):
            ClientProfile(organization=self.agency).full_clean()


class InvitationConstraintTests(TestCase):
    def setUp(self):
        self.owner = make_user()
        self.agency = make_agency(owner=self.owner)

    def make_invitation(self, email="new@example.test", **extra):
        return Invitation.objects.create(
            organization=self.agency, email=email, role=Role.STAFF,
            token_hash=hash_invitation_token(Invitation.new_token()), invited_by=self.owner,
            expires_at=timezone.now() + timedelta(days=7), **extra,
        )

    def test_one_pending_invitation_per_email(self):
        self.make_invitation()
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.make_invitation()

    def test_cannot_be_both_accepted_and_revoked(self):
        invitation = self.make_invitation()
        invitation.accepted_at = invitation.revoked_at = timezone.now()
        with self.assertRaises(IntegrityError), transaction.atomic():
            invitation.save()

    def test_status(self):
        invitation = self.make_invitation()
        self.assertEqual(invitation.status, "pending")
        invitation.expires_at = timezone.now() - timedelta(seconds=1)
        self.assertEqual(invitation.status, "expired")
        invitation.revoked_at = timezone.now()
        self.assertEqual(invitation.status, "revoked")
