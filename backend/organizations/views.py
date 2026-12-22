from django.core.exceptions import ValidationError as DjangoValidationError
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_protect
from rest_framework import generics, status
from rest_framework.exceptions import NotFound
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from config.authentication import OptionalCookieJWTAuthentication, api_authentication_classes
from core.audit import record_audit_event
from core.pagination import OptionalPageNumberPagination

from . import services
from .models import ClientProfile, Invitation, Membership, Organization, OrganizationKind, Role
from .serializers import (
    ClientProfileSerializer,
    ClientSummarySerializer,
    InvitationAcceptSerializer,
    InvitationCreateSerializer,
    InvitationSerializer,
    MeSerializer,
    MembershipSerializer,
    MyMembershipSerializer,
    OrganizationSerializer,
    RoleChangeSerializer,
)
from .tenancy import OrganizationScopedMixin


def forbidden(exc):
    return Response({"detail": str(exc)}, status=status.HTTP_403_FORBIDDEN)


def invitation_error(exc):
    return Response({"detail": exc.message, "code": exc.code}, status=status.HTTP_400_BAD_REQUEST)


class MeView(APIView):
    """GET /api/me/ — the signed-in user and their ACTIVE memberships."""

    authentication_classes = api_authentication_classes()

    def get(self, request):
        return Response(MeSerializer(request.user).data, headers={"Cache-Control": "no-store"})


class OrganizationDetail(OrganizationScopedMixin, generics.RetrieveUpdateAPIView):
    """GET/PATCH /api/orgs/<org_id>/ — any member reads; owners/admins update."""

    serializer_class = OrganizationSerializer
    http_method_names = ["get", "patch", "head", "options"]
    read_role = Role.VIEWER
    write_role = Role.ADMIN

    def get_object(self):
        return self.organization

    def perform_update(self, serializer):
        changed = sorted(
            field for field, value in serializer.validated_data.items()
            if getattr(serializer.instance, field) != value
        )
        organization = serializer.save()
        if changed:
            record_audit_event(
                action="organization.updated", actor=self.request.user, organization=organization,
                target=organization, metadata={"fields": changed}, request=self.request,
            )


class MemberList(OrganizationScopedMixin, generics.ListAPIView):
    """GET /api/orgs/<org_id>/members/ — active members, visible to any member."""

    queryset = Membership.objects.active().select_related("user").order_by("pk")
    serializer_class = MembershipSerializer
    pagination_class = OptionalPageNumberPagination
    read_role = Role.VIEWER


class MemberDetail(OrganizationScopedMixin, generics.RetrieveAPIView):
    """GET/PATCH /api/orgs/<org_id>/members/<membership_id>/ — PATCH {"role": ...}."""

    queryset = Membership.objects.active().select_related("user")
    serializer_class = MembershipSerializer
    lookup_url_kwarg = "membership_id"
    read_role = Role.VIEWER
    write_role = Role.ADMIN

    def patch(self, request, *args, **kwargs):
        target = self.get_object()
        body = RoleChangeSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        try:
            updated = services.change_member_role(
                actor_membership=self.membership, target_membership=target,
                new_role=body.validated_data["role"], request=request,
            )
        except services.PermissionDenied as exc:
            return forbidden(exc)
        return Response(MembershipSerializer(updated).data)


class MemberRevoke(OrganizationScopedMixin, generics.GenericAPIView):
    """POST /api/orgs/<org_id>/members/<membership_id>/revoke/ — access ends immediately."""

    queryset = Membership.objects.active()
    lookup_url_kwarg = "membership_id"
    write_role = Role.ADMIN

    def post(self, request, *args, **kwargs):
        target = self.get_object()
        try:
            services.revoke_membership(
                actor_membership=self.membership, target_membership=target, request=request
            )
        except services.PermissionDenied as exc:
            return forbidden(exc)
        return Response(status=status.HTTP_204_NO_CONTENT)


class InvitationListCreate(OrganizationScopedMixin, generics.ListAPIView):
    """GET/POST /api/orgs/<org_id>/invitations/ — owners/admins only.

    POST returns the raw token once. Share the link yourself; ScoutAI sends no email.
    """

    queryset = Invitation.objects.select_related("organization")
    serializer_class = InvitationSerializer
    pagination_class = OptionalPageNumberPagination
    read_role = Role.ADMIN
    write_role = Role.ADMIN

    def post(self, request, *args, **kwargs):
        body = InvitationCreateSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        try:
            invitation, raw_token = services.create_invitation(
                actor_membership=self.membership, email=body.validated_data["email"],
                role=body.validated_data["role"], request=request,
            )
        except services.PermissionDenied as exc:
            return forbidden(exc)
        data = InvitationSerializer(invitation).data
        data["token"] = raw_token
        data["accept_path"] = f"/accept-invitation#token={raw_token}"
        return Response(data, status=status.HTTP_201_CREATED, headers={"Cache-Control": "no-store"})


class InvitationRevoke(OrganizationScopedMixin, generics.GenericAPIView):
    """POST /api/orgs/<org_id>/invitations/<invitation_id>/revoke/"""

    queryset = Invitation.objects.all()
    lookup_url_kwarg = "invitation_id"
    write_role = Role.ADMIN

    def post(self, request, *args, **kwargs):
        invitation = self.get_object()
        try:
            services.revoke_invitation(
                actor_membership=self.membership, invitation=invitation, request=request
            )
        except services.PermissionDenied as exc:
            return forbidden(exc)
        except services.InvitationError as exc:
            return invitation_error(exc)
        return Response(status=status.HTTP_204_NO_CONTENT)


@method_decorator(csrf_protect, name="dispatch")
class InvitationAccept(APIView):
    """POST /api/invitations/accept/ — {token} when signed in, or
    {token, username, password} to create an account. CSRF-protected and throttled.
    A stale or invalid access cookie is treated as anonymous rather than rejected."""

    authentication_classes = [OptionalCookieJWTAuthentication]
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "invitation_accept"

    def post(self, request):
        body = InvitationAcceptSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        data = body.validated_data
        try:
            membership = services.accept_invitation(
                raw_token=data["token"],
                user=request.user if request.user.is_authenticated else None,
                new_account={"username": data.get("username"), "password": data.get("password")},
                request=request,
            )
        except services.InvitationError as exc:
            return invitation_error(exc)
        except DjangoValidationError as exc:
            return Response({"password": exc.messages}, status=status.HTTP_400_BAD_REQUEST)
        return Response(
            MyMembershipSerializer(membership).data,
            status=status.HTTP_201_CREATED,
            headers={"Cache-Control": "no-store"},
        )


class AgencyClientList(OrganizationScopedMixin, generics.ListAPIView):
    """GET /api/orgs/<agency_id>/clients/ — clients managed by this agency.
    Agency staff and above; no fees or internal notes in this view."""

    queryset = Organization.objects.filter(kind=OrganizationKind.CLIENT)
    serializer_class = ClientSummarySerializer
    pagination_class = OptionalPageNumberPagination
    organization_field = "managed_by"
    allowed_organization_kinds = {OrganizationKind.AGENCY}
    read_role = Role.STAFF


class AgencyClientProfileDetail(OrganizationScopedMixin, generics.RetrieveUpdateAPIView):
    """GET/PATCH /api/orgs/<agency_id>/clients/<client_id>/profile/

    Agency owners/admins only. Client users — even client owners — cannot reach this,
    because it is addressed through the agency and requires an agency membership.
    """

    serializer_class = ClientProfileSerializer
    http_method_names = ["get", "patch", "head", "options"]
    allowed_organization_kinds = {OrganizationKind.AGENCY}
    read_role = Role.ADMIN
    write_role = Role.ADMIN

    def get_object(self):
        profile = (
            ClientProfile.objects.select_related("organization")
            .filter(organization_id=self.kwargs["client_id"], organization__managed_by=self.organization)
            .first()
        )
        if profile is None:
            raise NotFound()
        return profile

    def perform_update(self, serializer):
        changed = sorted(
            field for field, value in serializer.validated_data.items()
            if getattr(serializer.instance, field) != value
        )
        profile = serializer.save()
        if changed:
            # Field names only: values (fees, notes) stay out of the audit trail.
            record_audit_event(
                action="client_profile.updated", actor=self.request.user,
                organization=profile.organization, target=profile,
                metadata={"fields": changed, "agency_id": self.organization.pk}, request=self.request,
            )
