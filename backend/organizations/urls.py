from django.urls import path

from . import views

urlpatterns = [
    path("me/", views.MeView.as_view(), name="me"),
    path("invitations/accept/", views.InvitationAccept.as_view(), name="invitation-accept"),
    path("orgs/<int:org_id>/", views.OrganizationDetail.as_view(), name="organization-detail"),
    path("orgs/<int:org_id>/members/", views.MemberList.as_view(), name="member-list"),
    path("orgs/<int:org_id>/members/<int:membership_id>/", views.MemberDetail.as_view(), name="member-detail"),
    path("orgs/<int:org_id>/members/<int:membership_id>/revoke/", views.MemberRevoke.as_view(), name="member-revoke"),
    path("orgs/<int:org_id>/invitations/", views.InvitationListCreate.as_view(), name="invitation-list"),
    path("orgs/<int:org_id>/invitations/<int:invitation_id>/revoke/", views.InvitationRevoke.as_view(), name="invitation-revoke"),
    path("orgs/<int:org_id>/clients/", views.AgencyClientList.as_view(), name="agency-client-list"),
    path("orgs/<int:org_id>/clients/<int:client_id>/profile/", views.AgencyClientProfileDetail.as_view(), name="agency-client-profile"),
]
