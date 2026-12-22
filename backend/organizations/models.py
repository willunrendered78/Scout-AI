import hashlib
import secrets
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import Exists, OuterRef, Q
from django.utils import timezone

from core.models import TimeStampedModel


class OrganizationKind(models.TextChoices):
    AGENCY = "agency", "Agency"
    CLIENT = "client", "Client"


class Industry(models.TextChoices):
    """Industry classification. Shared models and logic must stay industry-neutral;
    vertical-specific behaviour keys off this value instead of hardcoded terms."""

    HVAC = "hvac", "HVAC"
    PLUMBING = "plumbing", "Plumbing"
    LEGAL = "legal", "Legal"
    OTHER = "other", "Other"


class OrganizationStatus(models.TextChoices):
    ONBOARDING = "onboarding", "Onboarding"
    ACTIVE = "active", "Active"
    PAUSED = "paused", "Paused"
    CANCELLED = "cancelled", "Cancelled"


class AccessType(models.TextChoices):
    """How a membership was granted.

    direct           -> an ordinary member of the organization (managed by its own admins).
    managed_service  -> an agency employee explicitly authorized by the managing agency to
                        work inside a client organization. Client admins cannot change or
                        remove it through ordinary member management; it ends through the
                        audited managed-service termination process or agency revocation.
    """

    DIRECT = "direct", "Direct"
    MANAGED_SERVICE = "managed_service", "Managed service"


class Role(models.TextChoices):
    """Membership roles, lowest to highest. Compare with `role_rank`, never with strings."""

    VIEWER = "viewer", "Viewer"
    STAFF = "staff", "Staff"
    ADMIN = "admin", "Admin"
    OWNER = "owner", "Owner"


ROLE_RANK = {Role.VIEWER: 10, Role.STAFF: 20, Role.ADMIN: 30, Role.OWNER: 40}


def role_rank(role):
    return ROLE_RANK.get(role, 0)


def validate_timezone(value):
    try:
        ZoneInfo(value)
    except (ZoneInfoNotFoundError, ValueError):
        raise ValidationError(f"{value!r} is not a valid IANA time zone.")


class Organization(TimeStampedModel):
    """A tenant. Every piece of business data will belong to exactly one Organization.

    kind=agency  -> ScoutAI's own business (runs prospecting, manages clients).
    kind=client  -> a paying business; `managed_by` points at the agency serving it.
    """

    name = models.CharField(max_length=200)
    slug = models.SlugField(max_length=80, unique=True)
    kind = models.CharField(max_length=20, choices=OrganizationKind.choices)
    industry = models.CharField(max_length=20, choices=Industry.choices, default=Industry.OTHER)
    status = models.CharField(
        max_length=20, choices=OrganizationStatus.choices, default=OrganizationStatus.ACTIVE
    )
    timezone = models.CharField(max_length=64, default="America/New_York", validators=[validate_timezone])
    managed_by = models.ForeignKey(
        "self",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="managed_clients",
    )
    # Set when the managed-service relationship is terminated (by the client owner or the
    # agency). All managed-service memberships stop granting access from that moment.
    managed_service_ended_at = models.DateTimeField(null=True, blank=True)
    managed_service_ended_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    managed_service_end_reason = models.TextField(blank=True, default="")

    class Meta:
        ordering = ["name", "pk"]
        constraints = [
            models.CheckConstraint(
                name="org_kind_valid",
                condition=Q(kind__in=OrganizationKind.values),
            ),
            models.CheckConstraint(
                name="org_industry_valid",
                condition=Q(industry__in=Industry.values),
            ),
            models.CheckConstraint(
                name="org_status_valid",
                condition=Q(status__in=OrganizationStatus.values),
            ),
            # Only client organizations are managed; an agency never has a manager.
            models.CheckConstraint(
                name="org_agency_not_managed",
                condition=Q(kind=OrganizationKind.CLIENT) | Q(managed_by__isnull=True),
            ),
            # An organization cannot manage itself.
            models.CheckConstraint(
                name="org_not_self_managed",
                condition=Q(managed_by__isnull=True) | ~Q(managed_by=models.F("pk")),
            ),
        ]

    def __str__(self):
        return self.name

    @property
    def is_agency(self):
        return self.kind == OrganizationKind.AGENCY

    @property
    def managed_service_active(self):
        return (
            self.kind == OrganizationKind.CLIENT
            and self.managed_by_id is not None
            and self.managed_service_ended_at is None
        )

    def clean(self):
        # Cross-row rule the database cannot express: a manager must be an agency.
        if self.managed_by_id is not None and self.managed_by.kind != OrganizationKind.AGENCY:
            raise ValidationError({"managed_by": "Only an agency can manage a client organization."})


class ActiveMembershipQuerySet(models.QuerySet):
    def active(self):
        """Memberships that grant access right now.

        Always: not revoked and the user account is enabled.
        Managed-service memberships additionally require that the managed-service
        relationship has not been terminated AND that the user is still an active direct
        member of the managing agency. Removing someone from the agency therefore removes
        their access to every client on their next request.
        """
        agency_membership = self.model.objects.filter(
            user=OuterRef("user"),
            organization=OuterRef("organization__managed_by"),
            is_active=True,
            access_type=AccessType.DIRECT,
        )
        managed_ok = Q(
            access_type=AccessType.MANAGED_SERVICE,
            organization__managed_service_ended_at__isnull=True,
        ) & Exists(agency_membership)
        return self.filter(is_active=True, user__is_active=True).filter(
            Q(access_type=AccessType.DIRECT) | managed_ok
        )


class Membership(TimeStampedModel):
    """Links one user to one organization with one role. This row IS the permission.

    Revoking sets is_active=False (history is kept). Access is checked against this
    table on every request, so revocation takes effect immediately even while the
    user's JWT is still valid.
    """

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="memberships"
    )
    organization = models.ForeignKey(
        Organization, on_delete=models.CASCADE, related_name="memberships"
    )
    role = models.CharField(max_length=20, choices=Role.choices)
    access_type = models.CharField(
        max_length=20, choices=AccessType.choices, default=AccessType.DIRECT
    )
    is_active = models.BooleanField(default=True)
    invited_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
    )
    revoked_at = models.DateTimeField(null=True, blank=True)
    revoked_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
    )

    objects = ActiveMembershipQuerySet.as_manager()

    class Meta:
        ordering = ["organization_id", "pk"]
        constraints = [
            models.UniqueConstraint(fields=["user", "organization"], name="membership_unique_user_org"),
            models.CheckConstraint(name="membership_role_valid", condition=Q(role__in=Role.values)),
            # An active membership has no revocation timestamp; a revoked one must have one.
            models.CheckConstraint(
                name="membership_access_type_valid", condition=Q(access_type__in=AccessType.values)
            ),
            # Client ownership belongs to the client. Agency access is never "owner".
            models.CheckConstraint(
                name="membership_managed_service_not_owner",
                condition=~Q(access_type=AccessType.MANAGED_SERVICE, role=Role.OWNER),
            ),
            models.CheckConstraint(
                name="membership_revocation_consistent",
                condition=Q(is_active=True, revoked_at__isnull=True)
                | Q(is_active=False, revoked_at__isnull=False),
            ),
        ]
        indexes = [
            models.Index(fields=["user", "is_active"], name="membership_user_active_idx"),
        ]

    def __str__(self):
        return f"{self.user} → {self.organization} ({self.role})"

    @property
    def rank(self):
        return role_rank(self.role)

    def has_role(self, minimum_role):
        return self.is_active and self.rank >= role_rank(minimum_role)

    @property
    def is_managed_service(self):
        return self.access_type == AccessType.MANAGED_SERVICE


class OnboardingStatus(models.TextChoices):
    NOT_STARTED = "not_started", "Not started"
    IN_PROGRESS = "in_progress", "In progress"
    COMPLETED = "completed", "Completed"


DEFAULT_ONBOARDING_CHECKLIST = [
    ("kickoff_call", "Kickoff call completed"),
    ("primary_contact_confirmed", "Primary contact confirmed"),
    ("service_area_recorded", "Service area and business hours recorded"),
    ("lead_sources_identified", "Lead sources identified"),
    ("booking_link_configured", "Booking link configured"),
    ("client_users_invited", "Client users invited"),
    ("reporting_baseline_captured", "Reporting baseline captured"),
]


def default_onboarding_checklist():
    return [{"key": key, "label": label, "done": False} for key, label in DEFAULT_ONBOARDING_CHECKLIST]


class ClientProfile(TimeStampedModel):
    """Agency-internal account details for a client organization.

    Contains commercial information (internal notes; fees live in ServiceAgreement). Only
    owners/admins of the managing agency may read or change it. Client users never see it.
    """

    organization = models.OneToOneField(
        Organization, on_delete=models.CASCADE, related_name="client_profile"
    )
    account_manager = models.ForeignKey(
        Membership,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="managed_client_profiles",
        help_text="An active membership in the managing agency.",
    )
    primary_contact_name = models.CharField(max_length=200, blank=True, default="")
    primary_contact_email = models.EmailField(blank=True, default="")
    primary_contact_phone = models.CharField(max_length=40, blank=True, default="")
    website_url = models.URLField(blank=True, default="")
    contract_start_date = models.DateField(null=True, blank=True)
    onboarding_status = models.CharField(
        max_length=20, choices=OnboardingStatus.choices, default=OnboardingStatus.NOT_STARTED
    )
    onboarding_checklist = models.JSONField(default=list, blank=True)
    internal_notes = models.TextField(blank=True, default="")

    class Meta:
        constraints = [
            models.CheckConstraint(
                name="clientprofile_onboarding_status_valid",
                condition=Q(onboarding_status__in=OnboardingStatus.values),
            ),
        ]

    def __str__(self):
        return f"Profile for {self.organization}"

    def clean(self):
        org = self.organization
        if org.kind != OrganizationKind.CLIENT:
            raise ValidationError("Client profiles exist only for client organizations.")
        if self.account_manager_id is not None:
            manager = self.account_manager
            if manager.organization_id != org.managed_by_id or not manager.is_active:
                raise ValidationError(
                    {"account_manager": "The account manager must be an active member of the managing agency."}
                )


class AgreementStatus(models.TextChoices):
    ACTIVE = "active", "Active"
    PAUSED = "paused", "Paused"
    ENDED = "ended", "Ended"


class ServiceAgreement(TimeStampedModel):
    """A recurring managed-service agreement between the agency and a client.

    This is the single source of truth for agreed fees. Monthly recurring revenue (MRR) is
    *projected* from active agreements; it is not money collected. Payments are tracked
    separately once billing exists. Money is stored in integer cents.
    """

    organization = models.ForeignKey(
        Organization, on_delete=models.PROTECT, related_name="service_agreements",
        help_text="The client organization.",
    )
    agency = models.ForeignKey(
        Organization, on_delete=models.PROTECT, related_name="issued_service_agreements",
    )
    name = models.CharField(max_length=200, default="Managed service")
    monthly_fee_cents = models.PositiveIntegerField()
    setup_fee_cents = models.PositiveIntegerField(default=0)
    status = models.CharField(max_length=20, choices=AgreementStatus.choices, default=AgreementStatus.ACTIVE)
    start_date = models.DateField()
    end_date = models.DateField(null=True, blank=True)
    notes = models.TextField(blank=True, default="")
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )

    class Meta:
        ordering = ["-start_date", "-pk"]
        constraints = [
            models.CheckConstraint(
                name="agreement_status_valid", condition=Q(status__in=AgreementStatus.values)
            ),
            models.CheckConstraint(
                name="agreement_dates_ordered",
                condition=Q(end_date__isnull=True) | Q(end_date__gte=models.F("start_date")),
            ),
        ]
        indexes = [models.Index(fields=["agency", "status"], name="agreement_agency_status_idx")]

    def __str__(self):
        return f"{self.name} for {self.organization} ({self.status})"


def hash_invitation_token(raw_token):
    return hashlib.sha256(raw_token.encode()).hexdigest()


class InvitationQuerySet(models.QuerySet):
    def pending(self):
        return self.filter(accepted_at__isnull=True, revoked_at__isnull=True)

    def usable(self, now=None):
        return self.pending().filter(expires_at__gt=now or timezone.now())


class Invitation(TimeStampedModel):
    """A single-use, expiring, revocable invitation to join an organization.

    Only a SHA-256 hash of the token is stored. The raw token is returned once, when
    the invitation is created, so a database leak cannot be turned into working links.
    """

    organization = models.ForeignKey(
        Organization, on_delete=models.CASCADE, related_name="invitations"
    )
    email = models.EmailField()
    role = models.CharField(max_length=20, choices=Role.choices)
    token_hash = models.CharField(max_length=64, unique=True, editable=False)
    # Set when an agency admin invites a client's own user (e.g. the client owner) on the
    # client's behalf. Authority is then checked against the agency, not the client org.
    issued_by_agency = models.ForeignKey(
        Organization, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    invited_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        related_name="+",
    )
    expires_at = models.DateTimeField()
    accepted_at = models.DateTimeField(null=True, blank=True)
    accepted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
    )
    revoked_at = models.DateTimeField(null=True, blank=True)
    revoked_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
    )

    objects = InvitationQuerySet.as_manager()

    class Meta:
        ordering = ["-created_at", "-pk"]
        constraints = [
            models.CheckConstraint(name="invitation_role_valid", condition=Q(role__in=Role.values)),
            models.CheckConstraint(
                name="invitation_not_accepted_and_revoked",
                condition=Q(accepted_at__isnull=True) | Q(revoked_at__isnull=True),
            ),
            # At most one open invitation per email per organization.
            models.UniqueConstraint(
                fields=["organization", "email"],
                condition=Q(accepted_at__isnull=True, revoked_at__isnull=True),
                name="invitation_one_pending_per_email",
            ),
        ]

    def __str__(self):
        return f"Invitation for {self.email} to {self.organization} ({self.status})"

    @staticmethod
    def new_token():
        return secrets.token_urlsafe(32)

    @property
    def status(self):
        if self.revoked_at:
            return "revoked"
        if self.accepted_at:
            return "accepted"
        if self.expires_at <= timezone.now():
            return "expired"
        return "pending"
