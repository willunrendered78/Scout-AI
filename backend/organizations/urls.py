from django.urls import path

from . import views

C = "orgs/<int:org_id>/clients/<int:client_id>"

urlpatterns = [
    path("me/", views.MeView.as_view(), name="me"),
    path("invitations/accept/", views.InvitationAccept.as_view(), name="invitation-accept"),
    path("orgs/<int:org_id>/", views.OrganizationDetail.as_view(), name="organization-detail"),
    path("orgs/<int:org_id>/members/", views.MemberList.as_view(), name="member-list"),
    path("orgs/<int:org_id>/members/<int:membership_id>/", views.MemberDetail.as_view(), name="member-detail"),
    path("orgs/<int:org_id>/members/<int:membership_id>/revoke/", views.MemberRevoke.as_view(), name="member-revoke"),
    path("orgs/<int:org_id>/invitations/", views.InvitationListCreate.as_view(), name="invitation-list"),
    path("orgs/<int:org_id>/invitations/<int:invitation_id>/revoke/", views.InvitationRevoke.as_view(), name="invitation-revoke"),
    # Agency client management
    path("orgs/<int:org_id>/clients/", views.AgencyClientList.as_view(), name="agency-client-list"),
    path("orgs/<int:org_id>/revenue/", views.AgencyRevenue.as_view(), name="agency-revenue"),
    path(f"{C}/", views.AgencyClientDetail.as_view(), name="agency-client-detail"),
    path(f"{C}/profile/", views.AgencyClientProfileDetail.as_view(), name="agency-client-profile"),
    path(f"{C}/agreements/", views.AgencyClientAgreements.as_view(), name="agency-client-agreements"),
    path(f"{C}/agreements/<int:agreement_id>/end/", views.AgencyClientAgreementEnd.as_view(), name="agency-client-agreement-end"),
    path(f"{C}/access/", views.AgencyClientAccess.as_view(), name="agency-client-access"),
    path(f"{C}/access/<int:membership_id>/revoke/", views.AgencyClientAccessRevoke.as_view(), name="agency-client-access-revoke"),
    path(f"{C}/invitations/", views.AgencyClientInvitations.as_view(), name="agency-client-invitations"),
    path(f"{C}/terminate/", views.AgencyClientTerminate.as_view(), name="agency-client-terminate"),
    # Client side
    path("orgs/<int:org_id>/managed-service/", views.ClientManagedService.as_view(), name="client-managed-service"),
    path("orgs/<int:org_id>/managed-service/terminate/", views.ClientManagedServiceTerminate.as_view(), name="client-managed-service-terminate"),
]
