"""Reusable building blocks that scope API requests to one organization.

Every organization-owned endpoint follows the same rules:

1. The organization comes from the URL (`/api/orgs/<org_id>/...`), never the request body.
2. The user must hold an ACTIVE membership in it, checked against the database on every
   request (so revocation is immediate even while a JWT is still valid).
3. Non-members get 404, not 403, so they cannot discover which organizations exist.
4. Members whose role is too low get 403.
5. Querysets are filtered by the organization, and created objects get it server-side.
6. Related objects named in a request body must belong to the same organization
   (OrganizationScopedRelatedField).
"""
from django.http import Http404
from rest_framework import serializers
from rest_framework.exceptions import NotFound
from rest_framework.permissions import SAFE_METHODS, BasePermission

from config.authentication import api_authentication_classes

from .models import Membership, Role


def get_active_membership(user, organization_id):
    """The user's active membership in the organization, or None."""
    if not getattr(user, "is_authenticated", False):
        return None
    try:
        organization_id = int(organization_id)
    except (TypeError, ValueError):
        return None
    return (
        Membership.objects.active()
        .select_related("organization")
        .filter(user=user, organization_id=organization_id)
        .first()
    )


class OrganizationRolePermission(BasePermission):
    """Requires an active membership with at least the view's required role.

    Raises 404 for non-members (via view.get_membership) and returns False (403) when
    the member's role is below the role the view requires for this HTTP method.
    """

    message = "Your role in this organization does not allow this action."

    def has_permission(self, request, view):
        if not (request.user and request.user.is_authenticated):
            return False
        membership = view.get_membership()
        return membership.has_role(view.get_required_role(request))


class OrganizationScopedMixin:
    """Mix into any DRF APIView or generic view whose URL contains <int:org_id>.

    Subclasses set:
      read_role / write_role     minimum roles for safe / unsafe methods
      allowed_organization_kinds None (any) or a set like {OrganizationKind.AGENCY}
      organization_field         lookup from the model to its Organization (default
                                 "organization"); used to filter get_queryset()
    """

    authentication_classes = api_authentication_classes()
    permission_classes = [OrganizationRolePermission]
    organization_url_kwarg = "org_id"
    organization_field = "organization"
    read_role = Role.VIEWER
    write_role = Role.ADMIN  # secure default; views lower it deliberately
    allowed_organization_kinds = None

    def get_required_role(self, request):
        return self.read_role if request.method in SAFE_METHODS else self.write_role

    def get_membership(self):
        if not hasattr(self, "_membership"):
            membership = get_active_membership(
                self.request.user, self.kwargs.get(self.organization_url_kwarg)
            )
            if membership is None:
                raise NotFound()
            kinds = self.allowed_organization_kinds
            if kinds is not None and membership.organization.kind not in kinds:
                raise NotFound()
            self._membership = membership
        return self._membership

    @property
    def membership(self):
        return self.get_membership()

    @property
    def organization(self):
        return self.get_membership().organization

    def get_queryset(self):
        queryset = super().get_queryset()
        return queryset.filter(**{self.organization_field: self.organization})

    def get_serializer_context(self):
        context = super().get_serializer_context()
        # Only attach once permissions have passed (the browsable API may build
        # serializers for error pages before the membership is known).
        if hasattr(self, "_membership"):
            context["organization"] = self._membership.organization
            context["membership"] = self._membership
        return context

    def perform_create(self, serializer):
        serializer.save(**{self.organization_field: self.organization})

    def get_object(self):
        try:
            return super().get_object()
        except Http404:
            raise NotFound()


class OrganizationScopedRelatedField(serializers.PrimaryKeyRelatedField):
    """A primary-key field that only accepts objects from the request's organization.

    Use for every foreign key a client can set, e.g.
        contact = OrganizationScopedRelatedField(queryset=Contact.objects.all())

    The serializer context must contain "organization" (OrganizationScopedMixin adds it,
    or pass it explicitly). An ID from another organization is rejected with the same
    "does not exist" error as a missing ID, so it reveals nothing.

    `organization_field` is the lookup from the related model to its Organization.
    """

    def __init__(self, *, organization_field="organization", **kwargs):
        self.organization_field = organization_field
        super().__init__(**kwargs)

    def get_scope_organization(self):
        organization = self.context.get("organization")
        if organization is None:
            raise RuntimeError(
                f"{type(self).__name__} needs 'organization' in the serializer context."
            )
        return organization

    def get_queryset(self):
        queryset = super().get_queryset()
        return queryset.filter(**{self.organization_field: self.get_scope_organization()})
