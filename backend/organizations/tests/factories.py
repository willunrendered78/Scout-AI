"""Synthetic test data. Names use the reserved .test domain; nothing here is real."""
from itertools import count

from django.contrib.auth import get_user_model

from organizations.models import Membership, Organization, OrganizationKind, Role
from organizations.services import create_client_organization

TEST_PASSWORD = "synthetic-Test-pass-42"
_seq = count(1)


def make_user(username=None, **extra):
    n = next(_seq)
    username = username or f"user{n}"
    extra.setdefault("email", f"{username}@example.test")
    return get_user_model().objects.create_user(username=username, password=TEST_PASSWORD, **extra)


def make_agency(name=None, owner=None):
    n = next(_seq)
    org = Organization.objects.create(
        name=name or f"Synthetic Agency {n}", slug=f"agency-{n}", kind=OrganizationKind.AGENCY
    )
    if owner is not None:
        Membership.objects.create(user=owner, organization=org, role=Role.OWNER)
    return org


def make_client(agency, created_by, name=None, industry="hvac"):
    """Uses the real service so tests exercise the same path as the product."""
    n = next(_seq)
    return create_client_organization(
        agency=agency, name=name or f"Synthetic Client {n}", industry=industry, created_by=created_by
    )


def add_member(user, organization, role):
    return Membership.objects.create(user=user, organization=organization, role=role)
