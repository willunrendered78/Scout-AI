from io import StringIO

from django.core.management import CommandError, call_command
from django.test import TestCase, override_settings

from organizations import services
from organizations.models import AccessType, Membership, Organization, ServiceAgreement
from prospects.models import Prospect, ProspectActivity

PASSWORD = "Synthetic-Pass-9931"


class SeedDevDataTests(TestCase):
    @override_settings(DEBUG=False)
    def test_refuses_without_debug(self):
        with self.assertRaises(CommandError):
            call_command("seed_dev_data", password=PASSWORD, stdout=StringIO())

    @override_settings(DEBUG=True)
    def test_rejects_weak_password(self):
        with self.assertRaises(CommandError):
            call_command("seed_dev_data", password="123", stdout=StringIO())

    @override_settings(DEBUG=True)
    def test_creates_the_demo_dataset_idempotently(self):
        def counts():
            return tuple(m.objects.count() for m in (Organization, Membership, Prospect, ServiceAgreement, ProspectActivity))

        call_command("seed_dev_data", password=PASSWORD, stdout=StringIO())
        first = counts()
        call_command("seed_dev_data", password=PASSWORD, stdout=StringIO())
        self.assertEqual(counts(), first)

        agency = Organization.objects.get(kind="agency")
        self.assertIn("synthetic", agency.name)
        clients = {c.name: c for c in agency.managed_clients.all()}
        by = lambda industry, status: [c for c in clients.values() if c.industry == industry and c.status == status]  # noqa: E731
        self.assertEqual(len(by("hvac", "active")), 2)
        self.assertEqual(len(by("plumbing", "active")), 1)
        self.assertEqual(len(by("legal", "onboarding")), 1)

        prospects = Prospect.objects.filter(organization=agency)
        for industry in ("hvac", "plumbing", "legal"):
            self.assertGreaterEqual(prospects.filter(industry=industry).count(), 3)
        self.assertGreaterEqual(prospects.values("stage").distinct().count(), 8)
        self.assertTrue(all(p.email.endswith("@example.test") for p in prospects))
        self.assertEqual(prospects.filter(converted_client__isnull=False).count(), 2)

        mrr = services.calculate_mrr(agency)
        self.assertEqual(mrr["projected_mrr_cents"], 89900 + 74900 + 64900)  # law firm starts later
        self.assertEqual(mrr["scheduled_mrr_cents"], 120000)
        staff_access = Membership.objects.get(user__username="dev_agency_staff",
                                              organization__name="Synthetic Comfort HVAC")
        self.assertEqual(staff_access.access_type, AccessType.MANAGED_SERVICE)

    @override_settings(DEBUG=True)
    def test_upgrades_the_b1_seed_without_duplicates(self):
        from organizations.services import create_agency_organization, create_client_organization
        from organizations.tests.factories import make_user

        owner = make_user("dev_agency_owner")
        old = create_agency_organization(name="ScoutAI Dev Agency", owner=owner)
        create_client_organization(agency=old, name="Synthetic Flow Plumbing", industry="plumbing", created_by=owner)
        call_command("seed_dev_data", password=PASSWORD, stdout=StringIO())
        self.assertEqual(Organization.objects.filter(kind="agency").count(), 1)
        self.assertEqual(Organization.objects.filter(name="Synthetic Flow Plumbing").count(), 1)
