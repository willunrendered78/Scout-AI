"""Organization-scoped prospect API: /api/orgs/<agency_id>/prospects/... (B2).

Every view is agency-only (client organizations get 404) and shows only the prospects
`Prospect.objects.visible_to(membership)` allows — today, the member's own prospects.
"""
from django.db import transaction
from django.db.models import Count, Q, Sum
from rest_framework import generics, status
from rest_framework.exceptions import NotFound
from rest_framework.response import Response
from rest_framework.views import APIView

from core.pagination import OptionalPageNumberPagination
from organizations import services as org_services
from organizations.models import Industry, OrganizationKind, OrganizationStatus, Role
from organizations.tenancy import OrganizationScopedMixin

from .models import ActivityKind, Prospect, ProspectStage
from .serializers import (
    ActivitySerializer,
    ConvertSerializer,
    NoteSerializer,
    ProspectDetailSerializer,
    StageChangeSerializer,
)
from .services import ConversionError, change_stage, convert_prospect_to_client, record_activity


class AgencyProspectMixin(OrganizationScopedMixin):
    allowed_organization_kinds = {OrganizationKind.AGENCY}
    read_role = Role.VIEWER
    write_role = Role.STAFF

    def get_queryset(self):
        # visible_to() already filters by organization AND owner.
        return Prospect.objects.visible_to(self.membership).select_related("owner")

    def get_prospect(self):
        prospect = self.get_queryset().filter(pk=self.kwargs["prospect_id"]).first()
        if prospect is None:
            raise NotFound()
        return prospect


class ProspectListCreate(AgencyProspectMixin, generics.ListCreateAPIView):
    """GET (filters: stage, industry, search) / POST — staff+ create."""

    serializer_class = ProspectDetailSerializer
    pagination_class = OptionalPageNumberPagination

    def get_queryset(self):
        queryset = super().get_queryset().order_by("-updated_at", "-pk")
        params = self.request.query_params
        if params.get("stage") in ProspectStage.values:
            queryset = queryset.filter(stage=params["stage"])
        if params.get("industry") in Industry.values:
            queryset = queryset.filter(industry=params["industry"])
        if search := params.get("search", "").strip()[:100]:
            queryset = queryset.filter(
                Q(business_name__icontains=search) | Q(city__icontains=search) | Q(contact_name__icontains=search)
            )
        return queryset

    def perform_create(self, serializer):
        with transaction.atomic():
            prospect = serializer.save(organization=self.organization, owner=self.request.user)
            record_activity(prospect=prospect, kind=ActivityKind.CREATED, actor=self.request.user,
                            to_stage=prospect.stage)


class ProspectRetrieveUpdateDestroy(AgencyProspectMixin, generics.RetrieveUpdateDestroyAPIView):
    serializer_class = ProspectDetailSerializer
    lookup_url_kwarg = "prospect_id"
    http_method_names = ["get", "patch", "delete", "head", "options"]

    def perform_update(self, serializer):
        changed = sorted(
            field for field, value in serializer.validated_data.items()
            if getattr(serializer.instance, field) != value
        )
        with transaction.atomic():
            prospect = serializer.save()
            if changed:
                record_activity(prospect=prospect, kind=ActivityKind.UPDATED, actor=self.request.user,
                                metadata={"fields": changed})

    def destroy(self, request, *args, **kwargs):
        if self.get_object().converted_client_id is not None:
            return Response({"detail": "This prospect became a client and is kept for the record."},
                            status=status.HTTP_409_CONFLICT)
        return super().destroy(request, *args, **kwargs)


class ProspectStageChange(AgencyProspectMixin, APIView):
    """POST {"stage": "...", "note": "..."} — records a stage_changed activity."""

    def post(self, request, *args, **kwargs):
        prospect = self.get_prospect()
        body = StageChangeSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        try:
            prospect = change_stage(prospect=prospect, new_stage=body.validated_data["stage"],
                                    actor=request.user, note=body.validated_data["note"])
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_409_CONFLICT)
        prospect = self.get_queryset().get(pk=prospect.pk)
        return Response(ProspectDetailSerializer(prospect).data)


class ProspectActivityList(AgencyProspectMixin, APIView):
    """GET history (newest first) / POST {"note": "..."} to add a note."""

    def get(self, request, *args, **kwargs):
        prospect = self.get_prospect()
        activities = prospect.activities.select_related("actor")[:200]
        return Response(ActivitySerializer(activities, many=True).data)

    def post(self, request, *args, **kwargs):
        prospect = self.get_prospect()
        body = NoteSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        activity = record_activity(prospect=prospect, kind=ActivityKind.NOTE, actor=request.user,
                                   note=body.validated_data["note"])
        return Response(ActivitySerializer(activity).data, status=status.HTTP_201_CREATED)


class ProspectConvert(AgencyProspectMixin, APIView):
    """POST — convert to a client (agency owners/admins). Sends nothing."""

    write_role = Role.ADMIN

    def post(self, request, *args, **kwargs):
        prospect = self.get_prospect()
        body = ConvertSerializer(data=request.data, context={"organization": self.organization})
        body.is_valid(raise_exception=True)
        data = body.validated_data
        try:
            client = convert_prospect_to_client(
                agency_membership=self.membership, prospect=prospect,
                monthly_fee_cents=data["monthly_fee_cents"], industry=data.get("industry"),
                account_manager=data.get("account_manager"), client_name=data.get("client_name") or None,
                contract_start_date=data.get("contract_start_date"), request=request,
            )
        except ConversionError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_409_CONFLICT)
        except org_services.PermissionDenied as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_403_FORBIDDEN)
        prospect.refresh_from_db()
        return Response(
            {"client_id": client.pk, "prospect": ProspectDetailSerializer(prospect).data},
            status=status.HTTP_201_CREATED,
        )


class PipelineSummary(AgencyProspectMixin, APIView):
    """GET — count and estimated monthly value per stage (the member's own prospects)."""

    def get(self, request, *args, **kwargs):
        rows = {
            row["stage"]: row
            for row in self.get_queryset().values("stage").annotate(
                count=Count("pk"), value=Sum("estimated_monthly_value_cents"))
        }
        return Response({
            "scope": "own",
            "stages": [
                {"stage": stage, "label": label, "count": rows.get(stage, {}).get("count", 0),
                 "estimated_monthly_value_cents": rows.get(stage, {}).get("value") or 0}
                for stage, label in ProspectStage.choices
            ],
        })


PROPOSAL_OUTSTANDING_STAGES = (ProspectStage.PROPOSAL_SENT, ProspectStage.NEGOTIATING)


class AgencyOverview(AgencyProspectMixin, APIView):
    """GET /api/orgs/<agency_id>/overview/ — verified metrics computed from stored data.

    Prospect metrics cover the member's own prospects (prospects are private). Client
    counts are agency-wide (staff+ can already list clients). Revenue is projected MRR
    from active agreements and is included only for owners/admins; it is not collected
    revenue. Definitions are returned with the numbers so the UI can show them.
    """

    read_role = Role.STAFF

    def get(self, request, *args, **kwargs):
        prospects = self.get_queryset()
        totals = prospects.aggregate(
            total=Count("pk"),
            contacted=Count("pk", filter=Q(contacted=True)),
            discovery=Count("pk", filter=Q(stage=ProspectStage.DISCOVERY_CALL_SCHEDULED)),
            proposals=Count("pk", filter=Q(stage__in=PROPOSAL_OUTSTANDING_STAGES)),
            converted=Count("pk", filter=Q(converted_client__isnull=False)),
        )
        clients = (
            self.organization.managed_clients.filter(kind=OrganizationKind.CLIENT)
            .values("status").annotate(n=Count("pk"))
        )
        client_counts = {status_: 0 for status_ in OrganizationStatus.values}
        client_counts.update({row["status"]: row["n"] for row in clients})
        total = totals["total"]
        revenue = (
            org_services.calculate_mrr(self.organization) if self.membership.has_role(Role.ADMIN) else None
        )
        return Response({
            "prospects": {
                "scope": "own",
                "total": total,
                "contacted": totals["contacted"],
                "discovery_calls_scheduled": totals["discovery"],
                "proposals_outstanding": totals["proposals"],
                "converted": totals["converted"],
                "conversion_rate": round(totals["converted"] / total, 4) if total else None,
            },
            "clients": {
                "active": client_counts[OrganizationStatus.ACTIVE],
                "onboarding": client_counts[OrganizationStatus.ONBOARDING],
                "paused": client_counts[OrganizationStatus.PAUSED],
                "cancelled": client_counts[OrganizationStatus.CANCELLED],
            },
            "revenue": revenue,
            "definitions": {
                "contacted": "Your prospects that have reached the Contacted stage or later at any time.",
                "discovery_calls_scheduled": "Your prospects currently at Discovery Call Scheduled.",
                "proposals_outstanding": "Your prospects currently at Proposal Sent or Negotiating.",
                "conversion_rate": "Your prospects converted to clients ÷ all your prospects.",
                "projected_mrr": "Sum of monthly fees on active agreements for onboarding/active clients. Not collected revenue.",
            },
        })
