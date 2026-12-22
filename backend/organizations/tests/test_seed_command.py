from io import StringIO

from django.core.management import CommandError, call_command
from django.test import TestCase, override_settings

from organizations.models import Membership, Organization


class SeedDevDataTests(TestCase):
    @override_settings(DEBUG=False)
    def test_refuses_without_debug(self):
        with self.assertRaises(CommandError):
            call_command("seed_dev_data", password="Synthetic-Pass-9931", stdout=StringIO())

    @override_settings(DEBUG=True)
    def test_creates_synthetic_data_idempotently(self):
        call_command("seed_dev_data", password="Synthetic-Pass-9931", stdout=StringIO())
        counts = (Organization.objects.count(), Membership.objects.count())
        call_command("seed_dev_data", password="Synthetic-Pass-9931", stdout=StringIO())
        self.assertEqual((Organization.objects.count(), Membership.objects.count()), counts)
        self.assertEqual(counts[0], 4)
        industries = set(Organization.objects.filter(kind="client").values_list("industry", flat=True))
        self.assertEqual(industries, {"hvac", "plumbing", "legal"})

    @override_settings(DEBUG=True)
    def test_rejects_weak_password(self):
        with self.assertRaises(CommandError):
            call_command("seed_dev_data", password="123", stdout=StringIO())
