from django.test import TestCase
from django.contrib.auth import get_user_model
from .models import WebSiteFinding, OutreachDraft
from rest_framework.authtoken.models import Token
from rest_framework.test import APIClient

from .models import Prospect

from unittest.mock import patch
# Create your tests here.
class ProspectModelsTests(TestCase):
    def build_prospect(self, **overrides):
        data = {
            "business_name": "Test Plumbing",
                "city": " Raleigh",
        }
        data.update(**overrides)
        return Prospect(**data)

    def test_valid_prospect_is_saved(self):
          User = get_user_model()
          user = User.objects.create_user(username="test_owner")
          prospect = self.build_prospect(owner=user)
          prospect.full_clean()
          prospect.save()

    def test_prospect_saves_with_an_owner(self):
        User = get_user_model()
        user = User.objects.create_user(username="test_owner")
        prospect = self.build_prospect(owner=user)
        prospect.save()
        prospect.refresh_from_db()
        self.assertEqual(prospect.owner, user)

    def test_website_finding(self):
        User = get_user_model()
        finding_owner = User.objects.create_user("finding_owner")
        prospect = self.build_prospect(owner=finding_owner)
        prospect.save()

        finding = WebSiteFinding.objects.create(
            prospect=prospect,
            source_url="https://example.com",
            observation="No call button visible until you scroll to the bottom of the page. "
        )
        saved_finding = WebSiteFinding.objects.get(pk=finding.pk)
        self.assertEqual(saved_finding.prospect_id, prospect.pk)

    def test_outreach_draft_saves_with_finding(self):
        User = get_user_model()
        finding_test = User.objects.create_user("finding_test")
        prospect = self.build_prospect(owner=finding_test)
        prospect.save()

        finding = WebSiteFinding.objects.create(
            prospect=prospect,
            source_url="https://example.com",
            observation="The call button is below the fold."
        )

        draft = OutreachDraft(
            finding=finding,
            subject="Sample Subject",
            body="Sample Body"
        )
        draft.save()
        draft.refresh_from_db()
        self.assertEqual(draft.finding_id, finding.pk)

    def test_prospect_list_only_returns_owned_prospects(self):
        User = get_user_model()
        owner_a = User.objects.create_user(username="owner_a")
        owner_b = User.objects.create_user(username="owner_b")

        prospect_a = self.build_prospect(owner=owner_a, business_name="A Plumbing")
        prospect_b = self.build_prospect(owner=owner_b, business_name="B HVAC")
        prospect_a.save()
        prospect_b.save()

        client = APIClient()
        for owner, expected in [(owner_a, prospect_a), (owner_b, prospect_b)]:
            with self.subTest(owner=owner.username):
                token = Token.objects.create(user=owner)
                client.credentials(HTTP_AUTHORIZATION=f"Token {token.key}")
                response = client.get("/api/prospects/")
                self.assertEqual(response.status_code, 200)
                rows = response.data
                if isinstance(rows, dict):
                    rows = rows["results"]
                self.assertEqual([row["id"] for row in rows], [expected.pk])

    def test_draft_creation_checks_prospect_and_finding(self):
        User = get_user_model()
        owner = User.objects.create_user(username="draft_owner")
        other = User.objects.create_user(username="other_owner")
        prospect = self.build_prospect(owner=owner)
        other_prospect = self.build_prospect(owner=other)
        prospect.save()
        other_prospect.save()

        finding = WebSiteFinding.objects.create(
            prospect=prospect,
            source_url="https://example.com",
            observation="The phone number is hard to find on mobile.",
        )
        client = APIClient()
        token, _ = Token.objects.get_or_create(user=owner)
        client.credentials(HTTP_AUTHORIZATION=f"Token {token.key}")
        url = f"/api/prospects/{prospect.pk}/drafts/"
        payload = {"finding_id": finding.pk}

        response = client.post(url, payload, format="json")
        self.assertEqual(response.status_code, 201)
        draft = OutreachDraft.objects.get(pk=response.data["id"])
        self.assertEqual(draft.finding_id, finding.pk)
        self.assertIn(finding.observation, draft.body)

        other_url = f"/api/prospects/{other_prospect.pk}/drafts/"
        self.assertEqual(client.post(other_url, payload, format="json").status_code, 404)

        other_prospect.owner = owner
        other_prospect.save(update_fields=["owner"])
        self.assertEqual(client.post(other_url, payload, format="json").status_code, 404)
        self.assertEqual(OutreachDraft.objects.count(), 1)

    def test_login_returns_token(self):
        User = get_user_model()
        user = User.objects.create_user(username="login_test", password="test-only-password")
        response = APIClient().post(
            "/api/auth/token/",
            {"username": "login_test", "password": "test-only-password"},
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertTrue(Token.objects.filter(user=user, key=response.data["token"]).exists())


    def test_create_prospect_uses_signed_in_owner(self):
        User = get_user_model()
        owner = User.objects.create_user(username="create_owner")
        other = User.objects.create_user(username="other_owner")
        client = APIClient()
        url = "/api/prospects/"
        payload = {
            "business_name": "Test Plumbing",
            "city": "Raleigh",
            "owner": other.pk,
        }

        self.assertEqual(client.post(url, payload, format="json").status_code, 401)

        token, _ = Token.objects.get_or_create(user=owner)
        client.credentials(HTTP_AUTHORIZATION=f"Token {token.key}")
        response = client.post(url, payload, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        prospect = Prospect.objects.get(pk=response.data["id"])
        self.assertEqual(prospect.owner_id, owner.pk)


    def test_audit_creates_finding_for_owner(self):
        User = get_user_model()
        owner = User.objects.create_user(username="audit_owner")
        prospect = self.build_prospect(
            owner=owner,
            website_url="https://example.com/",
        )
        prospect.save()

        client = APIClient()
        client.force_authenticate(user=owner)

        with patch("prospects.views.run_mobile_audit") as mock_audit:
            mock_audit.return_value = {"performance_score": 87, "lcp": "0.9 s"}
            response = client.post(f"/api/prospects/{prospect.pk}/audit/")
            mock_audit.assert_called_once_with(prospect.website_url)

        self.assertEqual(response.status_code, 201, response.data)
        finding = WebSiteFinding.objects.get(pk=response.data["finding_id"])
        self.assertEqual(finding.prospect_id, prospect.pk)

    def test_audit_rejects_another_users_prospect(self):
        User = get_user_model()
        owner = User.objects.create_user(username="audit_owner")
        other_user = User.objects.create_user(username="other_user")
        prospect = self.build_prospect(owner=owner, website_url="https://example.com/")
        prospect.save()

        client = APIClient()
        client.force_authenticate(user=other_user)

        with patch("prospects.views.run_mobile_audit") as mock_audit:
            response = client.post(f"/api/prospects/{prospect.pk}/audit/")
            self.assertEqual(response.status_code, 404)
            mock_audit.assert_not_called()

        self.assertFalse(WebSiteFinding.objects.filter(prospect=prospect).exists())


    def test_claude_draft_and_template_fallback(self):
        user = get_user_model().objects.create_user(username="suri_owner")
        prospect = self.build_prospect(owner=user)
        prospect.save()
        finding = WebSiteFinding.objects.create(
            prospect=prospect,
            source_url="https://example.com/",
            observation="Mobile Lighthouse performance: 91/100.",
        )
        client = APIClient()
        client.force_authenticate(user=user)
        url = f"/api/prospects/{prospect.pk}/drafts/"
        payload = {"finding_id": finding.pk}

        with patch.dict("os.environ", {"SURI_DRAFT_PROVIDER": "claude"}), patch(
            "prospects.views.generate_claude_outreach_draft"
        ) as claude:
            claude.return_value = {"subject": "A quick question", "body": "Hello!"}
            response = client.post(url, payload, format="json")
            self.assertEqual(response.status_code, 201)
            self.assertEqual(response.data["provider"], "claude")
            self.assertIs(response.data["fallback"], False)
            claude.assert_called_once_with(prospect.business_name, finding.observation)

            claude.side_effect = TimeoutError("Simulated timeout")
            response = client.post(url, payload, format="json")
            self.assertEqual(response.status_code, 201)
            self.assertEqual(response.data["provider"], "template")
            self.assertIs(response.data["fallback"], True)

class ProspectDeleteTests(TestCase):
    """DELETE /api/prospects/<id>/ (fixtures only; never touches real saved data)."""

    def setUp(self):
        User = get_user_model()
        self.owner = User.objects.create_user(username="delete_owner")
        self.other = User.objects.create_user(username="delete_other")
        self.prospect = Prospect.objects.create(business_name="Doomed Plumbing", city="Raleigh", owner=self.owner)
        self.finding = WebSiteFinding.objects.create(prospect=self.prospect, source_url="https://example.com", observation="Slow.")
        self.draft = OutreachDraft.objects.create(finding=self.finding, subject="Hi", body="Body")
        self.url = f"/api/prospects/{self.prospect.pk}/"

    def client_for(self, user):
        client = APIClient()
        token, _ = Token.objects.get_or_create(user=user)
        client.credentials(HTTP_AUTHORIZATION=f"Token {token.key}")
        return client

    def test_owner_deletes_prospect_with_204_and_no_body(self):
        response = self.client_for(self.owner).delete(self.url)
        self.assertEqual(response.status_code, 204)
        self.assertFalse(response.content)
        self.assertFalse(Prospect.objects.filter(pk=self.prospect.pk).exists())

    def test_delete_cascades_to_findings_and_drafts(self):
        self.client_for(self.owner).delete(self.url)
        self.assertFalse(WebSiteFinding.objects.filter(pk=self.finding.pk).exists())
        self.assertFalse(OutreachDraft.objects.filter(pk=self.draft.pk).exists())

    def test_delete_leaves_other_prospects_and_their_records_alone(self):
        keep = Prospect.objects.create(business_name="Keeper", city="Cary", owner=self.owner)
        keep_finding = WebSiteFinding.objects.create(prospect=keep, source_url="https://keep.example", observation="Ok.")
        keep_draft = OutreachDraft.objects.create(finding=keep_finding, subject="S", body="B")
        self.client_for(self.owner).delete(self.url)
        self.assertTrue(Prospect.objects.filter(pk=keep.pk).exists())
        self.assertTrue(WebSiteFinding.objects.filter(pk=keep_finding.pk).exists())
        self.assertTrue(OutreachDraft.objects.filter(pk=keep_draft.pk).exists())

    def test_unauthenticated_delete_is_401_and_deletes_nothing(self):
        response = APIClient().delete(self.url)
        self.assertEqual(response.status_code, 401)
        self.assertTrue(Prospect.objects.filter(pk=self.prospect.pk).exists())

    def test_other_users_prospect_is_404_and_survives_with_its_records(self):
        response = self.client_for(self.other).delete(self.url)
        self.assertEqual(response.status_code, 404)
        self.assertTrue(Prospect.objects.filter(pk=self.prospect.pk).exists())
        self.assertTrue(WebSiteFinding.objects.filter(pk=self.finding.pk).exists())
        self.assertTrue(OutreachDraft.objects.filter(pk=self.draft.pk).exists())

    def test_missing_prospect_is_404(self):
        response = self.client_for(self.owner).delete("/api/prospects/999999/")
        self.assertEqual(response.status_code, 404)

    def test_deleted_prospect_is_gone_from_the_list_and_cannot_be_deleted_twice(self):
        client = self.client_for(self.owner)
        client.delete(self.url)
        self.assertEqual(client.get("/api/prospects/").json(), [])
        self.assertEqual(client.delete(self.url).status_code, 404)

    def test_list_endpoint_still_works(self):
        self.assertEqual(len(self.client_for(self.owner).get("/api/prospects/").json()), 1)
