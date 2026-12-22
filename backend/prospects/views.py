import os
from django.shortcuts import get_object_or_404
from django.conf import settings

from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework.generics import DestroyAPIView, ListCreateAPIView
from rest_framework.permissions import IsAuthenticated

from .models import ActivityKind, Prospect, OutreachDraft, WebSiteFinding
from .serializers import ProspectSerializer, DraftRequestSerializer

from .services import (
    advance_stage_after,
    generate_claude_outreach_draft,
    generate_outreach_draft,
    record_activity,
    run_mobile_audit,
)
from organizations.models import AccessType, Membership, OrganizationKind
from organizations.services import ProspectAgencyError

from urllib.error import URLError
from config.authentication import api_authentication_classes
from core.pagination import OptionalPageNumberPagination

PROSPECT_AUTHENTICATION_CLASSES = api_authentication_classes()


def legacy_prospects(user):
    """The original endpoints' scope: prospects the user owns (unchanged), limited to
    agencies where the user is still an active direct member (B2). Revoking someone's
    agency membership therefore also removes their prospects from these endpoints."""
    agency_ids = (
        Membership.objects.active()
        .filter(user=user, access_type=AccessType.DIRECT, organization__kind=OrganizationKind.AGENCY)
        .values("organization_id")
    )
    return Prospect.objects.filter(owner=user, organization_id__in=agency_ids)


# Create your views here.
class ProspectList(ListCreateAPIView):

        serializer_class = ProspectSerializer
        authentication_classes = PROSPECT_AUTHENTICATION_CLASSES
        permission_classes = [IsAuthenticated]
        # Plain list by default (what the React adapter expects); paginated only
        # when the client sends ?page= or ?page_size=.
        pagination_class = OptionalPageNumberPagination


        def get_queryset(self):
            return legacy_prospects(self.request.user).order_by("pk")

        def perform_create(self, serializer):
            # The agency is resolved by Prospect.save() with the migration's rule; if the
            # user belongs to several agencies we refuse instead of guessing.
            try:
                prospect = serializer.save(owner=self.request.user)
            except ProspectAgencyError as exc:
                raise ValidationError({"detail": str(exc)})
            record_activity(prospect=prospect, kind=ActivityKind.CREATED, actor=self.request.user)

class ProspectDetail(DestroyAPIView):
    """DELETE /api/prospects/<id>/. Owner only; another user's prospect is a 404.

    Deleting cascades (models.CASCADE) to the prospect's WebSiteFindings and, through them,
    their OutreachDrafts.
    """
    authentication_classes = PROSPECT_AUTHENTICATION_CLASSES
    permission_classes = [IsAuthenticated]
    lookup_url_kwarg = "prospect_id"

    def get_queryset(self):
        return legacy_prospects(self.request.user)

    def destroy(self, request, *args, **kwargs):
        if self.get_object().converted_client_id is not None:
            # Preserve the original prospect (and its research) for converted clients.
            return Response(
                {"detail": "This prospect became a client and is kept for the record."},
                status=status.HTTP_409_CONFLICT,
            )
        return super().destroy(request, *args, **kwargs)


class ProspectDraftCreate(APIView):
    authentication_classes = PROSPECT_AUTHENTICATION_CLASSES
    permission_classes = [IsAuthenticated]

    def post(self, request, prospect_id):
        serializer = DraftRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        prospect = get_object_or_404(legacy_prospects(request.user), pk=prospect_id)
        finding = get_object_or_404(
            WebSiteFinding,
            pk=serializer.validated_data["finding_id"],
            prospect=prospect,
        )

        provider = "template"
        fallback = False
        if os.getenv("SURI_DRAFT_PROVIDER") == "claude":
            try:
                content = generate_claude_outreach_draft(
                    prospect.business_name, finding.observation
                )
            except (OSError, ValueError, KeyError, TypeError):
                content = generate_outreach_draft(finding.observation)
                fallback = True
            else:
                provider = "claude"
        else:
            content = generate_outreach_draft(finding.observation)
            
        draft = OutreachDraft.objects.create(
            finding=finding, subject=content["subject"], body=content["body"]
        )
        record_activity(prospect=prospect, kind=ActivityKind.DRAFT, actor=request.user,
                        metadata={"draft_id": draft.pk, "provider": provider, "fallback": fallback})
        advance_stage_after(prospect=prospect, event="draft", actor=request.user)
        return Response(
            {"id": draft.pk, "finding_id": draft.finding_id,
             "subject": draft.subject, "body": draft.body,
             "provider": provider, "fallback": fallback},
            status=status.HTTP_201_CREATED,
        )
class ProspectAuditCreate(APIView):
    authentication_classes = PROSPECT_AUTHENTICATION_CLASSES
    permission_classes = [IsAuthenticated]

    def post(self, request, prospect_id):
        prospect = get_object_or_404(legacy_prospects(request.user), pk=prospect_id)

        if not prospect.website_url:
            return Response(
                {"detail": "Add a website URL before running an audit."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            result = run_mobile_audit(prospect.website_url)
        except KeyError:
            return Response(
                {"detail": "Website audits aren’t configured yet."},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        except (URLError, TimeoutError, ValueError):
            return Response(
                {"detail": "PageSpeed couldn’t complete the audit. Try again later."},
                status=status.HTTP_502_BAD_GATEWAY,
            )
        observation = f"Mobile Lighthouse performance: {result['performance_score']}/100."
        if result.get("lcp"):
            observation += f" Largest Contentful Paint: {result['lcp']}."

        finding = WebSiteFinding.objects.create(
            prospect=prospect,
            source_url=prospect.website_url,
            observation=observation,
        )
        record_activity(prospect=prospect, kind=ActivityKind.AUDIT, actor=request.user,
                        metadata={"finding_id": finding.pk, "performance_score": result.get("performance_score")})
        advance_stage_after(prospect=prospect, event="audit", actor=request.user)
        return Response(
            {**result, "finding_id": finding.pk, "observation": finding.observation},
            status=status.HTTP_201_CREATED,
        )

    def get(self, request, prospect_id):
        prospect = get_object_or_404(legacy_prospects(request.user), pk=prospect_id)
        finding = WebSiteFinding.objects.filter(prospect=prospect).order_by(
            "-checked_at", "-pk"
        ).first()

        if finding is None:
            return Response(
                {"detail": "No saved finding yet."},
                status=status.HTTP_404_NOT_FOUND,
            )

        return Response({
            "finding_id": finding.pk,
            "observation": finding.observation,
            "source_url": finding.source_url,
            "checked_at": finding.checked_at,
        })