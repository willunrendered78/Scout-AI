"""Managed-service access model (owner decision 1), member email visibility (decision 2)."""
from django.db import IntegrityError, transaction
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from core.models import AuditLog
from organizations.models import AccessType, Membership, OrganizationStatus, Role, ServiceAgreement

from .factories import add_member, make_agency, make_client, make_user


def api(user):
    client = APIClient()
    client.force_authenticate(user)
    return client


class ManagedServiceFixture(TestCase):
    def setUp(self):
        self.agency_owner = make_user("ms_agency_owner")
        self.agency = make_agency("MS Agency", owner=self.agency_owner)
        self.agency_admin = make_user("ms_agency_admin")
        self.agency_staff = make_user("ms_agency_staff")
        self.agency_admin_m = add_member(self.agency_admin, self.agency, Role.ADMIN)
        self.agency_staff_m = add_member(self.agency_staff, self.agency, Role.STAFF)
        self.client_org = make_client(self.agency, self.agency_owner, name="MS Comfort HVAC")
        self.client_owner = make_user("ms_client_owner")
        self.client_admin = make_user("ms_client_admin")
        self.client_owner_m = add_member(self.client_owner, self.client_org, Role.OWNER)
        self.client_admin_m = add_member(self.client_admin, self.client_org, Role.ADMIN)
        self.creator_access = Membership.objects.get(user=self.agency_owner, organization=self.client_org)
        self.base = f"/api/orgs/{self.agency.pk}/clients/{self.client_org.pk}"


class ManagedAccessTests(ManagedServiceFixture):
    def test_creator_gets_explicit_managed_service_admin_access_not_ownership(self):
        self.assertEqual(self.creator_access.access_type, AccessType.MANAGED_SERVICE)
        self.assertEqual(self.creator_access.role, Role.ADMIN)

    def test_database_forbids_managed_service_owner(self):
        self.creator_access.role = Role.OWNER
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.creator_access.save()

    def test_agency_staff_have_no_client_access_until_granted(self):
        self.assertEqual(api(self.agency_staff).get(f"/api/orgs/{self.client_org.pk}/").status_code, 404)
        response = api(self.agency_owner).post(
            f"{self.base}/access/", {"agency_member": self.agency_staff_m.pk, "role": "staff"}, format="json"
        )
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(api(self.agency_staff).get(f"/api/orgs/{self.client_org.pk}/").status_code, 200)
        self.assertTrue(AuditLog.objects.filter(action="managed_access.granted").exists())

    def test_agency_admin_cannot_grant_admin_level_client_access(self):
        response = api(self.agency_admin).post(
            f"{self.base}/access/", {"agency_member": self.agency_staff_m.pk, "role": "admin"}, format="json"
        )
        self.assertEqual(response.status_code, 403)
        response = api(self.agency_admin).post(
            f"{self.base}/access/", {"agency_member": self.agency_staff_m.pk, "role": "owner"}, format="json"
        )
        self.assertEqual(response.status_code, 400)

    def test_grant_rejects_members_of_other_organizations(self):
        outsider_agency = make_agency(owner=make_user())
        outsider_m = add_member(make_user(), outsider_agency, Role.STAFF)
        response = api(self.agency_owner).post(
            f"{self.base}/access/", {"agency_member": outsider_m.pk, "role": "staff"}, format="json"
        )
        self.assertEqual(response.status_code, 400)
        response = api(self.agency_owner).post(
            f"{self.base}/access/", {"agency_member": self.client_admin_m.pk, "role": "staff"}, format="json"
        )
        self.assertEqual(response.status_code, 400)

    def test_client_admins_and_owners_cannot_remove_managed_access_via_member_endpoints(self):
        for user in (self.client_admin, self.client_owner):
            with self.subTest(user=user.username):
                c = api(user)
                url = f"/api/orgs/{self.client_org.pk}/members/{self.creator_access.pk}/"
                self.assertEqual(c.post(f"{url}revoke/").status_code, 403)
                self.assertEqual(c.patch(url, {"role": "viewer"}, format="json").status_code, 403)
        self.creator_access.refresh_from_db()
        self.assertEqual((self.creator_access.is_active, self.creator_access.role), (True, Role.ADMIN))

    def test_managed_access_cannot_touch_client_owners_or_invite_owners(self):
        c = api(self.agency_owner)  # managed-service admin inside the client
        url = f"/api/orgs/{self.client_org.pk}/members/{self.client_owner_m.pk}/"
        self.assertEqual(c.post(f"{url}revoke/").status_code, 403)
        self.assertEqual(c.patch(url, {"role": "viewer"}, format="json").status_code, 403)
        response = c.post(f"/api/orgs/{self.client_org.pk}/invitations/",
                          {"email": "boss@example.test", "role": "owner"}, format="json")
        self.assertEqual(response.status_code, 403)

    def test_removal_from_agency_ends_client_access_immediately(self):
        api(self.agency_owner).post(
            f"{self.base}/access/", {"agency_member": self.agency_staff_m.pk, "role": "staff"}, format="json"
        )
        self.assertEqual(api(self.agency_staff).get(f"/api/orgs/{self.client_org.pk}/").status_code, 200)
        revoke = api(self.agency_owner).post(f"/api/orgs/{self.agency.pk}/members/{self.agency_staff_m.pk}/revoke/")
        self.assertEqual(revoke.status_code, 204)
        self.assertEqual(api(self.agency_staff).get(f"/api/orgs/{self.client_org.pk}/").status_code, 404)

    def test_agency_revokes_individual_access(self):
        granted = api(self.agency_owner).post(
            f"{self.base}/access/", {"agency_member": self.agency_staff_m.pk, "role": "viewer"}, format="json"
        ).json()
        response = api(self.agency_admin).post(f"{self.base}/access/{granted['id']}/revoke/")
        self.assertEqual(response.status_code, 204)
        self.assertEqual(api(self.agency_staff).get(f"/api/orgs/{self.client_org.pk}/").status_code, 404)
        # Direct client members cannot be revoked through the agency access endpoint.
        response = api(self.agency_owner).post(f"{self.base}/access/{self.client_owner_m.pk}/revoke/")
        self.assertEqual(response.status_code, 409)

    def test_client_members_can_see_who_has_managed_access(self):
        response = api(self.client_owner).get(f"/api/orgs/{self.client_org.pk}/managed-service/")
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["agency"]["name"], "MS Agency")
        self.assertTrue(body["active"])
        self.assertEqual([m["id"] for m in body["members"]], [self.creator_access.pk])
        members = api(self.client_owner).get(f"/api/orgs/{self.client_org.pk}/members/").json()
        self.assertIn(
            AccessType.MANAGED_SERVICE, [m["access_type"] for m in members]
        )

    def test_managed_service_endpoint_is_client_only(self):
        self.assertEqual(api(self.agency_owner).get(f"/api/orgs/{self.agency.pk}/managed-service/").status_code, 404)


class TerminationTests(ManagedServiceFixture):
    def setUp(self):
        super().setUp()
        ServiceAgreement.objects.create(organization=self.client_org, agency=self.agency,
                                        monthly_fee_cents=40000, start_date=timezone.localdate())

    def terminate_as_client(self, user, name="MS Comfort HVAC"):
        return api(user).post(f"/api/orgs/{self.client_org.pk}/managed-service/terminate/",
                              {"confirm_name": name, "reason": "Synthetic reason"}, format="json")

    def test_only_direct_client_owners_can_terminate_from_client_side(self):
        self.assertEqual(self.terminate_as_client(self.client_admin).status_code, 403)
        self.assertEqual(self.terminate_as_client(self.agency_owner).status_code, 403)  # managed admin
        self.assertEqual(self.terminate_as_client(self.client_owner, name="wrong").status_code, 400)
        self.client_org.refresh_from_db()
        self.assertTrue(self.client_org.managed_service_active)

    def test_client_owner_termination_revokes_access_ends_agreements_and_is_audited(self):
        self.assertEqual(self.terminate_as_client(self.client_owner).status_code, 204)
        self.client_org.refresh_from_db()
        self.assertFalse(self.client_org.managed_service_active)
        self.assertEqual(self.client_org.status, OrganizationStatus.CANCELLED)
        self.assertEqual(api(self.agency_owner).get(f"/api/orgs/{self.client_org.pk}/").status_code, 404)
        self.assertFalse(ServiceAgreement.objects.filter(organization=self.client_org, status="active").exists())
        entry = AuditLog.objects.get(action="managed_service.terminated")
        self.assertEqual(entry.metadata["initiated_by"], "client")
        self.assertEqual(entry.metadata["memberships_revoked"], 1)
        self.assertEqual(entry.actor, self.client_owner)
        # Client's own members keep access; re-terminating is a conflict.
        self.assertEqual(api(self.client_admin).get(f"/api/orgs/{self.client_org.pk}/").status_code, 200)
        self.assertEqual(self.terminate_as_client(self.client_owner).status_code, 409)

    def test_after_termination_agency_cannot_regain_access(self):
        self.terminate_as_client(self.client_owner)
        response = api(self.agency_owner).post(
            f"{self.base}/access/", {"agency_member": self.agency_staff_m.pk, "role": "viewer"}, format="json"
        )
        self.assertEqual(response.status_code, 409)
        # Reactivating the old row directly does not restore access either.
        Membership.objects.filter(pk=self.creator_access.pk).update(is_active=True, revoked_at=None)
        self.assertEqual(api(self.agency_owner).get(f"/api/orgs/{self.client_org.pk}/").status_code, 404)

    def test_agency_side_termination_is_owner_only(self):
        url = f"{self.base}/terminate/"
        body = {"confirm_name": "MS Comfort HVAC", "reason": "Synthetic"}
        self.assertEqual(api(self.agency_admin).post(url, body, format="json").status_code, 403)
        self.assertEqual(api(self.agency_owner).post(url, body, format="json").status_code, 204)
        self.assertEqual(AuditLog.objects.get(action="managed_service.terminated").metadata["initiated_by"], "agency")


class AgencyIssuedClientInvitationTests(ManagedServiceFixture):
    def test_agency_owner_invites_client_owner_who_becomes_a_direct_owner(self):
        response = api(self.agency_owner).post(
            f"{self.base}/invitations/", {"email": "newowner@example.test", "role": "owner"}, format="json"
        )
        self.assertEqual(response.status_code, 201, response.data)
        accept = APIClient().post("/api/invitations/accept/", {
            "token": response.json()["token"], "username": "new_client_owner", "password": "Synthetic-Pass-9931",
        }, format="json")
        self.assertEqual(accept.status_code, 201, accept.data)
        membership = Membership.objects.get(user__username="new_client_owner")
        self.assertEqual((membership.organization, membership.role, membership.access_type),
                         (self.client_org, Role.OWNER, AccessType.DIRECT))

    def test_agency_staff_cannot_issue_client_invitations(self):
        response = api(self.agency_staff).post(
            f"{self.base}/invitations/", {"email": "x@example.test", "role": "owner"}, format="json"
        )
        self.assertEqual(response.status_code, 403)

    def test_invitation_dies_if_inviter_leaves_the_agency(self):
        token = api(self.agency_admin).post(
            f"{self.base}/invitations/", {"email": "x@example.test", "role": "admin"}, format="json"
        ).json()["token"]
        self.agency_admin_m.is_active, self.agency_admin_m.revoked_at = False, timezone.now()
        self.agency_admin_m.save()
        accept = APIClient().post("/api/invitations/accept/", {
            "token": token, "username": "late", "password": "Synthetic-Pass-9931"}, format="json")
        self.assertEqual(accept.json()["code"], "invalid")


class MemberEmailVisibilityTests(ManagedServiceFixture):
    def test_only_admins_see_usernames_and_emails(self):
        viewer = make_user("ms_viewer")
        add_member(viewer, self.agency, Role.VIEWER)
        url = f"/api/orgs/{self.agency.pk}/members/"
        for user, sees in ((viewer, False), (self.agency_staff, False), (self.agency_admin, True), (self.agency_owner, True)):
            with self.subTest(user=user.username):
                rows = api(user).get(url).json()
                for row in rows:
                    self.assertIn("display_name", row["user"])
                    self.assertEqual("email" in row["user"], sees)
                    self.assertEqual("username" in row["user"], sees)
                detail = api(user).get(f"{url}{self.agency_staff_m.pk}/").json()
                self.assertEqual("email" in detail["user"], sees)


class AdministratorPrivilegeTests(ManagedServiceFixture):
    def test_only_owners_modify_or_revoke_admins(self):
        other_admin = add_member(make_user(), self.agency, Role.ADMIN)
        url = f"/api/orgs/{self.agency.pk}/members/{other_admin.pk}/"
        self.assertEqual(api(self.agency_admin).patch(url, {"role": "staff"}, format="json").status_code, 403)
        self.assertEqual(api(self.agency_admin).post(f"{url}revoke/").status_code, 403)
        self.assertEqual(api(self.agency_owner).patch(url, {"role": "staff"}, format="json").status_code, 200)
        self.assertEqual(api(self.agency_admin).post(f"{url}revoke/").status_code, 204)  # now staff


class ReviewRegressionTests(ManagedServiceFixture):
    """Regression tests for the independent B2 review findings."""

    def test_agency_admin_cannot_grant_themselves_admin_client_access(self):
        response = api(self.agency_admin).post(
            f"{self.base}/access/", {"agency_member": self.agency_admin_m.pk, "role": "admin"}, format="json")
        self.assertEqual(response.status_code, 403)
        self.assertFalse(Membership.objects.filter(user=self.agency_admin, organization=self.client_org).exists())

    def test_agency_admin_cannot_change_an_owner_granted_admin(self):
        api(self.agency_owner).post(f"{self.base}/access/", {"agency_member": self.agency_staff_m.pk, "role": "admin"}, format="json")
        response = api(self.agency_admin).post(
            f"{self.base}/access/", {"agency_member": self.agency_staff_m.pk, "role": "viewer"}, format="json")
        self.assertEqual(response.status_code, 403)
        self.assertEqual(Membership.objects.get(user=self.agency_staff, organization=self.client_org).role, Role.ADMIN)

    def test_only_agency_owners_invite_a_client_owner(self):
        response = api(self.agency_admin).post(f"{self.base}/invitations/", {"email": "o@example.test", "role": "owner"}, format="json")
        self.assertEqual(response.status_code, 403)

    def test_agency_members_cannot_be_invited_as_direct_client_members(self):
        response = api(self.agency_owner).post(
            f"{self.base}/invitations/", {"email": self.agency_staff.email, "role": "owner"}, format="json")
        self.assertEqual(response.status_code, 409)

    def test_agency_member_cannot_accept_an_agency_issued_client_invitation(self):
        newcomer = make_user("ms_newcomer")
        token = api(self.agency_owner).post(
            f"{self.base}/invitations/", {"email": newcomer.email, "role": "owner"}, format="json").json()["token"]
        add_member(newcomer, self.agency, Role.STAFF)  # joins the agency before accepting
        accept = api(newcomer).post("/api/invitations/accept/", {"token": token}, format="json")
        self.assertEqual(accept.json()["code"], "invalid")
        self.assertFalse(Membership.objects.filter(user=newcomer, organization=self.client_org).exists())

    def test_removed_and_readded_agency_member_does_not_regain_client_access(self):
        api(self.agency_owner).post(f"{self.base}/access/", {"agency_member": self.agency_staff_m.pk, "role": "staff"}, format="json")
        api(self.agency_owner).post(f"/api/orgs/{self.agency.pk}/members/{self.agency_staff_m.pk}/revoke/")
        managed = Membership.objects.get(user=self.agency_staff, organization=self.client_org)
        self.assertFalse(managed.is_active)
        self.assertTrue(AuditLog.objects.filter(action="managed_access.revoked", target_id=str(managed.pk)).exists())
        # Re-invited to the agency later:
        Membership.objects.filter(pk=self.agency_staff_m.pk).update(is_active=True, revoked_at=None, role=Role.VIEWER)
        self.assertEqual(api(self.agency_staff).get(f"/api/orgs/{self.client_org.pk}/").status_code, 404)

    def test_terminated_client_cannot_be_reactivated_or_billed_and_never_counts_in_mrr(self):
        from organizations import services

        ServiceAgreement.objects.create(organization=self.client_org, agency=self.agency,
                                        monthly_fee_cents=40000, start_date=timezone.localdate())
        self.assertEqual(services.calculate_mrr(self.agency)["projected_mrr_cents"], 40000)  # onboarding counts
        api(self.client_owner).post(f"/api/orgs/{self.client_org.pk}/managed-service/terminate/",
                                    {"confirm_name": "MS Comfort HVAC"}, format="json")
        patch = api(self.agency_owner).patch(f"{self.base}/", {"status": "active"}, format="json")
        self.assertEqual(patch.status_code, 409)
        add = api(self.agency_owner).post(f"{self.base}/agreements/",
                                          {"monthly_fee_cents": 1000, "start_date": str(timezone.localdate())}, format="json")
        self.assertEqual(add.status_code, 409)
        # Even if a status and agreement were forced in directly, MRR ignores a terminated client.
        Organization = type(self.client_org)
        Organization.objects.filter(pk=self.client_org.pk).update(status=OrganizationStatus.ACTIVE)
        ServiceAgreement.objects.create(organization=self.client_org, agency=self.agency,
                                        monthly_fee_cents=99900, start_date=timezone.localdate())
        self.assertEqual(services.calculate_mrr(self.agency)["projected_mrr_cents"], 0)
