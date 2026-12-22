"""Role management, escalation attempts, client-profile confidentiality and audit logging."""
from django.test import TestCase
from rest_framework.test import APIClient

from core.models import AuditLog
from django.utils import timezone

from organizations import services
from organizations.models import Membership, Role, ServiceAgreement
from organizations.tenancy import get_active_membership

from .factories import add_member, make_agency, make_client, make_user


class RoleEscalationTests(TestCase):
    def setUp(self):
        self.owner = make_user("r_owner")
        self.agency = make_agency("Role Agency", owner=self.owner)
        self.admin = make_user("r_admin")
        self.staff = make_user("r_staff")
        self.admin_m = add_member(self.admin, self.agency, Role.ADMIN)
        self.staff_m = add_member(self.staff, self.agency, Role.STAFF)
        self.owner_m = Membership.objects.get(user=self.owner, organization=self.agency)

    def patch_role(self, actor, membership, role):
        client = APIClient()
        client.force_authenticate(actor)
        return client.patch(
            f"/api/orgs/{self.agency.pk}/members/{membership.pk}/", {"role": role}, format="json"
        )

    def revoke(self, actor, membership):
        client = APIClient()
        client.force_authenticate(actor)
        return client.post(f"/api/orgs/{self.agency.pk}/members/{membership.pk}/revoke/")

    def assert_role(self, membership, role):
        membership.refresh_from_db()
        self.assertEqual(membership.role, role)

    def test_staff_cannot_promote_themselves_or_others(self):
        self.assertEqual(self.patch_role(self.staff, self.staff_m, "admin").status_code, 403)
        self.assertEqual(self.patch_role(self.staff, self.admin_m, "owner").status_code, 403)
        self.assert_role(self.staff_m, Role.STAFF)

    def test_admin_cannot_change_own_role(self):
        self.assertEqual(self.patch_role(self.admin, self.admin_m, "owner").status_code, 403)
        self.assertEqual(self.patch_role(self.admin, self.admin_m, "viewer").status_code, 403)
        self.assert_role(self.admin_m, Role.ADMIN)

    def test_admin_cannot_grant_owner(self):
        self.assertEqual(self.patch_role(self.admin, self.staff_m, "owner").status_code, 403)
        self.assert_role(self.staff_m, Role.STAFF)

    def test_admin_cannot_demote_or_revoke_an_owner(self):
        self.assertEqual(self.patch_role(self.admin, self.owner_m, "viewer").status_code, 403)
        self.assertEqual(self.revoke(self.admin, self.owner_m).status_code, 403)
        self.owner_m.refresh_from_db()
        self.assertEqual((self.owner_m.role, self.owner_m.is_active), (Role.OWNER, True))

    def test_admin_can_manage_staff_and_viewers_only(self):
        # Owner decision (2026-12-21): admins manage staff/viewers; promoting to admin is owner-only.
        self.assertEqual(self.patch_role(self.admin, self.staff_m, "viewer").status_code, 200)
        self.assert_role(self.staff_m, Role.VIEWER)
        self.assertEqual(self.patch_role(self.admin, self.staff_m, "staff").status_code, 200)
        self.assert_role(self.staff_m, Role.STAFF)
        self.assertEqual(self.patch_role(self.admin, self.staff_m, "admin").status_code, 403)
        self.assert_role(self.staff_m, Role.STAFF)
        self.assertEqual(self.patch_role(self.owner, self.staff_m, "admin").status_code, 200)
        self.assert_role(self.staff_m, Role.ADMIN)

    def test_owner_can_promote_to_owner_and_cannot_revoke_self(self):
        self.assertEqual(self.patch_role(self.owner, self.admin_m, "owner").status_code, 200)
        self.assertEqual(self.revoke(self.owner, self.owner_m).status_code, 403)

    def test_invalid_role_value(self):
        self.assertEqual(self.patch_role(self.owner, self.staff_m, "superuser").status_code, 400)

    def test_role_changes_and_revocations_are_audited(self):
        self.patch_role(self.owner, self.staff_m, "viewer")
        self.revoke(self.owner, self.staff_m)
        change = AuditLog.objects.get(action="membership.role_changed")
        self.assertEqual(change.metadata, {"from": "staff", "to": "viewer", "user_id": self.staff.pk})
        self.assertEqual(change.actor, self.owner)
        self.assertEqual(change.organization, self.agency)
        self.assertTrue(AuditLog.objects.filter(action="membership.revoked", target_id=str(self.staff_m.pk)).exists())

    def test_actor_demoted_mid_request_cannot_finish_the_action(self):
        stale_actor = Membership.objects.get(pk=self.admin_m.pk)  # loaded as admin
        Membership.objects.filter(pk=self.admin_m.pk).update(role=Role.VIEWER)
        with self.assertRaises(services.PermissionDenied):
            services.change_member_role(actor_membership=stale_actor, target_membership=self.staff_m, new_role=Role.VIEWER)
        with self.assertRaises(services.PermissionDenied):
            services.create_invitation(actor_membership=stale_actor, email="x@example.test", role=Role.VIEWER)
        self.assert_role(self.staff_m, Role.STAFF)

    def test_actor_revoked_mid_request_cannot_finish_the_action(self):
        stale_actor = Membership.objects.get(pk=self.admin_m.pk)
        Membership.objects.filter(pk=self.admin_m.pk).update(is_active=False, revoked_at=timezone.now())
        with self.assertRaises(services.PermissionDenied):
            services.revoke_membership(actor_membership=stale_actor, target_membership=self.staff_m)
        self.staff_m.refresh_from_db()
        self.assertTrue(self.staff_m.is_active)

    def test_disabled_user_has_no_active_membership(self):
        # Independent of the authentication class: the membership lookup itself
        # ignores disabled accounts.
        self.staff.is_active = False
        self.staff.save()
        self.assertIsNone(get_active_membership(self.staff, self.agency.pk))
        client = APIClient()
        client.force_authenticate(self.staff)  # bypasses authentication checks
        self.assertEqual(client.get(f"/api/orgs/{self.agency.pk}/").status_code, 404)

    def test_revoked_membership_cannot_be_modified_further(self):
        self.revoke(self.owner, self.staff_m)
        self.assertEqual(self.patch_role(self.owner, self.staff_m, "admin").status_code, 404)
        self.staff_m.refresh_from_db()
        self.assertFalse(self.staff_m.is_active)


class ClientProfileConfidentialityTests(TestCase):
    """Fees, internal notes and subscription details are visible only to the managing
    agency's owners and admins — never to client users, agency staff, or other agencies."""

    def setUp(self):
        self.agency_owner = make_user("cp_owner")
        self.agency = make_agency("CP Agency", owner=self.agency_owner)
        self.agency_admin = make_user("cp_admin")
        self.agency_staff = make_user("cp_staff")
        add_member(self.agency_admin, self.agency, Role.ADMIN)
        add_member(self.agency_staff, self.agency, Role.STAFF)
        self.client_org = make_client(self.agency, self.agency_owner, industry="plumbing")
        profile = self.client_org.client_profile
        profile.internal_notes = "Synthetic internal note"
        profile.save()
        # Fees live in service agreements (B2); the profile reports the current fee.
        ServiceAgreement.objects.create(
            organization=self.client_org, agency=self.agency, monthly_fee_cents=49900,
            start_date=timezone.localdate(),
        )

        self.client_owner = make_user("cp_client_owner")
        add_member(self.client_owner, self.client_org, Role.OWNER)

        self.other_admin = make_user("cp_other_admin")
        self.other_agency = make_agency("Other CP Agency", owner=self.other_admin)

    def get(self, user, path):
        client = APIClient()
        client.force_authenticate(user)
        return client.get(path)

    def profile_path(self, org_id):
        return f"/api/orgs/{org_id}/clients/{self.client_org.pk}/profile/"

    def test_agency_owner_and_admin_can_read_profile(self):
        for user in (self.agency_owner, self.agency_admin):
            with self.subTest(user=user.username):
                response = self.get(user, self.profile_path(self.agency.pk))
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json()["current_monthly_fee_cents"], 49900)
                self.assertEqual(response.json()["internal_notes"], "Synthetic internal note")

    def test_agency_staff_sees_client_list_without_commercial_fields(self):
        self.assertEqual(self.get(self.agency_staff, self.profile_path(self.agency.pk)).status_code, 403)
        clients = self.get(self.agency_staff, f"/api/orgs/{self.agency.pk}/clients/").json()
        self.assertEqual([c["id"] for c in clients], [self.client_org.pk])
        for forbidden in ("monthly_fee_cents", "current_monthly_fee_cents", "internal_notes",
                          "setup_fee_cents", "onboarding_checklist", "profile", "agreements"):
            self.assertNotIn(forbidden, clients[0])

    def test_client_owner_cannot_reach_profile_by_any_path(self):
        for path in (
            self.profile_path(self.agency.pk),       # not an agency member
            self.profile_path(self.client_org.pk),   # client org is not an agency
            f"/api/orgs/{self.client_org.pk}/clients/",
        ):
            with self.subTest(path):
                self.assertEqual(self.get(self.client_owner, path).status_code, 404)
        detail = self.get(self.client_owner, f"/api/orgs/{self.client_org.pk}/").json()
        for forbidden in ("monthly_fee_cents", "current_monthly_fee_cents", "internal_notes", "client_profile"):
            self.assertNotIn(forbidden, detail)

    def test_other_agency_cannot_read_profile(self):
        self.assertEqual(self.get(self.other_admin, self.profile_path(self.other_agency.pk)).status_code, 404)
        self.assertEqual(self.get(self.other_admin, self.profile_path(self.agency.pk)).status_code, 404)

    def test_profile_updates_are_audited_without_values(self):
        client = APIClient()
        client.force_authenticate(self.agency_admin)
        response = client.patch(
            self.profile_path(self.agency.pk),
            {"primary_contact_phone": "555-0100", "internal_notes": "Synthetic"}, format="json",
        )
        self.assertEqual(response.status_code, 200)
        entry = AuditLog.objects.get(action="client_profile.updated")
        self.assertEqual(entry.metadata["fields"], ["internal_notes", "primary_contact_phone"])
        self.assertNotIn("555-0100", str(entry.metadata))
        self.assertNotIn("Synthetic", str(entry.metadata))

    def test_negative_fees_are_rejected(self):
        client = APIClient()
        client.force_authenticate(self.agency_owner)
        response = client.post(
            f"/api/orgs/{self.agency.pk}/clients/{self.client_org.pk}/agreements/",
            {"monthly_fee_cents": -1, "start_date": "2027-01-01"}, format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(ServiceAgreement.objects.filter(monthly_fee_cents__lt=0).count(), 0)

    def test_fee_is_read_only_on_the_profile(self):
        client = APIClient()
        client.force_authenticate(self.agency_owner)
        response = client.patch(self.profile_path(self.agency.pk), {"current_monthly_fee_cents": 1}, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["current_monthly_fee_cents"], 49900)


class OrganizationUpdateTests(TestCase):
    def test_update_is_audited_with_field_names(self):
        owner = make_user()
        agency = make_agency("Before", owner=owner)
        client = APIClient()
        client.force_authenticate(owner)
        response = client.patch(f"/api/orgs/{agency.pk}/", {"name": "After", "industry": "legal"}, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["industry"], "legal")
        entry = AuditLog.objects.get(action="organization.updated")
        self.assertEqual(entry.metadata, {"fields": ["industry", "name"]})

    def test_invalid_timezone_rejected(self):
        owner = make_user()
        agency = make_agency(owner=owner)
        client = APIClient()
        client.force_authenticate(owner)
        response = client.patch(f"/api/orgs/{agency.pk}/", {"timezone": "Nowhere/Land"}, format="json")
        self.assertEqual(response.status_code, 400)
