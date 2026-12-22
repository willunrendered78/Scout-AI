from datetime import timedelta

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from core.models import AuditLog
from organizations.models import Invitation, Membership, Role, hash_invitation_token

from .factories import add_member, make_agency, make_user

ACCEPT_URL = "/api/invitations/accept/"
NEW_ACCOUNT = {"username": "new_person", "password": "Synthetic-Pass-9931"}


class InvitationTests(TestCase):
    def setUp(self):
        self.owner = make_user("inv_owner")
        self.agency = make_agency("Invite Agency", owner=self.owner)
        self.admin = make_user("inv_admin")
        add_member(self.admin, self.agency, Role.ADMIN)
        self.list_url = f"/api/orgs/{self.agency.pk}/invitations/"

    def as_user(self, user):
        client = APIClient()
        if user is not None:
            client.force_authenticate(user)
        return client

    def invite(self, email="new@example.test", role="staff", by=None):
        response = self.as_user(by or self.owner).post(self.list_url, {"email": email, "role": role}, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        return response.json()

    def accept(self, token, user=None, **account):
        body = {"token": token, **account}
        return self.as_user(user).post(ACCEPT_URL, body, format="json")

    # --- creation ---------------------------------------------------------

    def test_create_returns_raw_token_once_and_stores_only_its_hash(self):
        data = self.invite(email="  New@Example.TEST ")
        invitation = Invitation.objects.get(pk=data["id"])
        self.assertEqual(invitation.email, "new@example.test")
        self.assertEqual(invitation.token_hash, hash_invitation_token(data["token"]))
        self.assertNotEqual(invitation.token_hash, data["token"])
        self.assertIn(data["token"], data["accept_path"])
        listed = self.as_user(self.owner).get(self.list_url).json()
        self.assertNotIn("token", listed[0])
        self.assertNotIn("token_hash", listed[0])
        self.assertEqual(listed[0]["status"], "pending")

    def test_expiry_uses_configured_ttl(self):
        with override_settings(INVITATION_TTL_DAYS=2):
            data = self.invite()
        invitation = Invitation.objects.get(pk=data["id"])
        self.assertAlmostEqual(
            (invitation.expires_at - invitation.created_at).total_seconds(), 2 * 86400, delta=5
        )

    def test_only_owners_and_admins_can_invite(self):
        for role in (Role.STAFF, Role.VIEWER):
            user = make_user()
            add_member(user, self.agency, role)
            with self.subTest(role=role):
                response = self.as_user(user).post(self.list_url, {"email": "a@example.test", "role": "viewer"}, format="json")
                self.assertEqual(response.status_code, 403)
        self.assertFalse(Invitation.objects.exists())

    def test_admins_invite_only_staff_and_viewers(self):
        # Owner decision (2026-12-21): only owners grant admin or owner.
        for role in ("owner", "admin"):
            with self.subTest(role=role):
                response = self.as_user(self.admin).post(self.list_url, {"email": f"{role}@example.test", "role": role}, format="json")
                self.assertEqual(response.status_code, 403)
        self.assertFalse(Invitation.objects.exists())
        self.invite(email="staff@example.test", role="staff", by=self.admin)
        self.invite(email="viewer@example.test", role="viewer", by=self.admin)
        self.invite(email="peer@example.test", role="admin", by=self.owner)

    def test_reinvite_cannot_cancel_a_higher_role_invitation(self):
        owner_invite = self.invite(email="vip@example.test", role="owner")
        response = self.as_user(self.admin).post(self.list_url, {"email": "vip@example.test", "role": "viewer"}, format="json")
        self.assertEqual(response.status_code, 403)
        self.assertEqual(Invitation.objects.get(pk=owner_invite["id"]).status, "pending")
        self.assertEqual(Invitation.objects.filter(email="vip@example.test").count(), 1)

    def test_unknown_role_is_rejected(self):
        response = self.as_user(self.owner).post(self.list_url, {"email": "a@example.test", "role": "god"}, format="json")
        self.assertEqual(response.status_code, 400)

    def test_reinviting_revokes_the_previous_link(self):
        first = self.invite()
        second = self.invite()
        self.assertEqual(Invitation.objects.get(pk=first["id"]).status, "revoked")
        self.assertEqual(self.accept(first["token"], **NEW_ACCOUNT).status_code, 400)
        self.assertEqual(self.accept(second["token"], **NEW_ACCOUNT).status_code, 201)

    # --- acceptance -------------------------------------------------------

    def test_new_person_accepts_and_gets_exactly_the_invited_role(self):
        data = self.invite(role="viewer")
        response = self.accept(data["token"], **NEW_ACCOUNT)
        self.assertEqual(response.status_code, 201, response.data)
        user = get_user_model().objects.get(username="new_person")
        self.assertEqual(user.email, "new@example.test")
        membership = Membership.objects.get(user=user, organization=self.agency)
        self.assertEqual((membership.role, membership.is_active), (Role.VIEWER, True))
        self.assertTrue(user.check_password(NEW_ACCOUNT["password"]))
        self.assertTrue(AuditLog.objects.filter(action="invitation.accepted", organization=self.agency).exists())

    def test_reused_invitation_is_rejected(self):
        data = self.invite()
        self.assertEqual(self.accept(data["token"], **NEW_ACCOUNT).status_code, 201)
        again = self.accept(data["token"], username="second_person", password="Synthetic-Pass-1234")
        self.assertEqual(again.status_code, 400)
        self.assertEqual(again.json()["code"], "invalid")
        self.assertFalse(get_user_model().objects.filter(username="second_person").exists())

    def test_expired_invitation_is_rejected(self):
        data = self.invite()
        Invitation.objects.filter(pk=data["id"]).update(expires_at=timezone.now() - timedelta(seconds=1))
        response = self.accept(data["token"], **NEW_ACCOUNT)
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["code"], "invalid")
        self.assertFalse(get_user_model().objects.filter(username="new_person").exists())

    def test_revoked_invitation_is_rejected(self):
        data = self.invite()
        revoke = self.as_user(self.admin).post(f"{self.list_url}{data['id']}/revoke/")
        self.assertEqual(revoke.status_code, 204)
        self.assertEqual(self.accept(data["token"], **NEW_ACCOUNT).status_code, 400)
        self.assertEqual(self.as_user(self.admin).post(f"{self.list_url}{data['id']}/revoke/").status_code, 400)

    def test_unknown_or_malformed_tokens_are_rejected_identically(self):
        self.invite()
        for token in ("not-a-real-token", "x" * 200):
            with self.subTest(token=token[:10]):
                response = self.accept(token, **NEW_ACCOUNT)
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.json()["code"], "invalid")
        self.assertEqual(self.accept("", **NEW_ACCOUNT).status_code, 400)

    def test_invitation_dies_when_inviter_loses_authority(self):
        data = self.invite(role="staff", by=self.admin)
        admin_membership = Membership.objects.get(user=self.admin, organization=self.agency)
        admin_membership.role = Role.STAFF
        admin_membership.save()
        self.assertEqual(self.accept(data["token"], **NEW_ACCOUNT).json()["code"], "invalid")

        admin_membership.role = Role.ADMIN
        admin_membership.save()
        data = self.invite(email="b@example.test", by=self.admin)
        admin_membership.is_active, admin_membership.revoked_at = False, timezone.now()
        admin_membership.save()
        self.assertEqual(self.accept(data["token"], **NEW_ACCOUNT).json()["code"], "invalid")

    def test_signed_in_user_with_matching_email_accepts(self):
        person = make_user("existing", email="existing@example.test")
        data = self.invite(email="existing@example.test", role="staff")
        response = self.accept(data["token"], user=person)
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(Membership.objects.get(user=person, organization=self.agency).role, Role.STAFF)

    def test_signed_in_user_with_other_email_cannot_use_the_link(self):
        data = self.invite(email="intended@example.test")
        intruder = make_user("intruder")
        response = self.accept(data["token"], user=intruder)
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["code"], "email_mismatch")
        self.assertFalse(Membership.objects.filter(user=intruder).exists())
        self.assertEqual(Invitation.objects.get(pk=data["id"]).status, "pending")

    def test_existing_account_email_must_sign_in(self):
        make_user("already", email="already@example.test")
        data = self.invite(email="already@example.test")
        response = self.accept(data["token"], username="dupe", password="Synthetic-Pass-1234")
        self.assertEqual(response.json()["code"], "sign_in_required")

    def test_weak_password_and_taken_username_are_rejected_without_side_effects(self):
        data = self.invite()
        self.assertEqual(self.accept(data["token"], username="np", password="123").status_code, 400)
        response = self.accept(data["token"], username="INV_OWNER", password="Synthetic-Pass-1234")
        self.assertEqual(response.json()["code"], "username_taken")
        self.assertEqual(Invitation.objects.get(pk=data["id"]).status, "pending")

    def test_existing_member_cannot_accept_again(self):
        data = self.invite(email=self.admin.email)
        response = self.accept(data["token"], user=self.admin)
        self.assertEqual(response.json()["code"], "already_member")
        self.assertEqual(Membership.objects.get(user=self.admin, organization=self.agency).role, Role.ADMIN)

    def test_revoked_member_can_be_reinvited(self):
        membership = Membership.objects.get(user=self.admin, organization=self.agency)
        membership.is_active, membership.revoked_at = False, timezone.now()
        membership.save()
        data = self.invite(email=self.admin.email, role="viewer")
        self.assertEqual(self.accept(data["token"], user=self.admin).status_code, 201)
        membership.refresh_from_db()
        self.assertEqual((membership.is_active, membership.role, membership.revoked_at), (True, Role.VIEWER, None))

    def test_accept_enforces_csrf_for_browser_requests(self):
        data = self.invite()
        client = APIClient(enforce_csrf_checks=True)
        response = client.post(ACCEPT_URL, {"token": data["token"], **NEW_ACCOUNT}, format="json")
        self.assertEqual(response.status_code, 403)
        client.get("/api/auth/jwt/csrf/")
        response = client.post(
            ACCEPT_URL, {"token": data["token"], **NEW_ACCOUNT}, format="json",
            HTTP_X_CSRFTOKEN=client.cookies["csrftoken"].value,
        )
        self.assertEqual(response.status_code, 201)

    def test_stale_or_invalid_access_cookie_is_treated_as_anonymous(self):
        data = self.invite()
        client = APIClient()
        client.cookies["access"] = "expired-or-garbage-token"
        response = client.post(ACCEPT_URL, {"token": data["token"], **NEW_ACCOUNT}, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertTrue(get_user_model().objects.filter(username="new_person").exists())

    def test_accept_is_throttled(self):
        statuses = [self.accept("guess-%d" % n, **NEW_ACCOUNT).status_code for n in range(12)]
        self.assertEqual(statuses[:10], [400] * 10)
        self.assertEqual(statuses[10:], [429, 429])

    def test_new_member_can_sign_in_and_see_the_org(self):
        data = self.invite()
        self.accept(data["token"], **NEW_ACCOUNT)
        client = APIClient()
        client.get("/api/auth/jwt/csrf/")
        login = client.post("/api/auth/jwt/login/", NEW_ACCOUNT, format="json")
        self.assertEqual(login.status_code, 200)
        me = client.get("/api/me/").json()
        self.assertEqual([m["organization"]["id"] for m in me["memberships"]], [self.agency.pk])
        self.assertEqual(client.get(f"/api/orgs/{self.agency.pk}/members/").status_code, 200)
        # Staff cannot see invitations.
        self.assertEqual(client.get(self.list_url).status_code, 403)

    def test_audit_trail_has_no_tokens(self):
        data = self.invite()
        self.accept(data["token"], **NEW_ACCOUNT)
        for entry in AuditLog.objects.all():
            self.assertNotIn(data["token"], str(entry.metadata))
            self.assertNotIn(hash_invitation_token(data["token"]), str(entry.metadata))

