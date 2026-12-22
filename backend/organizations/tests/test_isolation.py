"""Tenant isolation matrix.

Every organization-scoped endpoint is listed once in ENDPOINTS. Each scenario test loops
over all of them, so adding an endpoint to the list automatically subjects it to every
isolation rule. When you add a new org-scoped endpoint, add it here.

Scenario                          Expected
anonymous                         401
member of a different org         404 (existence is not revealed)
invalid / unknown org id          404
revoked membership (valid JWT)    404
disabled user account             401
role too low (e.g. viewer write)  403
role high enough                  2xx
"""
from datetime import timedelta

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from organizations.models import Invitation, Membership, Role, ServiceAgreement

from .factories import TEST_PASSWORD, add_member, make_agency, make_client, make_user


class IsolationFixture(TestCase):
    def setUp(self):
        # Home agency with one member per role, one managed client, one pending invite.
        self.owner = make_user("home_owner")
        self.agency = make_agency("Home Agency", owner=self.owner)
        self.admin = make_user("home_admin")
        self.staff = make_user("home_staff")
        self.viewer = make_user("home_viewer")
        add_member(self.admin, self.agency, Role.ADMIN)
        add_member(self.staff, self.agency, Role.STAFF)
        add_member(self.viewer, self.agency, Role.VIEWER)
        self.target_member = add_member(make_user("home_target"), self.agency, Role.VIEWER)
        self.client_org = make_client(self.agency, self.owner, name="Home Client HVAC")
        self.agreement = ServiceAgreement.objects.create(
            organization=self.client_org, agency=self.agency, monthly_fee_cents=50000,
            start_date=timezone.localdate(),
        )
        self.owner_client_access = Membership.objects.get(user=self.owner, organization=self.client_org)
        self.staff_membership = Membership.objects.get(user=self.staff, organization=self.agency)

        self.api = APIClient()
        self.api.force_authenticate(self.owner)
        created = self.api.post(
            f"/api/orgs/{self.agency.pk}/invitations/",
            {"email": "pending@example.test", "role": "staff"}, format="json",
        )
        self.assertEqual(created.status_code, 201, created.data)
        self.invitation = Invitation.objects.get(pk=created.data["id"])
        self.api.force_authenticate(None)

        # A completely separate agency with its own client.
        self.other_owner = make_user("other_owner")
        self.other_agency = make_agency("Other Agency", owner=self.other_owner)
        self.other_client = make_client(self.other_agency, self.other_owner)
        self.other_member = add_member(make_user("other_member"), self.other_agency, Role.STAFF)

    def endpoints(self, org_id=None):
        """(label, method, path, body, minimum role that succeeds, success status)."""
        o = self.agency.pk if org_id is None else org_id
        m = self.target_member.pk
        i = self.invitation.pk
        c = self.client_org.pk
        return [
            ("org detail", "get", f"/api/orgs/{o}/", None, Role.VIEWER, 200),
            ("org update", "patch", f"/api/orgs/{o}/", {"timezone": "America/Chicago"}, Role.ADMIN, 200),
            ("member list", "get", f"/api/orgs/{o}/members/", None, Role.VIEWER, 200),
            ("member detail", "get", f"/api/orgs/{o}/members/{m}/", None, Role.VIEWER, 200),
            ("member role", "patch", f"/api/orgs/{o}/members/{m}/", {"role": "staff"}, Role.ADMIN, 200),
            ("member revoke", "post", f"/api/orgs/{o}/members/{m}/revoke/", None, Role.ADMIN, 204),
            ("invitation list", "get", f"/api/orgs/{o}/invitations/", None, Role.ADMIN, 200),
            ("invitation create", "post", f"/api/orgs/{o}/invitations/",
             {"email": "another@example.test", "role": "viewer"}, Role.ADMIN, 201),
            ("invitation revoke", "post", f"/api/orgs/{o}/invitations/{i}/revoke/", None, Role.ADMIN, 204),
            ("client list", "get", f"/api/orgs/{o}/clients/", None, Role.STAFF, 200),
            ("client profile", "get", f"/api/orgs/{o}/clients/{c}/profile/", None, Role.ADMIN, 200),
            ("client profile update", "patch", f"/api/orgs/{o}/clients/{c}/profile/",
             {"primary_contact_name": "Synthetic Person"}, Role.ADMIN, 200),
            # --- B2 ---
            ("overview", "get", f"/api/orgs/{o}/overview/", None, Role.STAFF, 200),
            ("pipeline", "get", f"/api/orgs/{o}/pipeline/", None, Role.VIEWER, 200),
            ("prospect list", "get", f"/api/orgs/{o}/prospects/", None, Role.VIEWER, 200),
            ("prospect create", "post", f"/api/orgs/{o}/prospects/",
             {"business_name": "Matrix HVAC", "city": "Raleigh"}, Role.STAFF, 201),
            ("revenue", "get", f"/api/orgs/{o}/revenue/", None, Role.ADMIN, 200),
            ("client create", "post", f"/api/orgs/{o}/clients/",
             {"name": "Matrix Client", "industry": "plumbing"}, Role.ADMIN, 201),
            ("client detail", "get", f"/api/orgs/{o}/clients/{c}/", None, Role.STAFF, 200),
            ("client update", "patch", f"/api/orgs/{o}/clients/{c}/", {"internal_notes": "Synthetic"}, Role.ADMIN, 200),
            ("agreement list", "get", f"/api/orgs/{o}/clients/{c}/agreements/", None, Role.ADMIN, 200),
            ("agreement create", "post", f"/api/orgs/{o}/clients/{c}/agreements/",
             {"monthly_fee_cents": 1000, "start_date": "2027-01-01"}, Role.ADMIN, 201),
            ("agreement end", "post", f"/api/orgs/{o}/clients/{c}/agreements/{self.agreement.pk}/end/", {}, Role.ADMIN, 200),
            ("access list", "get", f"/api/orgs/{o}/clients/{c}/access/", None, Role.ADMIN, 200),
            ("access grant", "post", f"/api/orgs/{o}/clients/{c}/access/",
             {"agency_member": self.staff_membership.pk, "role": "viewer"}, Role.ADMIN, 201),
            ("client invitation", "post", f"/api/orgs/{o}/clients/{c}/invitations/",
             {"email": "client-staff@example.test", "role": "staff"}, Role.ADMIN, 201),
            ("access revoke", "post", f"/api/orgs/{o}/clients/{c}/access/{self.owner_client_access.pk}/revoke/",
             None, Role.ADMIN, 204),
            # Must stay last: it ends the managed-service relationship.
            ("client terminate", "post", f"/api/orgs/{o}/clients/{c}/terminate/",
             {"confirm_name": "Home Client HVAC", "reason": "Synthetic"}, Role.OWNER, 204),
        ]

    def call(self, user, method, path, body=None):
        client = APIClient()
        if user is not None:
            client.force_authenticate(user)
        return getattr(client, method)(path, body, format="json")


class TenantIsolationMatrixTests(IsolationFixture):
    def test_anonymous_requests_are_401(self):
        for label, method, path, body, _, _ in self.endpoints():
            with self.subTest(label):
                self.assertEqual(self.call(None, method, path, body).status_code, 401)

    def test_member_of_another_organization_gets_404(self):
        for label, method, path, body, _, _ in self.endpoints():
            with self.subTest(label):
                self.assertEqual(self.call(self.other_owner, method, path, body).status_code, 404)

    def test_unknown_and_invalid_organization_ids_get_404(self):
        for bad_id in (0, 999999999):
            for label, method, path, body, _, _ in self.endpoints(org_id=bad_id):
                with self.subTest(label, org_id=bad_id):
                    self.assertEqual(self.call(self.owner, method, path, body).status_code, 404)
        for path in ("/api/orgs/abc/", "/api/orgs/-1/members/", f"/api/orgs/{self.agency.pk}x/"):
            with self.subTest(path):
                self.assertEqual(self.call(self.owner, "get", path).status_code, 404)

    def test_each_role_gets_exactly_the_access_its_rank_allows(self):
        from organizations.models import role_rank

        members = {Role.VIEWER: self.viewer, Role.STAFF: self.staff, Role.ADMIN: self.admin}
        for role, user in members.items():
            for label, method, path, body, minimum, ok_status in self.endpoints():
                if method != "get":
                    continue  # state-changing successes are exercised below
                with self.subTest(label, role=role):
                    expected = ok_status if role_rank(role) >= role_rank(minimum) else 403
                    self.assertEqual(self.call(user, method, path, body).status_code, expected)

    def test_viewer_cannot_perform_any_write(self):
        for label, method, path, body, _, _ in self.endpoints():
            if method == "get":
                continue
            with self.subTest(label):
                self.assertEqual(self.call(self.viewer, method, path, body).status_code, 403)
        self.target_member.refresh_from_db()
        self.assertEqual(self.target_member.role, Role.VIEWER)
        self.assertTrue(self.target_member.is_active)
        self.assertEqual(Invitation.objects.filter(organization=self.agency).count(), 1)

    def test_writes_above_a_role_are_refused(self):
        from organizations.models import role_rank

        for role, user in ((Role.STAFF, self.staff), (Role.ADMIN, self.admin)):
            for label, method, path, body, minimum, _ in self.endpoints():
                if method == "get" or role_rank(role) >= role_rank(minimum):
                    continue
                with self.subTest(label, role=role):
                    self.assertEqual(self.call(user, method, path, body).status_code, 403)
        self.client_org.refresh_from_db()
        self.assertTrue(self.client_org.managed_service_active)

    def test_owner_can_use_every_endpoint(self):
        # Order matters: revokes come last in the list so earlier calls still have targets.
        for label, method, path, body, _, ok_status in self.endpoints():
            with self.subTest(label):
                response = self.call(self.owner, method, path, body)
                self.assertEqual(response.status_code, ok_status, getattr(response, "data", None))

    def test_revoked_member_loses_access_on_the_next_request(self):
        membership = Membership.objects.get(user=self.staff, organization=self.agency)
        membership.is_active, membership.revoked_at = False, timezone.now()
        membership.save()
        for label, method, path, body, _, _ in self.endpoints():
            with self.subTest(label):
                self.assertEqual(self.call(self.staff, method, path, body).status_code, 404)

    def test_disabled_user_account_is_rejected(self):
        self.admin.is_active = False
        self.admin.save()
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION=self._token_for(self.admin))
        self.assertEqual(client.get(f"/api/orgs/{self.agency.pk}/").status_code, 401)

    def _token_for(self, user):
        from rest_framework.authtoken.models import Token

        return f"Token {Token.objects.get_or_create(user=user)[0].key}"


class RevocationWithLiveJWTTests(IsolationFixture):
    """Revocation must work even though the user's JWT cookie is still valid, because
    access is checked against Membership on every request, not stored in the token."""

    def sign_in(self, user):
        client = APIClient(enforce_csrf_checks=True)
        client.get("/api/auth/jwt/csrf/")
        csrf = client.cookies["csrftoken"].value
        response = client.post(
            "/api/auth/jwt/login/", {"username": user.username, "password": TEST_PASSWORD},
            format="json", HTTP_X_CSRFTOKEN=csrf,
        )
        self.assertEqual(response.status_code, 200)
        return client, csrf

    def test_revoked_membership_with_still_valid_jwt(self):
        staff_client, _ = self.sign_in(self.staff)
        self.assertEqual(staff_client.get(f"/api/orgs/{self.agency.pk}/").status_code, 200)

        owner_client, owner_csrf = self.sign_in(self.owner)
        staff_membership = Membership.objects.get(user=self.staff, organization=self.agency)
        response = owner_client.post(
            f"/api/orgs/{self.agency.pk}/members/{staff_membership.pk}/revoke/",
            HTTP_X_CSRFTOKEN=owner_csrf,
        )
        self.assertEqual(response.status_code, 204)

        # Same cookies, same unexpired access token: access is gone.
        self.assertEqual(staff_client.get(f"/api/orgs/{self.agency.pk}/").status_code, 404)
        self.assertEqual(staff_client.get(f"/api/orgs/{self.agency.pk}/members/").status_code, 404)
        me = staff_client.get("/api/me/")
        self.assertEqual(me.status_code, 200)
        self.assertNotIn(self.agency.pk, [m["organization"]["id"] for m in me.json()["memberships"]])

    def test_writes_with_cookie_jwt_still_require_csrf(self):
        owner_client, _ = self.sign_in(self.owner)
        response = owner_client.patch(
            f"/api/orgs/{self.agency.pk}/", {"name": "No CSRF"}, format="json"
        )
        self.assertEqual(response.status_code, 403)
        self.agency.refresh_from_db()
        self.assertEqual(self.agency.name, "Home Agency")


class CrossOrganizationObjectAccessTests(IsolationFixture):
    """Using your own organization in the URL but another organization's object IDs."""

    def test_objects_from_another_org_are_404_through_your_org_url(self):
        other_invite = Invitation.objects.create(
            organization=self.other_agency, email="x@example.test", role=Role.STAFF,
            token_hash="0" * 64, invited_by=self.other_owner,
            expires_at=timezone.now() + timedelta(days=1),
        )
        o = self.agency.pk
        cases = [
            ("get", f"/api/orgs/{o}/members/{self.other_member.pk}/", None),
            ("patch", f"/api/orgs/{o}/members/{self.other_member.pk}/", {"role": "viewer"}),
            ("post", f"/api/orgs/{o}/members/{self.other_member.pk}/revoke/", None),
            ("post", f"/api/orgs/{o}/invitations/{other_invite.pk}/revoke/", None),
            ("get", f"/api/orgs/{o}/clients/{self.other_client.pk}/profile/", None),
            ("patch", f"/api/orgs/{o}/clients/{self.other_client.pk}/profile/", {"internal_notes": "x"}),
        ]
        for method, path, body in cases:
            with self.subTest(path, method=method):
                self.assertEqual(self.call(self.owner, method, path, body).status_code, 404)
        self.other_member.refresh_from_db()
        self.assertEqual((self.other_member.role, self.other_member.is_active), (Role.STAFF, True))
        other_invite.refresh_from_db()
        self.assertIsNone(other_invite.revoked_at)
        self.assertEqual(self.other_client.client_profile.internal_notes, "")

    def test_lists_never_include_other_organizations_rows(self):
        members = self.call(self.owner, "get", f"/api/orgs/{self.agency.pk}/members/").json()
        self.assertNotIn(self.other_member.pk, [m["id"] for m in members])
        clients = self.call(self.owner, "get", f"/api/orgs/{self.agency.pk}/clients/").json()
        self.assertEqual([c["id"] for c in clients], [self.client_org.pk])
        invitations = self.call(self.owner, "get", f"/api/orgs/{self.agency.pk}/invitations/").json()
        self.assertEqual([i["id"] for i in invitations], [self.invitation.pk])

    def test_me_lists_only_the_users_own_active_memberships(self):
        response = self.call(self.staff, "get", "/api/me/")
        self.assertEqual(response.status_code, 200)
        orgs = [m["organization"]["id"] for m in response.json()["memberships"]]
        self.assertEqual(orgs, [self.agency.pk])
        self.assertEqual(self.call(None, "get", "/api/me/").status_code, 401)


class CrossOrganizationRelationshipTests(IsolationFixture):
    """Foreign keys sent in a request body must point inside the caller's organization."""

    def profile_url(self):
        return f"/api/orgs/{self.agency.pk}/clients/{self.client_org.pk}/profile/"

    def test_account_manager_must_be_an_active_member_of_this_agency(self):
        revoked = add_member(make_user(), self.agency, Role.STAFF)
        revoked.is_active, revoked.revoked_at = False, timezone.now()
        revoked.save()
        client_side = Membership.objects.get(user=self.owner, organization=self.client_org)
        for label, membership in (
            ("other agency's member", self.other_member),
            ("other agency's client member", Membership.objects.get(organization=self.other_client)),
            ("member of the client org, not the agency", client_side),
            ("revoked agency member", revoked),
        ):
            with self.subTest(label):
                response = self.call(self.owner, "patch", self.profile_url(), {"account_manager": membership.pk})
                self.assertEqual(response.status_code, 400)
                self.assertIn("account_manager", response.json())
        self.client_org.client_profile.refresh_from_db()
        self.assertIsNone(self.client_org.client_profile.account_manager)

        valid = Membership.objects.get(user=self.staff, organization=self.agency)
        response = self.call(self.owner, "patch", self.profile_url(), {"account_manager": valid.pk})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.json()["account_manager"], valid.pk)

    def test_organization_fields_in_the_body_are_ignored(self):
        response = self.call(
            self.owner, "patch", self.profile_url(), {"organization": self.other_client.pk, "internal_notes": "ok"}
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["organization"], self.client_org.pk)

        response = self.call(
            self.owner, "patch", f"/api/orgs/{self.client_org.pk}/",
            {"managed_by": self.other_agency.pk, "kind": "agency", "slug": "hijack", "status": "active"},
        )
        self.assertEqual(response.status_code, 200)
        self.client_org.refresh_from_db()
        self.assertEqual(
            (self.client_org.managed_by_id, self.client_org.kind, self.client_org.status),
            (self.agency.pk, "client", "onboarding"),
        )
        self.assertNotEqual(self.client_org.slug, "hijack")

    def test_invitation_is_created_in_the_url_org_regardless_of_body(self):
        response = self.call(
            self.owner, "post", f"/api/orgs/{self.agency.pk}/invitations/",
            {"email": "z@example.test", "role": "viewer", "organization": self.other_agency.pk},
        )
        self.assertEqual(response.status_code, 201)
        self.assertEqual(Invitation.objects.get(pk=response.json()["id"]).organization, self.agency)

    def test_scoped_field_requires_organization_context(self):
        from organizations.serializers import ClientProfileSerializer

        serializer = ClientProfileSerializer(data={"account_manager": self.other_member.pk}, partial=True)
        with self.assertRaises(RuntimeError):
            serializer.is_valid()
