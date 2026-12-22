"""Agency client management endpoints and monthly recurring revenue."""
from datetime import timedelta

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from core.models import AuditLog
from organizations import services
from organizations.models import AgreementStatus, OrganizationStatus, Role, ServiceAgreement

from .factories import add_member, make_agency, make_client, make_user


def api(user):
    client = APIClient()
    client.force_authenticate(user)
    return client


class ClientManagementTests(TestCase):
    def setUp(self):
        self.owner = make_user("cm_owner")
        self.agency = make_agency("CM Agency", owner=self.owner)
        self.admin = make_user("cm_admin")
        self.staff = make_user("cm_staff")
        self.admin_m = add_member(self.admin, self.agency, Role.ADMIN)
        add_member(self.staff, self.agency, Role.STAFF)
        self.list_url = f"/api/orgs/{self.agency.pk}/clients/"

    def create(self, user=None, **extra):
        body = {"name": "Synthetic Heating Co", "industry": "hvac", "primary_contact_name": "Pat Example",
                "primary_contact_email": "pat@example.test", "website_url": "https://heating.example.test",
                "monthly_fee_cents": 75000, "contract_start_date": str(timezone.localdate()), **extra}
        return api(user or self.admin).post(self.list_url, body, format="json")

    def test_admin_creates_client_with_profile_agreement_and_checklist(self):
        response = self.create(account_manager=self.admin_m.pk)
        self.assertEqual(response.status_code, 201, response.data)
        body = response.json()
        self.assertEqual(body["status"], "onboarding")
        self.assertEqual(body["current_monthly_fee_cents"], 75000)
        self.assertEqual(body["profile"]["primary_contact_email"], "pat@example.test")
        self.assertEqual(len(body["profile"]["onboarding_checklist"]), 7)
        self.assertEqual(body["account_manager"]["membership_id"], self.admin_m.pk)
        self.assertEqual(len(body["agreements"]), 1)

    def test_staff_cannot_create_and_see_no_commercial_fields(self):
        self.assertEqual(self.create(user=self.staff).status_code, 403)
        client_id = self.create().json()["id"]
        detail = api(self.staff).get(f"{self.list_url}{client_id}/").json()
        for hidden in ("profile", "agreements", "current_monthly_fee_cents"):
            self.assertNotIn(hidden, detail)
        self.assertEqual(api(self.staff).patch(f"{self.list_url}{client_id}/", {"name": "x"}, format="json").status_code, 403)

    def test_update_fields_and_audit(self):
        client_id = self.create().json()["id"]
        checklist = [{"key": "kickoff_call", "label": "Kickoff call completed", "done": True}]
        response = api(self.admin).patch(f"{self.list_url}{client_id}/", {
            "status": "active", "onboarding_status": "in_progress", "primary_contact_phone": "555-0101",
            "internal_notes": "Synthetic note", "onboarding_checklist": checklist,
        }, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        body = response.json()
        self.assertEqual(body["status"], "active")
        self.assertEqual(body["profile"]["onboarding_checklist"], checklist)
        entry = AuditLog.objects.filter(action="client.updated").latest("pk")
        self.assertEqual(entry.metadata["fields"], sorted(
            ["status", "onboarding_status", "primary_contact_phone", "internal_notes", "onboarding_checklist"]))
        self.assertNotIn("Synthetic note", str(entry.metadata))

    def test_invalid_updates_are_rejected(self):
        client_id = self.create().json()["id"]
        url = f"{self.list_url}{client_id}/"
        for body in ({"status": "churned"}, {"onboarding_checklist": {"a": True}},
                     {"onboarding_checklist": [{"label": "no key"}]}, {"primary_contact_email": "nope"}):
            with self.subTest(body=body):
                self.assertEqual(api(self.admin).patch(url, body, format="json").status_code, 400)

    def test_account_manager_from_another_agency_is_rejected(self):
        other = add_member(make_user(), make_agency(owner=make_user()), Role.STAFF)
        self.assertEqual(self.create(account_manager=other.pk).status_code, 400)

    def test_cancelling_a_client_ends_its_agreements(self):
        client_id = self.create().json()["id"]
        api(self.admin).patch(f"{self.list_url}{client_id}/", {"status": "cancelled"}, format="json")
        self.assertEqual(ServiceAgreement.objects.get(organization_id=client_id).status, AgreementStatus.ENDED)

    def test_agreements_create_list_and_end(self):
        client_id = self.create(monthly_fee_cents=None).json()["id"]
        url = f"{self.list_url}{client_id}/agreements/"
        created = api(self.admin).post(url, {"monthly_fee_cents": 30000, "start_date": "2027-01-01"}, format="json")
        self.assertEqual(created.status_code, 201)
        self.assertEqual(len(api(self.admin).get(url).json()), 1)
        self.assertEqual(api(self.staff).get(url).status_code, 403)
        end_url = f"{url}{created.json()['id']}/end/"
        bad = api(self.admin).post(end_url, {"end_date": "2026-12-01"}, format="json")
        self.assertEqual(bad.status_code, 409)
        ended = api(self.admin).post(end_url, {"end_date": "2027-02-01"}, format="json")
        self.assertEqual(ended.json()["status"], "ended")
        self.assertEqual(api(self.admin).post(end_url, {}, format="json").status_code, 409)

    def test_status_filter(self):
        self.create()
        self.assertEqual(len(api(self.staff).get(f"{self.list_url}?status=onboarding").json()), 1)
        self.assertEqual(len(api(self.staff).get(f"{self.list_url}?status=active").json()), 0)


class MonthlyRecurringRevenueTests(TestCase):
    """MRR = active agreements, started, not ended, for onboarding/active clients of this
    agency. Projected only; collected revenue is never inferred."""

    def setUp(self):
        self.owner = make_user()
        self.agency = make_agency(owner=self.owner)
        self.today = timezone.localdate()

    def client_with(self, fee, *, status=OrganizationStatus.ACTIVE, agreement_status=AgreementStatus.ACTIVE,
                    start_offset=-30, end_offset=None, agency=None, owner=None):
        agency = agency or self.agency
        client = make_client(agency, owner or self.owner)
        client.status = status
        client.save()
        ServiceAgreement.objects.create(
            organization=client, agency=agency, monthly_fee_cents=fee, status=agreement_status,
            start_date=self.today + timedelta(days=start_offset),
            end_date=None if end_offset is None else self.today + timedelta(days=end_offset),
        )
        return client

    def test_only_counting_agreements_are_included(self):
        self.client_with(50000)                                              # counts
        self.client_with(25000, status=OrganizationStatus.ONBOARDING)        # counts
        self.client_with(10000, end_offset=10)                               # counts (ends later)
        self.client_with(99999, start_offset=5)                              # scheduled, not MRR
        self.client_with(88888, end_offset=-1)                               # already ended by date
        self.client_with(77777, agreement_status=AgreementStatus.PAUSED)     # paused agreement
        self.client_with(66666, agreement_status=AgreementStatus.ENDED, end_offset=0)
        self.client_with(55555, status=OrganizationStatus.PAUSED)            # paused client
        self.client_with(44444, status=OrganizationStatus.CANCELLED)         # cancelled client
        other_owner = make_user()
        self.client_with(33333, agency=make_agency(owner=other_owner), owner=other_owner)  # other agency

        result = services.calculate_mrr(self.agency)
        self.assertEqual(result["projected_mrr_cents"], 50000 + 25000 + 10000)
        self.assertEqual(result["counting_agreements"], 3)
        self.assertEqual(result["counting_clients"], 3)
        self.assertEqual(result["scheduled_mrr_cents"], 99999)
        self.assertIsNone(result["collected_revenue_cents"])

    def test_multiple_agreements_for_one_client_sum(self):
        client = self.client_with(20000)
        ServiceAgreement.objects.create(organization=client, agency=self.agency, monthly_fee_cents=5000,
                                        start_date=self.today)
        self.assertEqual(services.calculate_mrr(self.agency)["projected_mrr_cents"], 25000)
        self.assertEqual(services.current_monthly_fee_cents(client), 25000)

    def test_empty_agency_has_zero_mrr(self):
        self.assertEqual(services.calculate_mrr(self.agency)["projected_mrr_cents"], 0)

    def test_revenue_endpoint_is_admin_only(self):
        self.client_with(12345)
        staff = make_user()
        add_member(staff, self.agency, Role.STAFF)
        url = f"/api/orgs/{self.agency.pk}/revenue/"
        self.assertEqual(api(staff).get(url).status_code, 403)
        self.assertEqual(api(self.owner).get(url).json()["projected_mrr_cents"], 12345)
        client_member = make_user()
        client = self.client_with(1)
        add_member(client_member, client, Role.OWNER)
        self.assertEqual(api(client_member).get(f"/api/orgs/{client.pk}/revenue/").status_code, 404)
