from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator, RegexValidator
from django.db import models
from django.db.models import Q
from django.utils import timezone

from organizations.models import Industry


class ProspectStage(models.TextChoices):
    """Agency sales pipeline, in order. Use STAGE_ORDER to compare stages."""

    NEW = "new", "New Prospect"
    RESEARCHED = "researched", "Researched"
    AUDITED = "audited", "Audited"
    OUTREACH_DRAFTED = "outreach_drafted", "Outreach Drafted"
    CONTACTED = "contacted", "Contacted"
    FOLLOW_UP_REQUIRED = "follow_up_required", "Follow-Up Required"
    DISCOVERY_CALL_SCHEDULED = "discovery_call_scheduled", "Discovery Call Scheduled"
    PROPOSAL_SENT = "proposal_sent", "Proposal Sent"
    NEGOTIATING = "negotiating", "Negotiating"
    WON = "won", "Won"
    LOST = "lost", "Lost"


STAGE_ORDER = {stage: index for index, stage in enumerate(ProspectStage.values)}

# Reaching any of these means the business has been contacted (sets Prospect.contacted).
CONTACTED_STAGES = frozenset({
    ProspectStage.CONTACTED, ProspectStage.FOLLOW_UP_REQUIRED,
    ProspectStage.DISCOVERY_CALL_SCHEDULED, ProspectStage.PROPOSAL_SENT,
    ProspectStage.NEGOTIATING, ProspectStage.WON,
})

us_state_validator = RegexValidator(r"^[A-Z]{2}$", "Use a two-letter state code, e.g. NC.")
zip_validator = RegexValidator(r"^\d{5}(-\d{4})?$", "Use a 5-digit ZIP code or ZIP+4.")


class ProspectQuerySet(models.QuerySet):
    def visible_to(self, membership):
        """Prospects a membership may see in its agency.

        Prospects are private to their owner (owner decision, 2026-12-21). Shared agency
        visibility can be introduced later by extending this single method with an explicit
        permission, without touching any view.
        """
        return self.filter(organization_id=membership.organization_id, owner_id=membership.user_id)


class Prospect(models.Model):
    # --- original fields (unchanged names and meaning) ---------------------------
    business_name = models.CharField(max_length=100)
    city = models.CharField(max_length=50)
    website_url = models.URLField(blank=True, default="")
    contacted = models.BooleanField(default=False)
    notes = models.TextField(blank=True, default="")

    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
    )

    # --- B2: organization and pipeline --------------------------------------------
    # The agency this prospect belongs to. Required by the database after migration
    # prospects.0010; new rows get it from the view (org-scoped) or Prospect.save().
    organization = models.ForeignKey(
        "organizations.Organization",
        on_delete=models.PROTECT,
        related_name="prospects",
        # Optional during validation only: save() fills it in. The column is NOT NULL.
        blank=True,
    )
    stage = models.CharField(max_length=40, choices=ProspectStage.choices, default=ProspectStage.NEW)
    stage_changed_at = models.DateTimeField(default=timezone.now)
    industry = models.CharField(max_length=20, choices=Industry.choices, default=Industry.OTHER)
    category = models.CharField(max_length=100, blank=True, default="", help_text="Business category, e.g. 'Residential HVAC contractor'.")

    # --- contact and location -----------------------------------------------------
    contact_name = models.CharField(max_length=150, blank=True, default="")
    phone = models.CharField(max_length=40, blank=True, default="")
    email = models.EmailField(blank=True, default="")
    street_address = models.CharField(max_length=200, blank=True, default="")
    state = models.CharField(max_length=2, blank=True, default="", validators=[us_state_validator])
    zip_code = models.CharField(max_length=10, blank=True, default="", validators=[zip_validator])
    google_place_id = models.CharField(max_length=255, blank=True, default="")
    latitude = models.DecimalField(
        max_digits=9, decimal_places=6, null=True, blank=True,
        validators=[MinValueValidator(-90), MaxValueValidator(90)],
    )
    longitude = models.DecimalField(
        max_digits=9, decimal_places=6, null=True, blank=True,
        validators=[MinValueValidator(-180), MaxValueValidator(180)],
    )

    # --- sales ----------------------------------------------------------------------
    next_follow_up_date = models.DateField(null=True, blank=True)
    estimated_monthly_value_cents = models.PositiveIntegerField(
        null=True, blank=True, help_text="Estimated monthly subscription value, in cents."
    )
    converted_client = models.OneToOneField(
        "organizations.Organization",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="source_prospect",
    )
    converted_at = models.DateTimeField(null=True, blank=True)

    created_at = models.DateTimeField(default=timezone.now, editable=False)
    updated_at = models.DateTimeField(auto_now=True)

    objects = ProspectQuerySet.as_manager()

    class Meta:
        constraints = [
            models.CheckConstraint(name="prospect_stage_valid", condition=Q(stage__in=ProspectStage.values)),
            models.CheckConstraint(name="prospect_industry_valid", condition=Q(industry__in=Industry.values)),
            # Converted prospects carry both the client link and the conversion time.
            models.CheckConstraint(
                name="prospect_conversion_consistent",
                condition=Q(converted_client__isnull=True, converted_at__isnull=True)
                | Q(converted_client__isnull=False, converted_at__isnull=False),
            ),
        ]
        indexes = [
            models.Index(fields=["organization", "owner", "stage"], name="prospect_org_owner_stage_idx"),
        ]

    def __str__(self):
        return f"{self.business_name}"

    def save(self, *args, **kwargs):
        if self.organization_id is None and self.owner_id is not None:
            # Legacy code paths (the original /api/prospects/ create, older tests, the
            # Django shell) create prospects without an organization. Resolve it with the
            # same rule as the data migration; ambiguous cases raise instead of guessing.
            from organizations.services import resolve_prospect_agency

            self.organization = resolve_prospect_agency(self.owner)
        super().save(*args, **kwargs)

    def toggle_contacted(self):
        self.contacted = not self.contacted
        self.save()


class ActivityKind(models.TextChoices):
    CREATED = "created", "Created"
    UPDATED = "updated", "Updated"
    STAGE_CHANGED = "stage_changed", "Stage changed"
    NOTE = "note", "Note"
    AUDIT = "audit", "Website audit"
    DRAFT = "draft", "Outreach draft"
    CONVERTED = "converted", "Converted to client"


class ProspectActivity(models.Model):
    """Append-only history of a prospect: stage changes, notes, audits, drafts, conversion."""

    prospect = models.ForeignKey(Prospect, on_delete=models.CASCADE, related_name="activities")
    organization = models.ForeignKey(
        "organizations.Organization", on_delete=models.CASCADE, related_name="+"
    )
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    kind = models.CharField(max_length=20, choices=ActivityKind.choices)
    from_stage = models.CharField(max_length=40, blank=True, default="")
    to_stage = models.CharField(max_length=40, blank=True, default="")
    note = models.TextField(blank=True, default="")
    metadata = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["-created_at", "-pk"]
        indexes = [models.Index(fields=["prospect", "-created_at"], name="activity_prospect_created_idx")]
        constraints = [
            models.CheckConstraint(name="activity_kind_valid", condition=Q(kind__in=ActivityKind.values)),
        ]

    def __str__(self):
        return f"{self.kind} on {self.prospect_id}"


class WebSiteFinding(models.Model):
    prospect = models.ForeignKey(Prospect, on_delete=models.CASCADE)
    source_url = models.URLField()
    observation = models.TextField(default="")
    checked_at = models.DateTimeField(default=timezone.now)

class OutreachDraft(models.Model):
    finding = models.ForeignKey(WebSiteFinding, on_delete=models.CASCADE)
    subject = models.CharField(max_length=255)
    body = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
