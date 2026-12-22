"""Business rules for organizations, memberships, invitations and client management.

Views translate HTTP into calls to these functions; these functions enforce the rules
and write audit events. Keeping rules here means the API, admin actions and management
commands all behave the same way.

Authority model (owner decisions, 2026-12-21):
* Platform administration = Django superusers in the admin site. No API shortcut.
* Agency administration = direct owner/admin memberships in the agency organization.
* Client ownership = direct owner memberships in the client organization.
* Agency employees reach a client only through an explicit MANAGED-SERVICE membership,
  granted by an agency owner/admin. Client admins cannot change or remove it through the
  ordinary member endpoints; it ends via revoke_managed_access (agency side) or the audited
  terminate_managed_service process (client owner or agency).
* Owners manage anyone. Admins manage only staff and viewers. Nobody changes their own role.
"""
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.db import IntegrityError, transaction
from django.db.models import Q, Sum
from django.utils import timezone
from django.utils.text import slugify

from core.audit import record_audit_event

from .models import (
    AccessType,
    AgreementStatus,
    ClientProfile,
    Invitation,
    Membership,
    Organization,
    OrganizationKind,
    OrganizationStatus,
    Role,
    ServiceAgreement,
    default_onboarding_checklist,
    hash_invitation_token,
    role_rank,
)


class PermissionDenied(Exception):
    """The actor is a member but their role does not allow this change."""


class InvitationError(Exception):
    """An invitation cannot be used. `code` is safe to show to the user."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message


class ProspectAgencyError(Exception):
    """A prospect's agency cannot be determined without a human decision."""


class ClientManagementError(Exception):
    """A client-management request is invalid in the current state. Safe to show."""


# ------------------------------------------------------------------- role rules

# Roles an actor may assign, invite to, or act upon.
_ASSIGNABLE = {
    Role.OWNER: {Role.OWNER, Role.ADMIN, Role.STAFF, Role.VIEWER},
    Role.ADMIN: {Role.STAFF, Role.VIEWER},
}


def assignable_roles(actor_membership):
    if not actor_membership.is_active:
        return set()
    return _ASSIGNABLE.get(actor_membership.role, set())


def can_assign_role(actor_membership, role):
    return role in assignable_roles(actor_membership)


def _require_known_role(role):
    if role_rank(role) == 0:
        raise ValueError("Unknown role.")


# ---------------------------------------------------------------- organizations

def unique_slug(name):
    base = slugify(name)[:70] or "organization"
    slug, n = base, 2
    while Organization.objects.filter(slug=slug).exists():
        slug = f"{base}-{n}"
        n += 1
    return slug


@transaction.atomic
def create_agency_organization(*, name, owner, industry="other", request=None):
    organization = Organization(
        name=name, slug=unique_slug(name), kind=OrganizationKind.AGENCY, industry=industry
    )
    organization.full_clean()
    organization.save()
    Membership.objects.create(user=owner, organization=organization, role=Role.OWNER)
    record_audit_event(
        action="organization.created", actor=owner, organization=organization,
        target=organization, metadata={"kind": organization.kind}, request=request,
    )
    return organization


def resolve_prospect_agency(user):
    """The agency a prospect owned by `user` belongs to (same rule as migration 0009).

    * exactly one active direct agency membership -> that agency (no duplicates created)
    * no memberships at all (legacy single-user account) -> a personal agency is created
    * several agency memberships, or only client memberships -> ProspectAgencyError;
      a person must choose (use the organization-scoped endpoint).
    """
    agency_ids = list(
        Membership.objects.active()
        .filter(user=user, access_type=AccessType.DIRECT, organization__kind=OrganizationKind.AGENCY)
        .values_list("organization_id", flat=True)
    )
    if len(agency_ids) == 1:
        return Organization.objects.get(pk=agency_ids[0])
    if len(agency_ids) > 1:
        raise ProspectAgencyError(
            "You belong to more than one agency. Create the prospect inside a specific organization."
        )
    if Membership.objects.filter(user=user).exists():
        raise ProspectAgencyError("Your account is not a member of an agency organization.")
    return create_agency_organization(name=f"{user.get_username()} (personal agency)", owner=user)


# ------------------------------------------------------------------ memberships

def _lock_organization_and_reload_actor(actor_membership):
    """Serialize membership and invitation changes within one organization.

    Locks the Organization row (concurrent role changes, revocations and invitations in
    the same organization wait for each other), then re-reads the actor's membership so a
    member demoted or revoked a moment ago cannot complete the action.
    Must be called inside transaction.atomic().
    """
    Organization.objects.select_for_update().get(pk=actor_membership.organization_id)
    fresh = Membership.objects.active().filter(pk=actor_membership.pk).first()
    if fresh is None:
        raise PermissionDenied("Your membership is no longer active.")
    return fresh


def _check_can_manage(actor_membership, target_membership):
    if not actor_membership.has_role(Role.ADMIN):
        raise PermissionDenied("Only owners and admins can manage members.")
    if target_membership.user_id == actor_membership.user_id:
        raise PermissionDenied("You cannot change your own membership.")
    if target_membership.is_managed_service:
        raise PermissionDenied(
            "This is managed-service access granted by your agency. It can only be ended "
            "through the managed-service termination process."
        )
    if target_membership.role not in assignable_roles(actor_membership):
        raise PermissionDenied("Only owners can change or remove owners and admins.")


def _is_last_owner(membership):
    if membership.role != Role.OWNER:
        return False
    return not (
        Membership.objects.active()
        .filter(organization_id=membership.organization_id, role=Role.OWNER)
        .exclude(pk=membership.pk)
        .exists()
    )


@transaction.atomic
def change_member_role(*, actor_membership, target_membership, new_role, request=None):
    actor_membership = _lock_organization_and_reload_actor(actor_membership)
    target = Membership.objects.select_for_update().get(pk=target_membership.pk)
    _check_can_manage(actor_membership, target)
    _require_known_role(new_role)
    if not can_assign_role(actor_membership, new_role):
        raise PermissionDenied("You cannot grant that role.")
    if new_role != Role.OWNER and _is_last_owner(target):
        raise PermissionDenied("An organization must keep at least one owner.")
    old_role = target.role
    if old_role == new_role:
        return target
    target.role = new_role
    target.save(update_fields=["role", "updated_at"])
    record_audit_event(
        action="membership.role_changed", actor=actor_membership.user,
        organization=target.organization, target=target,
        metadata={"from": old_role, "to": new_role, "user_id": target.user_id}, request=request,
    )
    return target


def _revoke(membership, actor_user):
    membership.is_active = False
    membership.revoked_at = timezone.now()
    membership.revoked_by = actor_user
    membership.save(update_fields=["is_active", "revoked_at", "revoked_by", "updated_at"])


@transaction.atomic
def revoke_membership(*, actor_membership, target_membership, request=None):
    actor_membership = _lock_organization_and_reload_actor(actor_membership)
    target = Membership.objects.select_for_update().get(pk=target_membership.pk)
    _check_can_manage(actor_membership, target)
    if _is_last_owner(target):
        raise PermissionDenied("An organization must keep at least one owner.")
    if not target.is_active:
        return target
    _revoke(target, actor_membership.user)
    cascaded = 0
    if target.organization.kind == OrganizationKind.AGENCY:
        # Leaving the agency ends every managed-service grant into its clients for good,
        # so being re-invited to the agency later never silently restores client access.
        for managed in Membership.objects.select_for_update().filter(
            user_id=target.user_id, access_type=AccessType.MANAGED_SERVICE, is_active=True,
            organization__managed_by_id=target.organization_id,
        ):
            _revoke(managed, actor_membership.user)
            cascaded += 1
            record_audit_event(
                action="managed_access.revoked", actor=actor_membership.user, organization=managed.organization,
                target=managed, metadata={"role": managed.role, "user_id": managed.user_id,
                                          "reason": "removed_from_agency"}, request=request,
            )
    record_audit_event(
        action="membership.revoked", actor=actor_membership.user,
        organization=target.organization, target=target,
        metadata={"role": target.role, "user_id": target.user_id,
                  **({"managed_access_revoked": cascaded} if cascaded else {})}, request=request,
    )
    return target


# ------------------------------------------------------------------ invitations

def normalize_email(email):
    return (email or "").strip().lower()


@transaction.atomic
def create_invitation(*, actor_membership, email, role, request=None):
    """Returns (invitation, raw_token). The raw token is never stored."""
    actor_membership = _lock_organization_and_reload_actor(actor_membership)
    if not actor_membership.has_role(Role.ADMIN):
        raise PermissionDenied("Only owners and admins can invite members.")
    _require_known_role(role)
    if not can_assign_role(actor_membership, role):
        raise PermissionDenied("You cannot invite someone to that role.")
    if actor_membership.is_managed_service and role == Role.OWNER:
        raise PermissionDenied("Managed-service access cannot invite owners.")
    return _create_invitation_locked(
        organization=actor_membership.organization, email=email, role=role,
        actor_user=actor_membership.user, actor_rank_roles=assignable_roles(actor_membership),
        request=request,
    )


def _is_agency_member(user, agency_id):
    return Membership.objects.filter(
        user=user, organization_id=agency_id, access_type=AccessType.DIRECT
    ).exists()


def _create_invitation_locked(*, organization, email, role, actor_user, actor_rank_roles,
                              issued_by_agency=None, request=None):
    email = normalize_email(email)
    now = timezone.now()
    # Re-inviting replaces any open invitation for the same email, but never one for a
    # role the actor could not have issued (e.g. an admin cancelling an owner's invite).
    previous_invitations = list(
        Invitation.objects.select_for_update().filter(organization=organization, email=email).pending()
    )
    if any(previous.role not in actor_rank_roles for previous in previous_invitations):
        raise PermissionDenied("An invitation with a higher role is already open for this email.")
    for previous in previous_invitations:
        previous.revoked_at = now
        previous.revoked_by = actor_user
        previous.save(update_fields=["revoked_at", "revoked_by", "updated_at"])

    raw_token = Invitation.new_token()
    invitation = Invitation.objects.create(
        organization=organization,
        email=email,
        role=role,
        token_hash=hash_invitation_token(raw_token),
        invited_by=actor_user,
        issued_by_agency=issued_by_agency,
        expires_at=now + timedelta(days=settings.INVITATION_TTL_DAYS),
    )
    record_audit_event(
        action="invitation.created", actor=actor_user, organization=organization,
        target=invitation,
        metadata={"role": role, **({"issued_by_agency": issued_by_agency.pk} if issued_by_agency else {})},
        request=request,
    )
    return invitation, raw_token


@transaction.atomic
def revoke_invitation(*, actor_membership, invitation, request=None):
    actor_membership = _lock_organization_and_reload_actor(actor_membership)
    if not actor_membership.has_role(Role.ADMIN):
        raise PermissionDenied("Only owners and admins can revoke invitations.")
    invitation = Invitation.objects.select_for_update().get(pk=invitation.pk)
    if invitation.accepted_at or invitation.revoked_at:
        raise InvitationError("not_pending", "This invitation is no longer pending.")
    if not can_assign_role(actor_membership, invitation.role):
        raise PermissionDenied("You cannot revoke an invitation for that role.")
    invitation.revoked_at = timezone.now()
    invitation.revoked_by = actor_membership.user
    invitation.save(update_fields=["revoked_at", "revoked_by", "updated_at"])
    record_audit_event(
        action="invitation.revoked", actor=actor_membership.user,
        organization=invitation.organization, target=invitation, request=request,
    )
    return invitation


INVALID_INVITATION = InvitationError("invalid", "This invitation link is invalid or has expired.")


def _inviter_still_authorized(invitation):
    """The invitation is only as good as its inviter's current authority."""
    if invitation.invited_by_id is None:
        return False
    if invitation.issued_by_agency_id is not None:
        client = invitation.organization
        if client.managed_by_id != invitation.issued_by_agency_id or not client.managed_service_active:
            return False
        authority_org_id = invitation.issued_by_agency_id
    else:
        authority_org_id = invitation.organization_id
    inviter = (
        Membership.objects.active()
        .filter(user_id=invitation.invited_by_id, organization_id=authority_org_id)
        .first()
    )
    if inviter is None or not inviter.has_role(Role.ADMIN):
        return False
    if invitation.issued_by_agency_id is not None:
        # Agency admins may invite the client's admin/staff/viewer; only agency owners may
        # invite the client's owner.
        return invitation.role != Role.OWNER or inviter.role == Role.OWNER
    if inviter.is_managed_service and invitation.role == Role.OWNER:
        return False
    return can_assign_role(inviter, invitation.role)


@transaction.atomic
def accept_invitation(*, raw_token, user=None, new_account=None, request=None):
    """Accept an invitation as the signed-in `user`, or by creating `new_account`
    (dict with username and password). Returns the resulting Membership.

    Expired, revoked, already-used and unknown tokens all fail with the same generic
    error so the response reveals nothing about which tokens exist.
    """
    if not raw_token or not isinstance(raw_token, str):
        raise INVALID_INVITATION
    invitation = (
        Invitation.objects.select_for_update()
        .select_related("organization")
        .filter(token_hash=hash_invitation_token(raw_token))
        .first()
    )
    if invitation is None or invitation.status != "pending":
        raise INVALID_INVITATION
    if not _inviter_still_authorized(invitation):
        raise INVALID_INVITATION

    User = get_user_model()
    if user is not None and user.is_authenticated:
        if invitation.issued_by_agency_id is not None and _is_agency_member(user, invitation.issued_by_agency_id):
            # Agency staff reach clients only through managed-service access, never as
            # direct client members.
            raise INVALID_INVITATION
        if normalize_email(user.email) != invitation.email:
            raise InvitationError(
                "email_mismatch", "This invitation was sent to a different email address."
            )
    else:
        if User.objects.filter(email__iexact=invitation.email).exists():
            raise InvitationError(
                "sign_in_required", "An account already uses this email. Sign in, then accept the invitation."
            )
        new_account = new_account or {}
        username = (new_account.get("username") or "").strip()
        password = new_account.get("password") or ""
        if not username or not password:
            raise InvitationError("account_required", "Choose a username and password.")
        if User.objects.filter(username__iexact=username).exists():
            raise InvitationError("username_taken", "That username is taken.")
        candidate = User(username=username, email=invitation.email)
        validate_password(password, user=candidate)  # raises django ValidationError
        candidate.set_password(password)
        try:
            with transaction.atomic():
                candidate.save()
        except IntegrityError:
            raise InvitationError("username_taken", "That username is taken.")
        user = candidate

    now = timezone.now()
    membership = Membership.objects.select_for_update().filter(
        user=user, organization=invitation.organization
    ).first()
    if membership is not None and membership.is_active:
        raise InvitationError("already_member", "You are already a member of this organization.")
    if membership is None:
        membership = Membership.objects.create(
            user=user, organization=invitation.organization, role=invitation.role,
            invited_by=invitation.invited_by,
        )
    else:
        # A previously revoked member is being re-invited: restore as a direct member.
        membership.role = invitation.role
        membership.access_type = AccessType.DIRECT
        membership.is_active = True
        membership.revoked_at = None
        membership.revoked_by = None
        membership.invited_by = invitation.invited_by
        membership.save()

    invitation.accepted_at = now
    invitation.accepted_by = user
    invitation.save(update_fields=["accepted_at", "accepted_by", "updated_at"])
    record_audit_event(
        action="invitation.accepted", actor=user, organization=invitation.organization,
        target=invitation, metadata={"role": invitation.role, "membership_id": membership.pk},
        request=request,
    )
    return membership


# ---------------------------------------------------------- client management

MANAGED_ACCESS_ROLES = (Role.ADMIN, Role.STAFF, Role.VIEWER)


def _require_agency_admin(agency_membership):
    if agency_membership.organization.kind != OrganizationKind.AGENCY:
        raise PermissionDenied("Only an agency can manage clients.")
    if agency_membership.is_managed_service or not agency_membership.has_role(Role.ADMIN):
        raise PermissionDenied("Only agency owners and admins can manage clients.")


def _grant_managed_access(*, client, user, role, granted_by):
    if role not in MANAGED_ACCESS_ROLES:
        raise ClientManagementError("Managed-service access can be admin, staff or viewer.")
    membership = Membership.objects.select_for_update().filter(user=user, organization=client).first()
    if membership is None:
        return Membership.objects.create(
            user=user, organization=client, role=role,
            access_type=AccessType.MANAGED_SERVICE, invited_by=granted_by,
        )
    if membership.is_active and membership.access_type == AccessType.DIRECT:
        raise ClientManagementError("This person is already a direct member of the client.")
    membership.role = role
    membership.access_type = AccessType.MANAGED_SERVICE
    membership.is_active = True
    membership.revoked_at = None
    membership.revoked_by = None
    membership.invited_by = granted_by
    membership.save()
    return membership


@transaction.atomic
def create_client_organization(*, agency, name, industry, created_by, website_url="",
                               primary_contact_name="", primary_contact_email="",
                               primary_contact_phone="", account_manager=None,
                               contract_start_date=None, internal_notes="", request=None):
    """Create a client organization managed by `agency`, its ClientProfile with the default
    onboarding checklist, and explicit MANAGED-SERVICE admin access for the creator.

    No invitation, email or other communication is sent.
    """
    if agency.kind != OrganizationKind.AGENCY:
        raise ValueError("Only an agency can create client organizations.")
    organization = Organization(
        name=name,
        slug=unique_slug(name),
        kind=OrganizationKind.CLIENT,
        industry=industry,
        status=OrganizationStatus.ONBOARDING,
        managed_by=agency,
    )
    organization.full_clean()
    organization.save()
    profile = ClientProfile(
        organization=organization,
        website_url=website_url,
        primary_contact_name=primary_contact_name,
        primary_contact_email=primary_contact_email,
        primary_contact_phone=primary_contact_phone,
        account_manager=account_manager,
        contract_start_date=contract_start_date,
        internal_notes=internal_notes,
        onboarding_checklist=default_onboarding_checklist(),
    )
    profile.full_clean()
    profile.save()
    _grant_managed_access(client=organization, user=created_by, role=Role.ADMIN, granted_by=created_by)
    record_audit_event(
        action="organization.created", actor=created_by, organization=organization,
        target=organization, metadata={"kind": organization.kind, "managed_by": agency.pk},
        request=request,
    )
    return organization


@transaction.atomic
def update_client(*, agency_membership, client, organization_changes, profile_changes, request=None):
    """Apply validated changes to a client's Organization and ClientProfile.

    Cancelling a client ends its active service agreements (they stop counting toward MRR).
    """
    _require_agency_admin(agency_membership)
    client = Organization.objects.select_for_update().get(pk=client.pk, managed_by=agency_membership.organization)
    if (
        not client.managed_service_active
        and organization_changes.get("status", client.status) != client.status
    ):
        raise ClientManagementError("Managed service for this client has ended; its status can't be changed.")
    changed = []
    for field, value in organization_changes.items():
        if getattr(client, field) != value:
            setattr(client, field, value)
            changed.append(field)
    if changed:
        client.full_clean()
        client.save()
    profile = client.client_profile
    profile_changed = []
    for field, value in profile_changes.items():
        if getattr(profile, field) != value:
            setattr(profile, field, value)
            profile_changed.append(field)
    if profile_changed:
        profile.full_clean()
        profile.save()
    ended = 0
    if "status" in changed and client.status == OrganizationStatus.CANCELLED:
        ended = _end_active_agreements(client, actor=agency_membership.user, request=request)
    if changed or profile_changed:
        record_audit_event(
            action="client.updated", actor=agency_membership.user, organization=client, target=client,
            metadata={"fields": sorted(changed + profile_changed), "agency_id": client.managed_by_id,
                      **({"agreements_ended": ended} if ended else {})},
            request=request,
        )
    return client


def _end_active_agreements(client, *, actor, request=None, end_date=None):
    end_date = end_date or timezone.localdate()
    ended = 0
    for agreement in ServiceAgreement.objects.select_for_update().filter(
        organization=client, status__in=[AgreementStatus.ACTIVE, AgreementStatus.PAUSED]
    ):
        agreement.status = AgreementStatus.ENDED
        agreement.end_date = max(end_date, agreement.start_date)
        agreement.save(update_fields=["status", "end_date", "updated_at"])
        ended += 1
        record_audit_event(
            action="agreement.ended", actor=actor, organization=client, target=agreement, request=request,
        )
    return ended


# ------------------------------------------------------------ managed access

@transaction.atomic
def grant_managed_access(*, agency_membership, client, agency_member, role, request=None):
    """Explicitly authorize one agency employee to work inside one client organization."""
    _require_agency_admin(agency_membership)
    client = Organization.objects.select_for_update().get(pk=client.pk, managed_by=agency_membership.organization)
    if not client.managed_service_active:
        raise ClientManagementError("Managed service for this client has ended.")
    if agency_member.organization_id != client.managed_by_id or agency_member.is_managed_service:
        raise ClientManagementError("Choose an active member of this agency.")
    if not Membership.objects.active().filter(pk=agency_member.pk).exists():
        raise ClientManagementError("Choose an active member of this agency.")
    if agency_membership.role != Role.OWNER:
        # Admins may grant staff/viewer access. Admin-level client access — granting it,
        # including to yourself, or changing someone who already has it — is owner-only.
        existing = Membership.objects.filter(
            user=agency_member.user, organization=client, access_type=AccessType.MANAGED_SERVICE, is_active=True,
        ).first()
        if role == Role.ADMIN or (existing is not None and existing.role == Role.ADMIN):
            raise PermissionDenied("Only agency owners can grant or change admin access to a client.")
    membership = _grant_managed_access(
        client=client, user=agency_member.user, role=role, granted_by=agency_membership.user
    )
    record_audit_event(
        action="managed_access.granted", actor=agency_membership.user, organization=client,
        target=membership, metadata={"role": role, "user_id": agency_member.user_id,
                                     "agency_id": client.managed_by_id},
        request=request,
    )
    return membership


@transaction.atomic
def revoke_managed_access(*, agency_membership, client, client_membership, request=None):
    _require_agency_admin(agency_membership)
    client = Organization.objects.select_for_update().get(pk=client.pk, managed_by=agency_membership.organization)
    target = Membership.objects.select_for_update().get(pk=client_membership.pk, organization=client)
    if not target.is_managed_service:
        raise ClientManagementError("Only managed-service access can be revoked here.")
    if target.role == Role.ADMIN and agency_membership.role != Role.OWNER and target.user_id != agency_membership.user_id:
        raise PermissionDenied("Only agency owners can remove admin access to a client.")
    if target.is_active:
        _revoke(target, agency_membership.user)
        record_audit_event(
            action="managed_access.revoked", actor=agency_membership.user, organization=client,
            target=target, metadata={"role": target.role, "user_id": target.user_id}, request=request,
        )
    return target


@transaction.atomic
def terminate_managed_service(*, actor_user, client, reason, initiated_by, request=None):
    """End the agency relationship for a client. Audited; irreversible through the API.

    * Revokes every managed-service membership in the client organization.
    * Ends the client's active service agreements.
    * Marks the client as cancelled.
    Callers must already have verified authority (client direct owner, or agency owner).
    """
    client = Organization.objects.select_for_update().get(pk=client.pk)
    if not client.managed_service_active:
        raise ClientManagementError("Managed service for this organization has already ended.")
    now = timezone.now()
    revoked = 0
    for membership in Membership.objects.select_for_update().filter(
        organization=client, access_type=AccessType.MANAGED_SERVICE, is_active=True
    ):
        _revoke(membership, actor_user)
        revoked += 1
    ended = _end_active_agreements(client, actor=actor_user, request=request)
    client.managed_service_ended_at = now
    client.managed_service_ended_by = actor_user
    client.managed_service_end_reason = (reason or "").strip()[:2000]
    client.status = OrganizationStatus.CANCELLED
    client.save()
    record_audit_event(
        action="managed_service.terminated", actor=actor_user, organization=client, target=client,
        metadata={"initiated_by": initiated_by, "memberships_revoked": revoked,
                  "agreements_ended": ended, "agency_id": client.managed_by_id},
        request=request,
    )
    return client


@transaction.atomic
def create_client_invitation(*, agency_membership, client, email, role, request=None):
    """An agency owner/admin invites one of the CLIENT's own people (e.g. the client owner).
    Returns (invitation, raw_token). Nothing is sent; the link is shared manually."""
    _require_agency_admin(agency_membership)
    client = Organization.objects.select_for_update().get(pk=client.pk, managed_by=agency_membership.organization)
    if not client.managed_service_active:
        raise ClientManagementError("Managed service for this client has ended.")
    _require_known_role(role)
    if role == Role.OWNER and agency_membership.role != Role.OWNER:
        raise PermissionDenied("Only agency owners can invite a client's owner.")
    User = get_user_model()
    if Membership.objects.filter(
        user__in=User.objects.filter(email__iexact=normalize_email(email)),
        organization=agency_membership.organization, access_type=AccessType.DIRECT,
    ).exists():
        raise ClientManagementError(
            "That email belongs to a member of your agency. Agency staff get managed-service access instead."
        )
    return _create_invitation_locked(
        organization=client, email=email, role=role, actor_user=agency_membership.user,
        actor_rank_roles=set(Role.values), issued_by_agency=agency_membership.organization,
        request=request,
    )


# ------------------------------------------------------- agreements and revenue

@transaction.atomic
def create_service_agreement(*, agency_membership, client, monthly_fee_cents, start_date,
                             setup_fee_cents=0, name="Managed service", notes="", request=None):
    _require_agency_admin(agency_membership)
    client = Organization.objects.select_for_update().get(pk=client.pk, managed_by=agency_membership.organization)
    if client.status == OrganizationStatus.CANCELLED or not client.managed_service_active:
        raise ClientManagementError("Cannot add an agreement to a cancelled or terminated client.")
    agreement = ServiceAgreement(
        organization=client, agency=agency_membership.organization, name=name,
        monthly_fee_cents=monthly_fee_cents, setup_fee_cents=setup_fee_cents,
        start_date=start_date, notes=notes, created_by=agency_membership.user,
    )
    agreement.full_clean()
    agreement.save()
    record_audit_event(
        action="agreement.created", actor=agency_membership.user, organization=client,
        target=agreement, request=request,  # amounts deliberately not in the audit trail
    )
    return agreement


@transaction.atomic
def end_service_agreement(*, agency_membership, agreement, end_date=None, request=None):
    _require_agency_admin(agency_membership)
    agreement = ServiceAgreement.objects.select_for_update().get(
        pk=agreement.pk, agency=agency_membership.organization
    )
    if agreement.status == AgreementStatus.ENDED:
        raise ClientManagementError("This agreement has already ended.")
    end_date = end_date or timezone.localdate()
    if end_date < agreement.start_date:
        raise ClientManagementError("The end date cannot be before the start date.")
    agreement.status = AgreementStatus.ENDED
    agreement.end_date = end_date
    agreement.save(update_fields=["status", "end_date", "updated_at"])
    record_audit_event(
        action="agreement.ended", actor=agency_membership.user, organization=agreement.organization,
        target=agreement, request=request,
    )
    return agreement


# Clients whose agreements count toward MRR.
MRR_CLIENT_STATUSES = (OrganizationStatus.ONBOARDING, OrganizationStatus.ACTIVE)


def counting_agreements(agency, as_of=None):
    """Agreements that count toward projected MRR on `as_of` (default: today).

    Rule (documented in docs/api-reference.md):
      agreement.status == active
      AND start_date <= as_of AND (end_date is null OR end_date >= as_of)
      AND the client is onboarding or active (paused and cancelled clients don't count)
      AND the client is still managed by this agency and its managed service has not ended.
    """
    as_of = as_of or timezone.localdate()
    return ServiceAgreement.objects.filter(
        agency=agency,
        organization__managed_by=agency,
        organization__managed_service_ended_at__isnull=True,
        organization__status__in=MRR_CLIENT_STATUSES,
        status=AgreementStatus.ACTIVE,
        start_date__lte=as_of,
    ).filter(Q(end_date__isnull=True) | Q(end_date__gte=as_of))


def calculate_mrr(agency, as_of=None):
    """Projected monthly recurring revenue from active agreements. NOT collected revenue."""
    as_of = as_of or timezone.localdate()
    agreements = counting_agreements(agency, as_of)
    total = agreements.aggregate(total=Sum("monthly_fee_cents"))["total"] or 0
    scheduled = (
        ServiceAgreement.objects.filter(
            agency=agency, organization__managed_by=agency,
            organization__managed_service_ended_at__isnull=True,
            organization__status__in=MRR_CLIENT_STATUSES,
            status=AgreementStatus.ACTIVE, start_date__gt=as_of,
        ).aggregate(total=Sum("monthly_fee_cents"))["total"] or 0
    )
    return {
        "as_of": as_of.isoformat(),
        "projected_mrr_cents": total,
        "counting_agreements": agreements.count(),
        "counting_clients": agreements.values("organization").distinct().count(),
        "scheduled_mrr_cents": scheduled,
        # Payments are not tracked until billing exists. Never infer them from agreements.
        "collected_revenue_cents": None,
        "collected_revenue_note": "Payment collection is not tracked yet.",
    }


def current_monthly_fee_cents(client, as_of=None):
    """Sum of the client's agreements that currently count toward MRR, or None if none."""
    if client.managed_by_id is None:
        return None
    total = (
        counting_agreements(client.managed_by, as_of).filter(organization=client)
        .aggregate(total=Sum("monthly_fee_cents"))["total"]
    )
    return total

