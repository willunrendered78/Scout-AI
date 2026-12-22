from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Sum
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
from .models import (
    AccessType,
    ClientProfile,
    Invitation,
    Membership,
    Organization,
    OrganizationKind,
    OrganizationStatus,
    Role,
    ServiceAgreement,
)
from .serializers import (
    AgreementCreateSerializer,
    AgreementEndSerializer,
    ClientAdminSummarySerializer,
    ClientCreateSerializer,
    ClientDetailSerializer,
    ClientProfileSerializer,
    ClientSummarySerializer,
    ClientUpdateSerializer,
    InvitationAcceptSerializer,
    InvitationCreateSerializer,
    InvitationSerializer,
    ManagedAccessGrantSerializer,
    MeSerializer,
    MembershipSerializer,
    MyMembershipSerializer,
    OrganizationSerializer,
    RoleChangeSerializer,
    ServiceAgreementSerializer,
    TerminationSerializer,
)
from .tenancy import OrganizationScopedMixin


def forbidden(exc):
    return Response({"detail": str(exc)}, status=status.HTTP_403_FORBIDDEN)


def invitation_error(exc):
    return Response({"detail": exc.message, "code": exc.code}, status=status.HTTP_400_BAD_REQUEST)


def conflict(exc):
    return Response({"detail": str(exc)}, status=status.HTTP_409_CONFLICT)


def invitation_created_response(invitation, raw_token):
    data = InvitationSerializer(invitation).data
    data["token"] = raw_token
    data["accept_path"] = f"/accept-invitation#token={raw_token}"
    return Response(data, status=status.HTTP_201_CREATED, headers={"Cache-Control": "no-store"})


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
    """GET /api/orgs/<org_id>/members/ — active members, visible to any member.
    Usernames and emails are included only for owners/admins."""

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
        return Response(MembershipSerializer(updated, context=self.get_serializer_context()).data)


class MemberRevoke(OrganizationScopedMixin, generics.GenericAPIView):
    """POST /api/orgs/<org_id>/members/<membership_id>/revoke/ — access ends immediately.
    Managed-service access cannot be revoked here (403)."""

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
        return invitation_created_response(invitation, raw_token)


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


# ---------------------------------------------------------------- agency clients

class AgencyScopedMixin(OrganizationScopedMixin):
    """Agency-only endpoints. Managed-service memberships never exist in agencies, and
    client organizations in the URL are 404."""

    allowed_organization_kinds = {OrganizationKind.AGENCY}

    def get_client(self):
        client = (
            Organization.objects.select_related("client_profile__account_manager__user")
            .filter(pk=self.kwargs["client_id"], kind=OrganizationKind.CLIENT,
                    managed_by=self.organization)
            .first()
        )
        if client is None:
            raise NotFound()
        return client


def fees_by_client(agency):
    rows = (
        services.counting_agreements(agency)
        .values("organization_id")
        .annotate(total=Sum("monthly_fee_cents"))
    )
    return {row["organization_id"]: row["total"] for row in rows}


class AgencyClientList(AgencyScopedMixin, generics.ListAPIView):
    """GET /api/orgs/<agency_id>/clients/ — clients managed by this agency (staff+).
    Staff see no fees or contact details; owners/admins also see the current fee.
    POST — create a client directly (owners/admins). Sends nothing."""

    queryset = (
        Organization.objects.filter(kind=OrganizationKind.CLIENT)
        .select_related("client_profile__account_manager__user", "source_prospect")
        .order_by("name", "pk")
    )
    pagination_class = OptionalPageNumberPagination
    organization_field = "managed_by"
    read_role = Role.STAFF
    write_role = Role.ADMIN

    def get_queryset(self):
        queryset = super().get_queryset()
        wanted = self.request.query_params.get("status")
        if wanted in OrganizationStatus.values:
            queryset = queryset.filter(status=wanted)
        return queryset

    def get_serializer_class(self):
        return ClientAdminSummarySerializer if self.membership.has_role(Role.ADMIN) else ClientSummarySerializer

    def get_serializer_context(self):
        context = super().get_serializer_context()
        if hasattr(self, "_membership") and self._membership.has_role(Role.ADMIN):
            context["fees"] = fees_by_client(self._membership.organization)
        return context

    def post(self, request, *args, **kwargs):
        body = ClientCreateSerializer(data=request.data, context=self.get_serializer_context())
        body.is_valid(raise_exception=True)
        data = dict(body.validated_data)
        fee = data.pop("monthly_fee_cents")
        try:
            with transaction.atomic():  # client and its agreement are created together or not at all
                client = services.create_client_organization(
                    agency=self.organization, created_by=request.user, request=request, **data
                )
                if fee is not None:
                    services.create_service_agreement(
                        agency_membership=self.membership, client=client, monthly_fee_cents=fee,
                        start_date=data["contract_start_date"] or client.created_at.date(), request=request,
                    )
        except services.PermissionDenied as exc:
            return forbidden(exc)
        except DjangoValidationError as exc:
            return Response({"detail": exc.messages}, status=status.HTTP_400_BAD_REQUEST)
        client = self.get_queryset().get(pk=client.pk)
        return Response(
            ClientDetailSerializer(client, context=self.get_serializer_context()).data,
            status=status.HTTP_201_CREATED,
        )


class AgencyClientDetail(AgencyScopedMixin, APIView):
    """GET/PATCH /api/orgs/<agency_id>/clients/<client_id>/

    GET: staff get the summary; owners/admins get the full record (profile, agreements).
    PATCH (owners/admins): name, industry, status, contact details, website, account
    manager, onboarding status/checklist, contract start date, internal notes.
    """

    read_role = Role.STAFF
    write_role = Role.ADMIN

    def _render(self, client):
        context = {"request": self.request, "membership": self.membership, "organization": self.organization}
        if self.membership.has_role(Role.ADMIN):
            context["fees"] = fees_by_client(self.organization)
            return ClientDetailSerializer(client, context=context).data
        return ClientSummarySerializer(client, context=context).data

    def get(self, request, *args, **kwargs):
        return Response(self._render(self.get_client()))

    def patch(self, request, *args, **kwargs):
        client = self.get_client()
        body = ClientUpdateSerializer(
            data=request.data, partial=True,
            context={"organization": self.organization, "membership": self.membership},
        )
        body.is_valid(raise_exception=True)
        org_changes, profile_changes = body.split()
        try:
            services.update_client(
                agency_membership=self.membership, client=client,
                organization_changes=org_changes, profile_changes=profile_changes, request=request,
            )
        except services.PermissionDenied as exc:
            return forbidden(exc)
        except services.ClientManagementError as exc:
            return conflict(exc)
        except DjangoValidationError as exc:
            return Response({"detail": exc.messages}, status=status.HTTP_400_BAD_REQUEST)
        return Response(self._render(self.get_client()))


class AgencyClientProfileDetail(AgencyScopedMixin, generics.RetrieveUpdateAPIView):
    """GET/PATCH /api/orgs/<agency_id>/clients/<client_id>/profile/ (owners/admins).

    Client users — even client owners — cannot reach this: it is addressed through the
    agency and requires an agency membership.
    """

    serializer_class = ClientProfileSerializer
    http_method_names = ["get", "patch", "head", "options"]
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
            # Field names only: values (notes, contacts) stay out of the audit trail.
            record_audit_event(
                action="client_profile.updated", actor=self.request.user,
                organization=profile.organization, target=profile,
                metadata={"fields": changed, "agency_id": self.organization.pk}, request=self.request,
            )


class AgencyClientAgreements(AgencyScopedMixin, APIView):
    """GET/POST /api/orgs/<agency_id>/clients/<client_id>/agreements/ (owners/admins)."""

    read_role = Role.ADMIN
    write_role = Role.ADMIN

    def get(self, request, *args, **kwargs):
        client = self.get_client()
        return Response(ServiceAgreementSerializer(client.service_agreements.all(), many=True).data)

    def post(self, request, *args, **kwargs):
        client = self.get_client()
        body = AgreementCreateSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        try:
            agreement = services.create_service_agreement(
                agency_membership=self.membership, client=client, request=request, **body.validated_data
            )
        except services.ClientManagementError as exc:
            return conflict(exc)
        return Response(ServiceAgreementSerializer(agreement).data, status=status.HTTP_201_CREATED)


class AgencyClientAgreementEnd(AgencyScopedMixin, APIView):
    """POST /api/orgs/<agency_id>/clients/<client_id>/agreements/<agreement_id>/end/"""

    write_role = Role.ADMIN

    def post(self, request, *args, **kwargs):
        client = self.get_client()
        agreement = ServiceAgreement.objects.filter(
            pk=self.kwargs["agreement_id"], organization=client, agency=self.organization
        ).first()
        if agreement is None:
            raise NotFound()
        body = AgreementEndSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        try:
            agreement = services.end_service_agreement(
                agency_membership=self.membership, agreement=agreement,
                end_date=body.validated_data["end_date"], request=request,
            )
        except services.ClientManagementError as exc:
            return conflict(exc)
        return Response(ServiceAgreementSerializer(agreement).data)


class AgencyClientAccess(AgencyScopedMixin, APIView):
    """GET/POST /api/orgs/<agency_id>/clients/<client_id>/access/ (owners/admins).

    GET lists managed-service memberships (including revoked ones, for the record).
    POST {"agency_member": <agency membership id>, "role": admin|staff|viewer} grants one
    agency employee explicit access to this client.
    """

    read_role = Role.ADMIN
    write_role = Role.ADMIN

    def _rows(self, client):
        rows = (
            Membership.objects.filter(organization=client, access_type=AccessType.MANAGED_SERVICE)
            .select_related("user").order_by("-is_active", "pk")
        )
        context = {"membership": self.membership}
        return [
            {**MembershipSerializer(m, context=context).data, "is_active": m.is_active,
             "revoked_at": m.revoked_at}
            for m in rows
        ]

    def get(self, request, *args, **kwargs):
        return Response(self._rows(self.get_client()))

    def post(self, request, *args, **kwargs):
        client = self.get_client()
        body = ManagedAccessGrantSerializer(data=request.data, context={"organization": self.organization})
        body.is_valid(raise_exception=True)
        try:
            membership = services.grant_managed_access(
                agency_membership=self.membership, client=client,
                agency_member=body.validated_data["agency_member"], role=body.validated_data["role"],
                request=request,
            )
        except services.PermissionDenied as exc:
            return forbidden(exc)
        except services.ClientManagementError as exc:
            return conflict(exc)
        return Response(MembershipSerializer(membership, context={"membership": self.membership}).data,
                        status=status.HTTP_201_CREATED)


class AgencyClientAccessRevoke(AgencyScopedMixin, APIView):
    """POST /api/orgs/<agency_id>/clients/<client_id>/access/<membership_id>/revoke/"""

    write_role = Role.ADMIN

    def post(self, request, *args, **kwargs):
        client = self.get_client()
        target = Membership.objects.filter(pk=self.kwargs["membership_id"], organization=client).first()
        if target is None:
            raise NotFound()
        try:
            services.revoke_managed_access(
                agency_membership=self.membership, client=client, client_membership=target, request=request
            )
        except services.PermissionDenied as exc:
            return forbidden(exc)
        except services.ClientManagementError as exc:
            return conflict(exc)
        return Response(status=status.HTTP_204_NO_CONTENT)


class AgencyClientInvitations(AgencyScopedMixin, APIView):
    """POST /api/orgs/<agency_id>/clients/<client_id>/invitations/ (owners/admins).

    Invite one of the client's own people (e.g. the client owner) on the client's behalf.
    Returns the link once; nothing is sent.
    """

    write_role = Role.ADMIN

    def post(self, request, *args, **kwargs):
        client = self.get_client()
        body = InvitationCreateSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        try:
            invitation, raw_token = services.create_client_invitation(
                agency_membership=self.membership, client=client, request=request, **body.validated_data
            )
        except services.PermissionDenied as exc:
            return forbidden(exc)
        except services.ClientManagementError as exc:
            return conflict(exc)
        return invitation_created_response(invitation, raw_token)


def _check_confirmation(client, body):
    if body.validated_data["confirm_name"].strip() != client.name:
        return Response(
            {"confirm_name": ["Type the client's exact name to confirm."]},
            status=status.HTTP_400_BAD_REQUEST,
        )
    return None


class AgencyClientTerminate(AgencyScopedMixin, APIView):
    """POST /api/orgs/<agency_id>/clients/<client_id>/terminate/ — agency OWNERS only.
    Body: {"confirm_name": "<exact client name>", "reason": "..."}"""

    write_role = Role.OWNER

    def post(self, request, *args, **kwargs):
        client = self.get_client()
        body = TerminationSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        if (error := _check_confirmation(client, body)) is not None:
            return error
        try:
            services.terminate_managed_service(
                actor_user=request.user, client=client, reason=body.validated_data["reason"],
                initiated_by="agency", request=request,
            )
        except services.ClientManagementError as exc:
            return conflict(exc)
        return Response(status=status.HTTP_204_NO_CONTENT)


class AgencyRevenue(AgencyScopedMixin, APIView):
    """GET /api/orgs/<agency_id>/revenue/ — projected MRR (owners/admins). Not payments."""

    read_role = Role.ADMIN

    def get(self, request, *args, **kwargs):
        return Response(services.calculate_mrr(self.organization))


# ------------------------------------------------------------ client side

class ClientManagedService(OrganizationScopedMixin, APIView):
    """GET /api/orgs/<client_id>/managed-service/ — any member of a client organization
    can see which agency manages it and who has managed-service access (transparency:
    there is no hidden access)."""

    allowed_organization_kinds = {OrganizationKind.CLIENT}
    read_role = Role.VIEWER

    def get(self, request, *args, **kwargs):
        client = self.organization
        people = (
            Membership.objects.active().filter(organization=client, access_type=AccessType.MANAGED_SERVICE)
            .select_related("user").order_by("pk")
        )
        return Response({
            "agency": {"id": client.managed_by_id, "name": client.managed_by.name} if client.managed_by_id else None,
            "active": client.managed_service_active,
            "ended_at": client.managed_service_ended_at,
            "members": MembershipSerializer(people, many=True, context={"membership": self.membership}).data,
        })


class ClientManagedServiceTerminate(OrganizationScopedMixin, APIView):
    """POST /api/orgs/<client_id>/managed-service/terminate/ — the client's DIRECT owners
    end the agency relationship. Body: {"confirm_name": "<exact org name>", "reason": "..."}"""

    allowed_organization_kinds = {OrganizationKind.CLIENT}
    write_role = Role.OWNER

    def post(self, request, *args, **kwargs):
        if self.membership.is_managed_service:  # defensive: managed access is never owner
            return forbidden(services.PermissionDenied("Only the client's own owners can do this."))
        client = self.organization
        body = TerminationSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        if (error := _check_confirmation(client, body)) is not None:
            return error
        try:
            services.terminate_managed_service(
                actor_user=request.user, client=client, reason=body.validated_data["reason"],
                initiated_by="client", request=request,
            )
        except services.ClientManagementError as exc:
            return conflict(exc)
        return Response(status=status.HTTP_204_NO_CONTENT)
