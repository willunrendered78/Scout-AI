"""B0 foundations: health check, backwards-compatible pagination, audit log
immutability, hermetic tests and secure-by-default DRF settings."""
import os
from unittest.mock import patch

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from django.test import TestCase
from rest_framework.test import APIClient

from core.audit import record_audit_event
from core.models import AuditLog
from prospects.models import Prospect


class HealthCheckTests(TestCase):
    def test_healthy_without_authentication(self):
        response = APIClient().get("/api/health/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok", "checks": {"database": "ok", "cache": "ok"}})
        self.assertEqual(response["Cache-Control"], "no-store")

    def test_database_failure_is_503_without_details(self):
        with patch("core.views.connection.cursor", side_effect=RuntimeError("secret host db:5432")):
            response = APIClient().get("/api/health/")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()["checks"]["database"], "error")
        self.assertNotIn("5432", response.content.decode())

    def test_cache_failure_is_503(self):
        with patch("core.views.cache.get", return_value=None):
            response = APIClient().get("/api/health/")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()["checks"], {"database": "ok", "cache": "error"})

    def test_not_throttled(self):
        client = APIClient()
        statuses = {client.get("/api/health/").status_code for _ in range(40)}
        self.assertEqual(statuses, {200})


class ProspectPaginationCompatibilityTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="pager")
        for n in range(3):
            Prospect.objects.create(owner=self.user, business_name=f"Synthetic {n}", city="Raleigh")
        self.client_api = APIClient()
        self.client_api.force_authenticate(self.user)

    def test_default_response_is_still_a_plain_list(self):
        response = self.client_api.get("/api/prospects/")
        self.assertEqual(response.status_code, 200)
        self.assertIsInstance(response.json(), list)
        self.assertEqual([p["business_name"] for p in response.json()], ["Synthetic 0", "Synthetic 1", "Synthetic 2"])

    def test_paginated_envelope_only_on_request(self):
        response = self.client_api.get("/api/prospects/?page_size=2")
        body = response.json()
        self.assertEqual(body["count"], 3)
        self.assertEqual(len(body["results"]), 2)
        self.assertIsNotNone(body["next"])
        second = self.client_api.get("/api/prospects/?page=2&page_size=2").json()
        self.assertEqual([p["business_name"] for p in second["results"]], ["Synthetic 2"])

    def test_page_size_is_capped(self):
        body = self.client_api.get("/api/prospects/?page_size=100000").json()
        self.assertEqual(len(body["results"]), 3)
        from core.pagination import OptionalPageNumberPagination
        self.assertEqual(OptionalPageNumberPagination.max_page_size, 100)


class AuditLogTests(TestCase):
    def test_entries_cannot_be_changed_or_deleted(self):
        entry = record_audit_event(action="test.event", metadata={"k": "v"})
        entry.action = "tampered"
        with self.assertRaises(ValidationError):
            entry.save()
        with self.assertRaises(ValidationError):
            entry.delete()
        self.assertEqual(AuditLog.objects.get(pk=entry.pk).action, "test.event")


class SettingsTests(TestCase):
    def test_tests_run_hermetically(self):
        self.assertEqual(os.environ.get("SURI_DRAFT_PROVIDER"), "template")
        self.assertNotIn("ANTHROPIC_API_KEY", os.environ)
        self.assertNotIn("PAGESPEED_API_KEY", os.environ)
        self.assertEqual(settings.CACHES["default"]["BACKEND"], "django.core.cache.backends.locmem.LocMemCache")

    def test_drf_is_secure_by_default(self):
        rf = settings.REST_FRAMEWORK
        self.assertEqual(rf["DEFAULT_PERMISSION_CLASSES"], ["rest_framework.permissions.IsAuthenticated"])
        self.assertEqual(rf["DEFAULT_AUTHENTICATION_CLASSES"], ["config.authentication.CookieJWTAuthentication"])
        self.assertIn("rest_framework.throttling.AnonRateThrottle", rf["DEFAULT_THROTTLE_CLASSES"])
        self.assertNotIn("DEFAULT_PAGINATION_CLASS", rf)

    def test_database_host_is_configurable(self):
        self.assertEqual(settings.DATABASES["default"]["HOST"], os.getenv("POSTGRES_HOST", "db"))

    def test_existing_prospect_endpoints_are_still_throttled(self):
        from prospects.views import ProspectList
        names = [type(t).__name__ for t in ProspectList().get_throttles()]
        self.assertEqual(names, ["AnonRateThrottle", "UserRateThrottle"])


class DeploymentCheckTests(TestCase):
    def test_missing_proxy_count_is_reported_as_a_deploy_warning(self):
        from django.test import override_settings

        from core.checks import trusted_proxy_count_configured

        rf = dict(settings.REST_FRAMEWORK, NUM_PROXIES=None)
        with override_settings(REST_FRAMEWORK=rf):
            self.assertEqual([w.id for w in trusted_proxy_count_configured(None)], ["scoutai.W001"])
        with override_settings(REST_FRAMEWORK=dict(rf, NUM_PROXIES=1)):
            self.assertEqual(trusted_proxy_count_configured(None), [])
