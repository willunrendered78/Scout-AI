"""Business rules for organizations, memberships and invitations.

Views translate HTTP into calls to these functions; these functions enforce the rules
and write audit events. Keeping rules here means the API, admin actions and management
commands all behave the same way.
"""
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.db import IntegrityError, transaction
from django.utils import timezone
from django.utils.text import slugify

from core.audit import record_audit_event

from .models import (
    ClientProfile,
    Invitation,
    Membership,
    Organization,
    OrganizationKind,
    OrganizationStatus,
    Role,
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


@transaction.atomic
def create_client_organization(*, agency, name, industry, created_by, request=None):
    """Create a client organization managed by `agency`, its ClientProfile, and an
    explicit OWNER membership for the agency user who created it (managed service)."""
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
    ClientProfile.objects.create(organization=organization)
    Membership.objects.create(
        user=created_by, organization=organization, role=Role.OWNER, invited_by=created_by
    )
    record_audit_event(
        action="organization.created", actor=created_by, organization=organization,
        target=organization, metadata={"kind": organization.kind, "managed_by": agency.pk},
        request=request,
    )
    return organization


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
    if target_membership.rank > actor_membership.rank:
        raise PermissionDenied("You cannot manage a member whose role is higher than yours.")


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
    if role_rank(new_role) == 0:
        raise ValueError("Unknown role.")
    if role_rank(new_role) > actor_membership.rank:
        raise PermissionDenied("You cannot grant a role higher than your own.")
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


@transaction.atomic
def revoke_membership(*, actor_membership, target_membership, request=None):
    actor_membership = _lock_organization_and_reload_actor(actor_membership)
    target = Membership.objects.select_for_update().get(pk=target_membership.pk)
    _check_can_manage(actor_membership, target)
    if _is_last_owner(target):
        raise PermissionDenied("An organization must keep at least one owner.")
    if not target.is_active:
        return target
    target.is_active = False
    target.revoked_at = timezone.now()
    target.revoked_by = actor_membership.user
    target.save(update_fields=["is_active", "revoked_at", "revoked_by", "updated_at"])
    record_audit_event(
        action="membership.revoked", actor=actor_membership.user,
        organization=target.organization, target=target,
        metadata={"role": target.role, "user_id": target.user_id}, request=request,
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
    if role_rank(role) == 0:
        raise ValueError("Unknown role.")
    if role_rank(role) > actor_membership.rank:
        raise PermissionDenied("You cannot invite someone to a role higher than your own.")

    organization = actor_membership.organization
    email = normalize_email(email)
    now = timezone.now()

    # Re-inviting replaces any open invitation for the same email, but never one for a
    # role above the actor's own (that would let an admin cancel an owner's invitation).
    previous_invitations = list(
        Invitation.objects.select_for_update().filter(organization=organization, email=email).pending()
    )
    if any(role_rank(previous.role) > actor_membership.rank for previous in previous_invitations):
        raise PermissionDenied("An invitation with a higher role is already open for this email.")
    for previous in previous_invitations:
        previous.revoked_at = now
        previous.revoked_by = actor_membership.user
        previous.save(update_fields=["revoked_at", "revoked_by", "updated_at"])

    raw_token = Invitation.new_token()
    invitation = Invitation.objects.create(
        organization=organization,
        email=email,
        role=role,
        token_hash=hash_invitation_token(raw_token),
        invited_by=actor_membership.user,
        expires_at=now + timedelta(days=settings.INVITATION_TTL_DAYS),
    )
    record_audit_event(
        action="invitation.created", actor=actor_membership.user, organization=organization,
        target=invitation, metadata={"role": role}, request=request,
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
    if role_rank(invitation.role) > actor_membership.rank:
        raise PermissionDenied("You cannot revoke an invitation for a role higher than your own.")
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
    inviter = (
        Membership.objects.active()
        .filter(user_id=invitation.invited_by_id, organization_id=invitation.organization_id)
        .first()
    )
    return bool(inviter and inviter.has_role(Role.ADMIN) and inviter.rank >= role_rank(invitation.role))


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
        # A previously revoked member is being re-invited: restore with the invited role.
        membership.role = invitation.role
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
