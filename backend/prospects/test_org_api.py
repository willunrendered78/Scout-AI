"""B2 prospect API: organization scoping, owner privacy, editing, pipeline, activity,
legacy endpoint compatibility, conversion and the agency overview."""
from unittest.mock import patch

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from core.models import AuditLog
from organizations.models import (
    AccessType,
    ClientProfile,
    Invitation,
    Membership,
    Organization,
    OrganizationKind,
    Role,
    ServiceAgreement,
)
from organizations.tests.factories import add_member, make_agency, make_client, make_user

from .models import ActivityKind, OutreachDraft, Prospect, ProspectActivity, ProspectStage, WebSiteFinding


def api(user):
    client = APIClient()
    client.force_authenticate(user)
    return client


class ProspectFixture(TestCase):
    def setUp(self):
        self.owner = make_user("p_owner")
        self.agency = make_agency("Prospect Agency", owner=self.owner)
        self.admin = make_user("p_admin")
        self.staff = make_user("p_staff")
        self.viewer = make_user("p_viewer")
        self.admin_m = add_member(self.admin, self.agency, Role.ADMIN)
        self.staff_m = add_member(self.staff, self.agency, Role.STAFF)
        add_member(self.viewer, self.agency, Role.VIEWER)
        self.url = f"/api/orgs/{self.agency.pk}/prospects/"

    def make_prospect(self, user=None, **fields):
        body = {"business_name": "Synthetic Air Pros", "city": "Raleigh", "state": "nc",
                "industry": "hvac", "category": "Residential HVAC", **fields}
        response = api(user or self.staff).post(self.url, body, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        return response.json()


class ProspectCrudTests(ProspectFixture):
    def test_create_sets_org_owner_and_activity(self):
        data = self.make_prospect(contact_name="Jo Example", phone="555-0110", email="jo@example.test",
                                  zip_code="27601", latitude=35.7796, longitude=-78.6382,
                                  google_place_id="synthetic-place-1", estimated_monthly_value_cents=60000,
                                  next_follow_up_date="2027-01-05", organization=999, owner=1)
        prospect = Prospect.objects.get(pk=data["id"])
        self.assertEqual((prospect.organization, prospect.owner), (self.agency, self.staff))
        self.assertEqual(data["state"], "NC")
        self.assertEqual(data["latitude"], 35.7796)
        self.assertEqual(data["stage"], "new")
        self.assertEqual(data["stage_label"], "New Prospect")
        self.assertTrue(ProspectActivity.objects.filter(prospect=prospect, kind=ActivityKind.CREATED).exists())

    def test_validation(self):
        for field, value in (("state", "North Carolina"), ("zip_code", "2760"), ("latitude", 91),
                             ("longitude", -181), ("email", "not-an-email"), ("website_url", "nope"),
                             ("industry", "dentistry"), ("stage", "maybe"), ("stage", "won"),
                             ("estimated_monthly_value_cents", -5)):
            with self.subTest(field=field):
                response = api(self.staff).post(self.url, {"business_name": "X", "city": "Y", field: value}, format="json")
                self.assertEqual(response.status_code, 400)

    def test_viewer_cannot_create_or_edit(self):
        response = api(self.viewer).post(self.url, {"business_name": "X", "city": "Y"}, format="json")
        self.assertEqual(response.status_code, 403)

    def test_edit_records_changed_fields(self):
        data = self.make_prospect()
        response = api(self.staff).patch(f"{self.url}{data['id']}/", {"phone": "555-0199", "notes": "Synthetic"}, format="json")
        self.assertEqual(response.status_code, 200)
        activity = ProspectActivity.objects.filter(kind=ActivityKind.UPDATED).latest("pk")
        self.assertEqual(activity.metadata["fields"], ["notes", "phone"])

    def test_stage_cannot_be_patched(self):
        data = self.make_prospect()
        response = api(self.staff).patch(f"{self.url}{data['id']}/", {"stage": "won"}, format="json")
        self.assertEqual(response.status_code, 400)

    def test_filters_and_search(self):
        self.make_prospect(business_name="Synthetic Pipes", industry="plumbing")
        self.make_prospect(business_name="Synthetic Law", industry="legal", city="Durham")
        self.assertEqual(len(api(self.staff).get(f"{self.url}?industry=plumbing").json()), 1)
        self.assertEqual(len(api(self.staff).get(f"{self.url}?search=durham").json()), 1)
        self.assertEqual(len(api(self.staff).get(f"{self.url}?stage=new").json()), 2)
        self.assertEqual(api(self.staff).get(f"{self.url}?page_size=1").json()["count"], 2)


class ProspectPrivacyAndIsolationTests(ProspectFixture):
    def test_prospects_are_private_to_their_owner_even_for_admins(self):
        data = self.make_prospect(user=self.staff)
        for user in (self.admin, self.owner, self.viewer):
            with self.subTest(user=user.username):
                c = api(user)
                self.assertEqual(c.get(f"{self.url}{data['id']}/").status_code, 404)
                self.assertEqual(c.get(self.url).json(), [])
                # Writes: the role check runs first (viewer -> 403); higher roles still can't see it (404).
                expected = 403 if user is self.viewer else 404
                self.assertEqual(c.post(f"{self.url}{data['id']}/stage/", {"stage": "lost"}, format="json").status_code, expected)
        self.assertEqual(Prospect.objects.get(pk=data["id"]).stage, "new")

    def test_other_organizations_and_client_orgs_get_404(self):
        data = self.make_prospect()
        other_owner = make_user()
        other_agency = make_agency(owner=other_owner)
        c = api(other_owner)
        self.assertEqual(c.get(self.url).status_code, 404)
        self.assertEqual(c.get(f"/api/orgs/{other_agency.pk}/prospects/{data['id']}/").status_code, 404)
        client_org = make_client(self.agency, self.owner)
        self.assertEqual(api(self.owner).get(f"/api/orgs/{client_org.pk}/prospects/").status_code, 404)
        self.assertEqual(api(self.owner).get(f"/api/orgs/{client_org.pk}/overview/").status_code, 404)

    def test_revoked_member_loses_prospects_in_new_and_legacy_endpoints(self):
        data = self.make_prospect()
        self.staff_m.is_active, self.staff_m.revoked_at = False, timezone.now()
        self.staff_m.save()
        self.assertEqual(api(self.staff).get(self.url).status_code, 404)
        self.assertEqual(api(self.staff).get("/api/prospects/").json(), [])
        self.assertEqual(api(self.staff).delete(f"/api/prospects/{data['id']}/").status_code, 404)


class StageAndActivityTests(ProspectFixture):
    def test_stage_change_records_history_and_contacted(self):
        data = self.make_prospect()
        url = f"{self.url}{data['id']}/stage/"
        response = api(self.staff).post(url, {"stage": "contacted", "note": "Called the office"}, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["stage"], "contacted")
        self.assertTrue(response.json()["contacted"])
        api(self.staff).post(url, {"stage": "follow_up_required"}, format="json")
        api(self.staff).post(url, {"stage": "researched"}, format="json")  # backwards is allowed
        prospect = Prospect.objects.get(pk=data["id"])
        self.assertTrue(prospect.contacted)  # never cleared automatically
        history = api(self.staff).get(f"{self.url}{data['id']}/activities/").json()
        changes = [(a["from_stage"], a["to_stage"]) for a in history if a["kind"] == "stage_changed"]
        self.assertEqual(changes, [("follow_up_required", "researched"), ("contacted", "follow_up_required"), ("new", "contacted")])
        self.assertEqual(history[-1]["kind"], "created")

    def test_all_eleven_stages_are_supported(self):
        data = self.make_prospect()
        for stage in ProspectStage.values:
            with self.subTest(stage=stage):
                response = api(self.staff).post(f"{self.url}{data['id']}/stage/", {"stage": stage}, format="json")
                self.assertEqual(response.status_code, 200)
        self.assertEqual(len(ProspectStage.values), 11)
        self.assertEqual(api(self.staff).post(f"{self.url}{data['id']}/stage/", {"stage": "bogus"}, format="json").status_code, 400)

    def test_notes(self):
        data = self.make_prospect()
        response = api(self.staff).post(f"{self.url}{data['id']}/activities/", {"note": "Owner prefers email"}, format="json")
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["actor"]["id"], self.staff.pk)
        self.assertEqual(api(self.staff).post(f"{self.url}{data['id']}/activities/", {"note": ""}, format="json").status_code, 400)

    def test_pipeline_summary(self):
        self.make_prospect(estimated_monthly_value_cents=50000)
        other = self.make_prospect(estimated_monthly_value_cents=30000)
        api(self.staff).post(f"{self.url}{other['id']}/stage/", {"stage": "proposal_sent"}, format="json")
        body = api(self.staff).get(f"/api/orgs/{self.agency.pk}/pipeline/").json()
        stages = {row["stage"]: row for row in body["stages"]}
        self.assertEqual(len(stages), 11)
        self.assertEqual((stages["new"]["count"], stages["new"]["estimated_monthly_value_cents"]), (1, 50000))
        self.assertEqual(stages["proposal_sent"]["count"], 1)
        self.assertEqual(stages["won"]["count"], 0)


class LegacyEndpointCompatibilityTests(TestCase):
    """The original /api/prospects/ endpoints keep their response shapes."""

    LEGACY_KEYS = ["business_name", "city", "contacted", "id", "notes", "website_url"]

    def test_legacy_shape_and_personal_agency_for_solo_users(self):
        user = make_user("solo")
        response = api(user).post("/api/prospects/", {"business_name": "Solo HVAC", "city": "Cary"}, format="json")
        self.assertEqual(response.status_code, 201)
        self.assertEqual(sorted(response.json()), self.LEGACY_KEYS)
        self.assertEqual(sorted(api(user).get("/api/prospects/").json()[0]), self.LEGACY_KEYS)
        prospect = Prospect.objects.get(pk=response.json()["id"])
        self.assertEqual(prospect.organization.kind, OrganizationKind.AGENCY)
        self.assertTrue(Membership.objects.filter(user=user, organization=prospect.organization, role=Role.OWNER).exists())
        # A second prospect reuses the same agency.
        api(user).post("/api/prospects/", {"business_name": "Solo 2", "city": "Cary"}, format="json")
        self.assertEqual(Organization.objects.filter(kind="agency", memberships__user=user).count(), 1)

    def test_legacy_create_refuses_to_guess_between_agencies(self):
        user = make_user()
        make_agency(owner=user)
        make_agency(owner=user)
        response = api(user).post("/api/prospects/", {"business_name": "X", "city": "Y"}, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertIn("more than one agency", response.json()["detail"])
        self.assertFalse(Prospect.objects.exists())

    def test_client_only_users_cannot_create_agency_prospects(self):
        owner = make_user()
        client_org = make_client(make_agency(owner=owner), owner)
        client_user = make_user()
        add_member(client_user, client_org, Role.OWNER)
        response = api(client_user).post("/api/prospects/", {"business_name": "X", "city": "Y"}, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertFalse(Organization.objects.filter(memberships__user=client_user, kind="agency").exists())

    def test_audit_and_draft_record_activity_and_advance_stage(self):
        user = make_user()
        make_agency(owner=user)
        prospect = Prospect.objects.create(owner=user, business_name="A", city="B", website_url="https://a.example.test/")
        c = api(user)
        with patch("prospects.views.run_mobile_audit", return_value={"performance_score": 50, "lcp": "4 s"}):
            audit = c.post(f"/api/prospects/{prospect.pk}/audit/")
        self.assertEqual(sorted(audit.json()), ["finding_id", "lcp", "observation", "performance_score"])
        prospect.refresh_from_db()
        self.assertEqual(prospect.stage, ProspectStage.AUDITED)
        draft = c.post(f"/api/prospects/{prospect.pk}/drafts/", {"finding_id": audit.json()["finding_id"]}, format="json")
        self.assertEqual(sorted(draft.json()), ["body", "fallback", "finding_id", "id", "provider", "subject"])
        prospect.refresh_from_db()
        self.assertEqual(prospect.stage, ProspectStage.OUTREACH_DRAFTED)
        kinds = list(prospect.activities.values_list("kind", flat=True))
        self.assertIn(ActivityKind.AUDIT, kinds)
        self.assertIn(ActivityKind.DRAFT, kinds)

    def test_automatic_moves_never_go_backwards(self):
        user = make_user()
        make_agency(owner=user)
        prospect = Prospect.objects.create(owner=user, business_name="A", city="B", website_url="https://a.example.test/",
                                           stage=ProspectStage.NEGOTIATING)
        with patch("prospects.views.run_mobile_audit", return_value={"performance_score": 50, "lcp": ""}):
            api(user).post(f"/api/prospects/{prospect.pk}/audit/")
        prospect.refresh_from_db()
        self.assertEqual(prospect.stage, ProspectStage.NEGOTIATING)


class ConversionTests(ProspectFixture):
    def setUp(self):
        super().setUp()
        self.prospect_data = self.make_prospect(
            user=self.admin, business_name="Synthetic Cooling LLC", contact_name="Sam Example",
            email="sam@example.test", phone="555-0123", website_url="https://cooling.example.test",
            industry="hvac",
        )
        self.prospect = Prospect.objects.get(pk=self.prospect_data["id"])
        finding = WebSiteFinding.objects.create(prospect=self.prospect, source_url="https://cooling.example.test",
                                                observation="Synthetic finding")
        OutreachDraft.objects.create(finding=finding, subject="s", body="b")
        self.convert_url = f"{self.url}{self.prospect.pk}/convert/"

    def convert(self, user=None, **extra):
        body = {"monthly_fee_cents": 89900, "account_manager": self.staff_m.pk, **extra}
        return api(user or self.admin).post(self.convert_url, body, format="json")

    def test_conversion_creates_everything_atomically_and_preserves_the_prospect(self):
        invitations_before = Invitation.objects.count()
        response = self.convert(contract_start_date="2027-01-04")
        self.assertEqual(response.status_code, 201, response.data)
        client = Organization.objects.get(pk=response.json()["client_id"])
        self.assertEqual((client.kind, client.industry, client.status, client.managed_by),
                         ("client", "hvac", "onboarding", self.agency))
        profile = ClientProfile.objects.get(organization=client)
        self.assertEqual((profile.primary_contact_name, profile.primary_contact_email, profile.website_url),
                         ("Sam Example", "sam@example.test", "https://cooling.example.test"))
        self.assertEqual(profile.account_manager, self.staff_m)
        self.assertEqual(len(profile.onboarding_checklist), 7)
        self.assertEqual(str(profile.contract_start_date), "2027-01-04")
        agreement = ServiceAgreement.objects.get(organization=client)
        self.assertEqual((agreement.monthly_fee_cents, agreement.status), (89900, "active"))
        access = Membership.objects.get(organization=client, user=self.admin)
        self.assertEqual((access.access_type, access.role), (AccessType.MANAGED_SERVICE, Role.ADMIN))
        self.prospect.refresh_from_db()
        self.assertEqual((self.prospect.converted_client, self.prospect.stage), (client, ProspectStage.WON))
        self.assertIsNotNone(self.prospect.converted_at)
        self.assertTrue(WebSiteFinding.objects.filter(prospect=self.prospect).exists())  # research preserved
        self.assertTrue(OutreachDraft.objects.filter(finding__prospect=self.prospect).exists())
        self.assertTrue(ProspectActivity.objects.filter(prospect=self.prospect, kind=ActivityKind.CONVERTED).exists())
        audit = AuditLog.objects.get(action="prospect.converted")
        self.assertEqual(audit.metadata["client_id"], client.pk)
        self.assertEqual(Invitation.objects.count(), invitations_before)  # nothing sent or created
        detail = api(self.admin).get(f"/api/orgs/{self.agency.pk}/clients/{client.pk}/").json()
        self.assertEqual(detail["source_prospect_id"], self.prospect.pk)
        self.assertIsNotNone(detail["converted_at"])

    def test_duplicate_conversion_is_prevented(self):
        self.assertEqual(self.convert().status_code, 201)
        clients = Organization.objects.filter(kind="client").count()
        self.assertEqual(self.convert().status_code, 409)
        self.assertEqual(Organization.objects.filter(kind="client").count(), clients)

    def test_staff_cannot_convert_and_failures_leave_no_trace(self):
        staff_prospect = self.make_prospect(user=self.staff)
        response = api(self.staff).post(f"{self.url}{staff_prospect['id']}/convert/", {"monthly_fee_cents": 1}, format="json")
        self.assertEqual(response.status_code, 403)
        other_m = add_member(make_user(), make_agency(owner=make_user()), Role.STAFF)
        self.assertEqual(self.convert(account_manager=other_m.pk).status_code, 400)
        self.assertEqual(self.convert(monthly_fee_cents=-1).status_code, 400)
        self.assertFalse(Organization.objects.filter(kind="client").exists())
        self.prospect.refresh_from_db()
        self.assertIsNone(self.prospect.converted_client)

    def test_source_prospect_is_revealed_only_to_its_owner(self):
        client_id = self.convert().json()["client_id"]
        self.assertEqual(api(self.admin).get(f"/api/orgs/{self.agency.pk}/clients/{client_id}/").json()["source_prospect_id"],
                         self.prospect.pk)
        self.assertIsNone(api(self.owner).get(f"/api/orgs/{self.agency.pk}/clients/{client_id}/").json()["source_prospect_id"])
        self.assertIsNone(api(self.staff).get(f"/api/orgs/{self.agency.pk}/clients/").json()[0]["source_prospect_id"])

    def test_converted_prospect_is_kept(self):
        self.convert()
        self.assertEqual(api(self.admin).delete(f"{self.url}{self.prospect.pk}/").status_code, 409)
        self.assertEqual(api(self.admin).delete(f"/api/prospects/{self.prospect.pk}/").status_code, 409)
        response = api(self.admin).post(f"{self.url}{self.prospect.pk}/stage/", {"stage": "lost"}, format="json")
        self.assertEqual(response.status_code, 409)
        self.assertTrue(Prospect.objects.filter(pk=self.prospect.pk).exists())


class AgencyOverviewTests(ProspectFixture):
    def test_metrics_come_from_stored_data(self):
        ids = [self.make_prospect(user=self.admin)["id"] for _ in range(4)]
        c = api(self.admin)
        stage = lambda pid, s: c.post(f"{self.url}{pid}/stage/", {"stage": s}, format="json")  # noqa: E731
        stage(ids[0], "contacted")
        stage(ids[1], "discovery_call_scheduled")
        stage(ids[2], "negotiating")
        c.post(f"{self.url}{ids[3]}/convert/", {"monthly_fee_cents": 50000}, format="json")
        self.make_prospect(user=self.staff)  # someone else's prospect: not in admin's metrics
        body = c.get(f"/api/orgs/{self.agency.pk}/overview/").json()
        self.assertEqual(body["prospects"], {
            "scope": "own", "total": 4, "contacted": 4, "discovery_calls_scheduled": 1,
            "proposals_outstanding": 1, "converted": 1, "conversion_rate": 0.25,
        })
        self.assertEqual(body["clients"]["onboarding"], 1)
        self.assertEqual(body["revenue"]["projected_mrr_cents"], 50000)
        self.assertIsNone(body["revenue"]["collected_revenue_cents"])

    def test_staff_see_no_revenue_and_viewers_no_overview(self):
        body = api(self.staff).get(f"/api/orgs/{self.agency.pk}/overview/").json()
        self.assertIsNone(body["revenue"])
        self.assertIsNone(body["prospects"]["conversion_rate"])  # no prospects: no fake rate
        self.assertEqual(api(self.viewer).get(f"/api/orgs/{self.agency.pk}/overview/").status_code, 403)
