from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from prospects.models import Prospect


class JWTFlowTests(TestCase):
    def test_login_refresh_logout_and_prospect_isolation(self):
        User = get_user_model()
        password = "test-password-not-used-outside-ci"
        owner = User.objects.create_user(username="jwt-owner", password=password)
        other = User.objects.create_user(username="jwt-other", password=password)
        own = Prospect.objects.create(owner=owner, business_name="Own shop", city="Raleigh")
        Prospect.objects.create(owner=other, business_name="Other shop", city="Cary")

        client = APIClient(enforce_csrf_checks=True)
        base = "/api/auth/jwt/"
        credentials = {"username": owner.username, "password": password}
        self.assertEqual(client.post(base + "login/", credentials, format="json").status_code, 403)
        self.assertEqual(client.get(base + "csrf/").status_code, 200)
        csrf = {"HTTP_X_CSRFTOKEN": client.cookies["csrftoken"].value}
        login = client.post(base + "login/", credentials, format="json", **csrf)
        self.assertEqual(login.status_code, 200)
        self.assertTrue(login.cookies["access"]["httponly"])
        self.assertTrue(login.cookies["refresh"]["httponly"])

        prospects = client.get("/api/prospects/")
        self.assertEqual(prospects.status_code, 200)
        self.assertEqual([p["id"] for p in prospects.json()], [own.pk])

        first_refresh = client.cookies["refresh"].value
        self.assertEqual(client.post(base + "refresh/").status_code, 403)
        self.assertEqual(client.post(base + "refresh/", **csrf).status_code, 200)
        rotated_refresh = client.cookies["refresh"].value
        self.assertNotEqual(first_refresh, rotated_refresh)
        client.cookies["refresh"] = first_refresh
        self.assertEqual(client.post(base + "refresh/", **csrf).status_code, 401)
        client.cookies["refresh"] = rotated_refresh

        self.assertEqual(client.post(base + "logout/", **csrf).status_code, 204)
        self.assertEqual(client.get("/api/prospects/").status_code, 401)
        client.cookies["refresh"] = rotated_refresh
        self.assertEqual(client.post(base + "refresh/", **csrf).status_code, 401)