"""Concurrency tests: real parallel transactions against Postgres.

TransactionTestCase is required: TestCase wraps each test in one transaction, so row
locks (SELECT ... FOR UPDATE) would never be contended. Each thread gets its own database
connection; a Barrier releases both threads at the same moment.
"""
import threading

from django.db import connection
from django.test import TransactionTestCase
from rest_framework.test import APIClient

from organizations import services
from organizations.models import Invitation, Membership, Role

from .factories import add_member, make_agency, make_user


def run_concurrently(*callables):
    """Run callables in parallel threads; return each one's result or raised exception."""
    barrier = threading.Barrier(len(callables))
    results = [None] * len(callables)

    def worker(index, fn):
        try:
            barrier.wait(timeout=10)
            results[index] = fn()
        except Exception as exc:  # captured for assertions
            results[index] = exc
        finally:
            connection.close()

    threads = [threading.Thread(target=worker, args=(i, fn)) for i, fn in enumerate(callables)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)
    return results


class ConcurrencyTests(TransactionTestCase):
    def setUp(self):
        self.owner_a = make_user("conc_owner_a")
        self.agency = make_agency("Concurrency Agency", owner=self.owner_a)
        self.owner_b = make_user("conc_owner_b")
        self.owner_b_m = add_member(self.owner_b, self.agency, Role.OWNER)
        self.owner_a_m = Membership.objects.get(user=self.owner_a, organization=self.agency)

    def test_two_owners_revoking_each_other_never_leaves_zero_owners(self):
        results = run_concurrently(
            lambda: services.revoke_membership(actor_membership=self.owner_a_m, target_membership=self.owner_b_m),
            lambda: services.revoke_membership(actor_membership=self.owner_b_m, target_membership=self.owner_a_m),
        )
        failures = [r for r in results if isinstance(r, Exception)]
        self.assertEqual(len(failures), 1, results)
        self.assertIsInstance(failures[0], services.PermissionDenied)
        self.assertEqual(Membership.objects.active().filter(organization=self.agency, role=Role.OWNER).count(), 1)

    def test_two_owners_demoting_each_other_never_leaves_zero_owners(self):
        results = run_concurrently(
            lambda: services.change_member_role(actor_membership=self.owner_a_m, target_membership=self.owner_b_m, new_role=Role.STAFF),
            lambda: services.change_member_role(actor_membership=self.owner_b_m, target_membership=self.owner_a_m, new_role=Role.STAFF),
        )
        self.assertEqual(sum(isinstance(r, Exception) for r in results), 1, results)
        self.assertEqual(Membership.objects.active().filter(organization=self.agency, role=Role.OWNER).count(), 1)

    def test_simultaneous_acceptance_of_one_invitation_succeeds_once(self):
        _, token = services.create_invitation(actor_membership=self.owner_a_m, email="race@example.test", role=Role.STAFF)

        def accept(username):
            response = APIClient().post("/api/invitations/accept/", {
                "token": token, "username": username, "password": "Synthetic-Pass-9931"}, format="json")
            return response.status_code

        results = run_concurrently(lambda: accept("racer_one"), lambda: accept("racer_two"))
        self.assertEqual(sorted(results), [201, 400], results)
        self.assertEqual(Membership.objects.filter(organization=self.agency, role=Role.STAFF).count(), 1)
        self.assertEqual(Invitation.objects.get(email="race@example.test").status, "accepted")

    def test_concurrent_invitations_to_one_email_leave_exactly_one_open(self):
        results = run_concurrently(
            lambda: services.create_invitation(actor_membership=self.owner_a_m, email="dup@example.test", role=Role.STAFF),
            lambda: services.create_invitation(actor_membership=self.owner_b_m, email="dup@example.test", role=Role.VIEWER),
        )
        self.assertFalse([r for r in results if isinstance(r, Exception)], results)
        self.assertEqual(Invitation.objects.filter(email="dup@example.test").pending().count(), 1)
        self.assertEqual(Invitation.objects.filter(email="dup@example.test").count(), 2)
