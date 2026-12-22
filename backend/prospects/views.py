import os
from django.shortcuts import get_object_or_404
from django.conf import settings

from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework.generics import DestroyAPIView, ListCreateAPIView
from rest_framework.permissions import IsAuthenticated

from .models import Prospect, OutreachDraft, WebSiteFinding
from .serializers import ProspectSerializer, DraftRequestSerializer

from .services import generate_outreach_draft, run_mobile_audit, generate_claude_outreach_draft

from urllib.error import URLError
from config.authentication import api_authentication_classes
from core.pagination import OptionalPageNumberPagination

PROSPECT_AUTHENTICATION_CLASSES = api_authentication_classes()


# Create your views here.
class ProspectList(ListCreateAPIView):

        serializer_class = ProspectSerializer
        authentication_classes = PROSPECT_AUTHENTICATION_CLASSES
        permission_classes = [IsAuthenticated]
        # Plain list by default (what the React adapter expects); paginated only
        # when the client sends ?page= or ?page_size=.
        pagination_class = OptionalPageNumberPagination


        def get_queryset(self):
            return Prospect.objects.filter(owner=self.request.user).order_by("pk")

        def perform_create(self, serializer):
            serializer.save(owner=self.request.user)

class ProspectDetail(DestroyAPIView):
    """DELETE /api/prospects/<id>/. Owner only; another user's prospect is a 404.

    Deleting cascades (models.CASCADE) to the prospect's WebSiteFindings and, through them,
    their OutreachDrafts.
    """
    authentication_classes = PROSPECT_AUTHENTICATION_CLASSES
    permission_classes = [IsAuthenticated]
    lookup_url_kwarg = "prospect_id"

    def get_queryset(self):
        return Prospect.objects.filter(owner=self.request.user)


class ProspectDraftCreate(APIView):
    authentication_classes = PROSPECT_AUTHENTICATION_CLASSES
    permission_classes = [IsAuthenticated]

    def post(self, request, prospect_id):
        serializer = DraftRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        prospect = get_object_or_404(Prospect, pk=prospect_id, owner=request.user)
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
        prospect = get_object_or_404(
            Prospect,
            pk=prospect_id,
            owner=request.user,
        )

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
        return Response(
            {**result, "finding_id": finding.pk, "observation": finding.observation},
            status=status.HTTP_201_CREATED,
        )

    def get(self, request, prospect_id):
        prospect = get_object_or_404(Prospect, pk=prospect_id, owner=request.user)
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