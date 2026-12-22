"""Tests for the B2 data migrations, run against real historical schemas.

Each test migrates the test database BACK to the pre-B2 state, inserts synthetic rows
using the historical models, migrates forward, and checks the result. TransactionTestCase
is required because migrations manage their own transactions.
"""
from io import StringIO

from django.core.management import call_command
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TransactionTestCase

BEFORE = [("prospects", "0007_outreachdraft"), ("organizations", "0001_initial")]
AFTER_ASSIGN = [("prospects", "0009_assign_prospect_organizations")]
LATEST_PROSPECTS = [("prospects", "0010_require_prospect_organization")]


class MigrationTestCase(TransactionTestCase):
    def migrate(self, targets):
        executor = MigrationExecutor(connection)
        executor.loader.build_graph()
        executor.migrate(targets)
        return executor.loader.project_state(targets).apps

    def tearDown(self):
        # Synthetic rows may include deliberately unresolved prospects, which 0010 would
        # (correctly) refuse. Remove them so the database returns to the latest schema.
        with connection.cursor() as cursor:
            cursor.execute("TRUNCATE prospects_prospect CASCADE")
        executor = MigrationExecutor(connection)
        executor.loader.build_graph()
        executor.migrate(executor.loader.graph.leaf_nodes())
        super().tearDown()


class ProspectOrganizationMigrationTests(MigrationTestCase):
    def setUp(self):
        old = self.migrate(BEFORE)
        User = old.get_model("auth", "User")
        Organization = old.get_model("organizations", "Organization")
        Membership = old.get_model("organizations", "Membership")
        Prospect = old.get_model("prospects", "Prospect")
        Finding = old.get_model("prospects", "WebSiteFinding")
        Draft = old.get_model("prospects", "OutreachDraft")

        def user(name):
            return User.objects.create(username=name, email=f"{name}@example.test")

        self.alice, self.bob, self.carol = user("alice"), user("bob"), user("carol")
        self.dave, self.erin = user("dave"), user("erin")
        carol_agency = Organization.objects.create(name="Carol Agency", slug="carol-agency", kind="agency")
        Membership.objects.create(user=self.carol, organization=carol_agency, role="staff")
        self.carol_agency_id = carol_agency.pk
        a1 = Organization.objects.create(name="Dave One", slug="dave-one", kind="agency")
        a2 = Organization.objects.create(name="Dave Two", slug="dave-two", kind="agency")
        Membership.objects.create(user=self.dave, organization=a1, role="owner")
        Membership.objects.create(user=self.dave, organization=a2, role="owner")
        self.dave_agency_id = a2.pk
        client = Organization.objects.create(name="Erin Client", slug="erin-client", kind="client", managed_by=carol_agency)
        Membership.objects.create(user=self.erin, organization=client, role="owner")

        def prospect(owner, name, **extra):
            return Prospect.objects.create(owner=owner, business_name=name, city="Raleigh",
                                           website_url="https://x.example.test", notes=f"notes {name}", **extra)

        self.p_alice1 = prospect(self.alice, "Alice HVAC", contacted=True)
        self.p_alice2 = prospect(self.alice, "Alice Plumbing")
        self.p_bob = prospect(self.bob, "Bob Legal")
        self.p_carol = prospect(self.carol, "Carol Air")
        self.p_dave = prospect(self.dave, "Dave Pipes")
        self.p_erin = prospect(self.erin, "Erin Law")
        Finding.objects.create(prospect=self.p_alice2, source_url="https://x.example.test", observation="o")
        f = Finding.objects.create(prospect=self.p_bob, source_url="https://x.example.test", observation="o")
        Draft.objects.create(finding=f, subject="s", body="b")
        self.org_count_before = Organization.objects.count()

    def test_assignment_ownership_isolation_and_stage_backfill(self):
        new = self.migrate(AFTER_ASSIGN)
        Prospect = new.get_model("prospects", "Prospect")
        Organization = new.get_model("organizations", "Organization")
        Membership = new.get_model("organizations", "Membership")
        p = {x.business_name: x for x in Prospect.objects.all()}

        # Ownership and original data preserved.
        self.assertEqual(p["Alice HVAC"].owner_id, self.alice.pk)
        self.assertEqual((p["Alice HVAC"].city, p["Alice HVAC"].notes, p["Alice HVAC"].contacted),
                         ("Raleigh", "notes Alice HVAC", True))
        # Solo users: one personal agency each, shared by all their prospects.
        self.assertEqual(p["Alice HVAC"].organization_id, p["Alice Plumbing"].organization_id)
        alice_org = Organization.objects.get(pk=p["Alice HVAC"].organization_id)
        self.assertEqual(alice_org.kind, "agency")
        self.assertTrue(Membership.objects.filter(user_id=self.alice.pk, organization=alice_org, role="owner").exists())
        # Isolation: different owners never share a personal agency.
        self.assertNotEqual(p["Bob Legal"].organization_id, alice_org.pk)
        # Existing single agency membership is reused, no duplicate created.
        self.assertEqual(p["Carol Air"].organization_id, self.carol_agency_id)
        self.assertEqual(Organization.objects.count(), self.org_count_before + 2)  # alice + bob only
        # Ambiguous owners are left for a human.
        self.assertIsNone(p["Dave Pipes"].organization_id)
        self.assertIsNone(p["Erin Law"].organization_id)
        # Stages backfilled from existing evidence.
        self.assertEqual(p["Alice HVAC"].stage, "contacted")
        self.assertEqual(p["Alice Plumbing"].stage, "audited")
        self.assertEqual(p["Bob Legal"].stage, "outreach_drafted")
        self.assertEqual(p["Carol Air"].stage, "new")

    def test_not_null_step_refuses_to_guess_then_succeeds_after_resolution(self):
        self.migrate(AFTER_ASSIGN)
        with self.assertRaisesRegex(RuntimeError, "will not guess"):
            self.migrate(LATEST_PROSPECTS)

        call_command("assign_prospect_organization", owner="dave", organization=self.dave_agency_id, stdout=StringIO())
        # Erin is only a client member: the command refuses; a person must add her to an agency.
        from django.core.management import CommandError
        with self.assertRaises(CommandError):
            call_command("assign_prospect_organization", owner="erin", organization=self.carol_agency_id, stdout=StringIO())
        with connection.cursor() as cursor:
            cursor.execute(
                "INSERT INTO organizations_membership (user_id, organization_id, role, access_type, is_active, created_at, updated_at) "
                "VALUES (%s, %s, 'staff', 'direct', true, now(), now())", [self.erin.pk, self.carol_agency_id])
        call_command("assign_prospect_organization", owner="erin", organization=self.carol_agency_id, stdout=StringIO())

        new = self.migrate(LATEST_PROSPECTS)
        Prospect = new.get_model("prospects", "Prospect")
        self.assertFalse(Prospect.objects.filter(organization__isnull=True).exists())
        self.assertEqual(Prospect.objects.get(business_name="Dave Pipes").organization_id, self.dave_agency_id)

    def test_reverse_keeps_data_and_reapplying_creates_no_duplicates(self):
        self.migrate(AFTER_ASSIGN)
        mid = self.migrate([("prospects", "0008_organization_pipeline_fields")])
        Prospect = mid.get_model("prospects", "Prospect")
        Organization = mid.get_model("organizations", "Organization")
        self.assertFalse(Prospect.objects.filter(organization__isnull=False).exists())
        self.assertEqual(Prospect.objects.count(), 6)
        orgs_after_first_run = Organization.objects.count()
        again = self.migrate(AFTER_ASSIGN)
        self.assertEqual(again.get_model("organizations", "Organization").objects.count(), orgs_after_first_run)
        self.assertEqual(
            again.get_model("prospects", "Prospect").objects.get(business_name="Alice HVAC").stage, "contacted")


class OrganizationsDataMigrationTests(MigrationTestCase):
    def test_fees_status_checklist_and_creator_access_migrate(self):
        old = self.migrate(BEFORE)
        User = old.get_model("auth", "User")
        Organization = old.get_model("organizations", "Organization")
        Membership = old.get_model("organizations", "Membership")
        ClientProfile = old.get_model("organizations", "ClientProfile")
        creator = User.objects.create(username="creator")
        agency = Organization.objects.create(name="A", slug="a", kind="agency")
        Membership.objects.create(user=creator, organization=agency, role="owner")
        client = Organization.objects.create(name="C", slug="c", kind="client", managed_by=agency, status="active")
        churned = Organization.objects.create(name="D", slug="d", kind="client", managed_by=agency, status="churned")
        Membership.objects.create(user=creator, organization=client, role="owner", invited_by=creator)  # as B1 created it
        ClientProfile.objects.create(organization=client, monthly_fee_cents=45000, setup_fee_cents=10000,
                                     onboarding_checklist={"kickoff_call": True, "custom": False})
        ClientProfile.objects.create(organization=churned, monthly_fee_cents=0)

        new = self.migrate([("organizations", "0004_finalize_managed_service")])
        Agreement = new.get_model("organizations", "ServiceAgreement")
        agreement = Agreement.objects.get(organization_id=client.pk)
        self.assertEqual((agreement.monthly_fee_cents, agreement.setup_fee_cents, agreement.status), (45000, 10000, "active"))
        self.assertFalse(Agreement.objects.filter(organization_id=churned.pk).exists())  # no fee, no agreement
        self.assertEqual(new.get_model("organizations", "Organization").objects.get(pk=churned.pk).status, "cancelled")
        checklist = new.get_model("organizations", "ClientProfile").objects.get(organization_id=client.pk).onboarding_checklist
        self.assertIsInstance(checklist, list)
        self.assertTrue(next(i for i in checklist if i["key"] == "kickoff_call")["done"])
        self.assertIn("custom", [i["key"] for i in checklist])
        access = new.get_model("organizations", "Membership").objects.get(user_id=creator.pk, organization_id=client.pk)
        self.assertEqual((access.access_type, access.role), ("managed_service", "admin"))

        # Reverse restores the fee on the profile.
        back = self.migrate([("organizations", "0001_initial"), ("prospects", "0007_outreachdraft")])
        profile = back.get_model("organizations", "ClientProfile").objects.get(organization_id=client.pk)
        self.assertEqual(profile.monthly_fee_cents, 45000)


class OrganizationsDataMigrationEdgeCaseTests(MigrationTestCase):
    def test_real_client_owner_who_is_also_agency_member_keeps_ownership(self):
        old = self.migrate(BEFORE)
        User = old.get_model("auth", "User")
        Organization = old.get_model("organizations", "Organization")
        Membership = old.get_model("organizations", "Membership")
        creator, insider = User.objects.create(username="creator2"), User.objects.create(username="insider")
        agency = Organization.objects.create(name="A2", slug="a2", kind="agency")
        Membership.objects.create(user=creator, organization=agency, role="owner")
        Membership.objects.create(user=insider, organization=agency, role="staff")
        client = Organization.objects.create(name="C2", slug="c2", kind="client", managed_by=agency)
        Membership.objects.create(user=creator, organization=client, role="owner", invited_by=creator)
        Membership.objects.create(user=insider, organization=client, role="owner", invited_by=creator)

        new = self.migrate([("organizations", "0004_finalize_managed_service")])
        M = new.get_model("organizations", "Membership")
        self.assertEqual((M.objects.get(user_id=creator.pk, organization_id=client.pk).access_type,
                          M.objects.get(user_id=creator.pk, organization_id=client.pk).role), ("managed_service", "admin"))
        self.assertEqual((M.objects.get(user_id=insider.pk, organization_id=client.pk).access_type,
                          M.objects.get(user_id=insider.pk, organization_id=client.pk).role), ("direct", "owner"))

        back = self.migrate([("organizations", "0001_initial"), ("prospects", "0007_outreachdraft")])
        restored = back.get_model("organizations", "Membership").objects.get(user_id=creator.pk, organization_id=client.pk)
        self.assertEqual(restored.role, "owner")  # the B1 creator grant is restored exactly

    def test_fee_without_agency_stops_the_migration_instead_of_losing_data(self):
        old = self.migrate(BEFORE)
        Organization = old.get_model("organizations", "Organization")
        ClientProfile = old.get_model("organizations", "ClientProfile")
        orphan = Organization.objects.create(name="Orphan", slug="orphan", kind="client")
        ClientProfile.objects.create(organization=orphan, monthly_fee_cents=12300)
        with self.assertRaisesRegex(RuntimeError, "fee but no managing agency"):
            self.migrate([("organizations", "0004_finalize_managed_service")])
        with connection.cursor() as cursor:
            cursor.execute("DELETE FROM organizations_clientprofile")
