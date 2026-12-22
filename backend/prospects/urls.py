from django.urls import path

from . import org_views

P = "orgs/<int:org_id>/prospects/<int:prospect_id>"

urlpatterns = [
    path("orgs/<int:org_id>/overview/", org_views.AgencyOverview.as_view(), name="agency-overview"),
    path("orgs/<int:org_id>/pipeline/", org_views.PipelineSummary.as_view(), name="agency-pipeline"),
    path("orgs/<int:org_id>/prospects/", org_views.ProspectListCreate.as_view(), name="org-prospect-list"),
    path(f"{P}/", org_views.ProspectRetrieveUpdateDestroy.as_view(), name="org-prospect-detail"),
    path(f"{P}/stage/", org_views.ProspectStageChange.as_view(), name="org-prospect-stage"),
    path(f"{P}/activities/", org_views.ProspectActivityList.as_view(), name="org-prospect-activities"),
    path(f"{P}/convert/", org_views.ProspectConvert.as_view(), name="org-prospect-convert"),
]
