from django.contrib.auth import get_user_model
from rest_framework import serializers

from .models import (
    AccessType,
    ClientProfile,
    Industry,
    Invitation,
    Membership,
    OnboardingStatus,
    Organization,
    OrganizationStatus,
    Role,
    ServiceAgreement,
)
from .tenancy import OrganizationScopedRelatedField


def display_name(user):
    full = f"{user.first_name} {user.last_name}".strip()
    return full or user.get_username()


class OrganizationSummarySerializer(serializers.ModelSerializer):
    class Meta:
        model = Organization
        fields = ("id", "name", "slug", "kind", "industry", "status", "timezone")
        read_only_fields = fields


class OrganizationSerializer(serializers.ModelSerializer):
    """Members may read; owners/admins may change name, industry and timezone only.
    kind, slug, status and managed_by are agency-controlled and read-only here."""

    managed_by = serializers.PrimaryKeyRelatedField(read_only=True)

    class Meta:
        model = Organization
        fields = ("id", "name", "slug", "kind", "industry", "status", "timezone", "managed_by",
                  "created_at", "updated_at")
        read_only_fields = ("id", "slug", "kind", "status", "managed_by", "created_at", "updated_at")


class MyMembershipSerializer(serializers.ModelSerializer):
    organization = OrganizationSummarySerializer(read_only=True)

    class Meta:
        model = Membership
        fields = ("id", "role", "access_type", "organization")
        read_only_fields = fields


class MeSerializer(serializers.ModelSerializer):
    memberships = serializers.SerializerMethodField()

    class Meta:
        model = get_user_model()
        fields = ("id", "username", "email", "first_name", "last_name", "memberships")
        read_only_fields = fields

    def get_memberships(self, user):
        memberships = (
            Membership.objects.active()
            .filter(user=user)
            .select_related("organization")
            .order_by("organization__kind", "organization__name", "pk")
        )
        return MyMembershipSerializer(memberships, many=True).data


class MembershipSerializer(serializers.ModelSerializer):
    """Member details sized to the viewer's need (owner decision, 2026-12-21).

    Everyone sees a display name, role and access type. Only owners/admins of the
    organization (people who manage members) see usernames and email addresses. The
    viewer's membership comes from the serializer context ("membership").
    """

    user = serializers.SerializerMethodField()

    class Meta:
        model = Membership
        fields = ("id", "user", "role", "access_type", "created_at")
        read_only_fields = fields

    def get_user(self, membership):
        user = membership.user
        data = {"id": user.pk, "display_name": display_name(user)}
        viewer = self.context.get("membership")
        if viewer is not None and viewer.has_role(Role.ADMIN):
            data.update(username=user.get_username(), email=user.email)
        return data


class RoleChangeSerializer(serializers.Serializer):
    role = serializers.ChoiceField(choices=Role.choices)


class InvitationSerializer(serializers.ModelSerializer):
    """Never exposes token_hash. The raw token appears only in the create response."""

    status = serializers.CharField(read_only=True)
    invited_by = serializers.PrimaryKeyRelatedField(read_only=True)

    class Meta:
        model = Invitation
        fields = ("id", "email", "role", "status", "invited_by", "expires_at", "accepted_at",
                  "revoked_at", "created_at")
        read_only_fields = ("id", "status", "invited_by", "expires_at", "accepted_at",
                            "revoked_at", "created_at")


class InvitationCreateSerializer(serializers.Serializer):
    email = serializers.EmailField()
    role = serializers.ChoiceField(choices=Role.choices)


class InvitationAcceptSerializer(serializers.Serializer):
    token = serializers.CharField(max_length=200, trim_whitespace=True)
    # Only for people without an account yet. Ignored when the request is signed in.
    username = serializers.CharField(max_length=150, required=False, allow_blank=True)
    password = serializers.CharField(max_length=128, required=False, allow_blank=True,
                                     write_only=True, trim_whitespace=False)


class ClientSummarySerializer(serializers.ModelSerializer):
    """What any agency staff member may see about a client: no fees, no notes,
    no contact details."""

    onboarding_status = serializers.CharField(source="client_profile.onboarding_status", read_only=True)
    account_manager = serializers.SerializerMethodField()
    managed_service_active = serializers.BooleanField(read_only=True)
    source_prospect_id = serializers.SerializerMethodField()

    class Meta:
        model = Organization
        fields = ("id", "name", "slug", "industry", "status", "timezone", "onboarding_status",
                  "account_manager", "managed_service_active", "source_prospect_id", "created_at")
        read_only_fields = fields

    def get_account_manager(self, client):
        manager = getattr(client.client_profile, "account_manager", None)
        if manager is None:
            return None
        return {"membership_id": manager.pk, "display_name": display_name(manager.user)}

    def get_source_prospect_id(self, client):
        # Prospects are private to their owner: only the owner learns which prospect
        # became this client.
        prospect = getattr(client, "source_prospect", None)
        viewer = self.context.get("membership")
        if prospect is None or viewer is None or prospect.owner_id != viewer.user_id:
            return None
        return prospect.pk


class ClientAdminSummarySerializer(ClientSummarySerializer):
    """Agency owners/admins: adds the current projected monthly fee."""

    current_monthly_fee_cents = serializers.SerializerMethodField()

    class Meta(ClientSummarySerializer.Meta):
        fields = ClientSummarySerializer.Meta.fields + ("current_monthly_fee_cents",)
        read_only_fields = fields

    def get_current_monthly_fee_cents(self, client):
        return self.context.get("fees", {}).get(client.pk)


class ServiceAgreementSerializer(serializers.ModelSerializer):
    class Meta:
        model = ServiceAgreement
        fields = ("id", "name", "monthly_fee_cents", "setup_fee_cents", "status", "start_date",
                  "end_date", "notes", "created_at")
        read_only_fields = ("id", "status", "end_date", "created_at")


def validate_checklist(value):
    if not isinstance(value, list):
        raise serializers.ValidationError("Expected a list of checklist items.")
    cleaned, keys = [], set()
    for item in value:
        if not isinstance(item, dict) or not isinstance(item.get("key"), str) or not item["key"].strip():
            raise serializers.ValidationError("Each item needs a non-empty 'key'.")
        key = item["key"].strip()[:64]
        if key in keys:
            raise serializers.ValidationError(f"Duplicate checklist key {key!r}.")
        keys.add(key)
        cleaned.append({
            "key": key,
            "label": str(item.get("label") or key)[:200],
            "done": bool(item.get("done", False)),
        })
    if len(cleaned) > 50:
        raise serializers.ValidationError("At most 50 checklist items.")
    return cleaned


class ClientDetailSerializer(ClientAdminSummarySerializer):
    """Full client record for agency owners/admins."""

    profile = serializers.SerializerMethodField()
    agreements = serializers.SerializerMethodField()
    converted_at = serializers.SerializerMethodField()
    managed_service_ended_at = serializers.DateTimeField(read_only=True)

    class Meta(ClientAdminSummarySerializer.Meta):
        fields = ClientAdminSummarySerializer.Meta.fields + (
            "profile", "agreements", "converted_at", "managed_service_ended_at")
        read_only_fields = fields

    def get_profile(self, client):
        p = client.client_profile
        return {
            "primary_contact_name": p.primary_contact_name,
            "primary_contact_email": p.primary_contact_email,
            "primary_contact_phone": p.primary_contact_phone,
            "website_url": p.website_url,
            "contract_start_date": p.contract_start_date,
            "onboarding_status": p.onboarding_status,
            "onboarding_checklist": p.onboarding_checklist,
            "internal_notes": p.internal_notes,
        }

    def get_agreements(self, client):
        return ServiceAgreementSerializer(client.service_agreements.all(), many=True).data

    def get_converted_at(self, client):
        prospect = getattr(client, "source_prospect", None)
        return prospect.converted_at if prospect is not None else None


class ClientCreateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=200)
    industry = serializers.ChoiceField(choices=Industry.choices)
    website_url = serializers.URLField(required=False, allow_blank=True, default="")
    primary_contact_name = serializers.CharField(max_length=200, required=False, allow_blank=True, default="")
    primary_contact_email = serializers.EmailField(required=False, allow_blank=True, default="")
    primary_contact_phone = serializers.CharField(max_length=40, required=False, allow_blank=True, default="")
    account_manager = OrganizationScopedRelatedField(
        queryset=Membership.objects.active().filter(access_type=AccessType.DIRECT),
        allow_null=True, required=False, default=None,
    )
    contract_start_date = serializers.DateField(required=False, allow_null=True, default=None)
    internal_notes = serializers.CharField(required=False, allow_blank=True, default="")
    monthly_fee_cents = serializers.IntegerField(min_value=0, required=False, allow_null=True, default=None)


class ClientUpdateSerializer(serializers.Serializer):
    ORGANIZATION_FIELDS = ("name", "industry", "status")

    name = serializers.CharField(max_length=200, required=False)
    industry = serializers.ChoiceField(choices=Industry.choices, required=False)
    status = serializers.ChoiceField(choices=OrganizationStatus.choices, required=False)
    website_url = serializers.URLField(required=False, allow_blank=True)
    primary_contact_name = serializers.CharField(max_length=200, required=False, allow_blank=True)
    primary_contact_email = serializers.EmailField(required=False, allow_blank=True)
    primary_contact_phone = serializers.CharField(max_length=40, required=False, allow_blank=True)
    account_manager = OrganizationScopedRelatedField(
        queryset=Membership.objects.active().filter(access_type=AccessType.DIRECT),
        allow_null=True, required=False,
    )
    onboarding_status = serializers.ChoiceField(choices=OnboardingStatus.choices, required=False)
    contract_start_date = serializers.DateField(required=False, allow_null=True)
    internal_notes = serializers.CharField(required=False, allow_blank=True)
    onboarding_checklist = serializers.JSONField(required=False)

    def validate_onboarding_checklist(self, value):
        return validate_checklist(value)

    def split(self):
        data = self.validated_data
        org = {k: v for k, v in data.items() if k in self.ORGANIZATION_FIELDS}
        profile = {k: v for k, v in data.items() if k not in self.ORGANIZATION_FIELDS}
        return org, profile


class AgreementCreateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=200, required=False, default="Managed service")
    monthly_fee_cents = serializers.IntegerField(min_value=0)
    setup_fee_cents = serializers.IntegerField(min_value=0, required=False, default=0)
    start_date = serializers.DateField()
    notes = serializers.CharField(required=False, allow_blank=True, default="")


class AgreementEndSerializer(serializers.Serializer):
    end_date = serializers.DateField(required=False, allow_null=True, default=None)


class ManagedAccessGrantSerializer(serializers.Serializer):
    agency_member = OrganizationScopedRelatedField(
        queryset=Membership.objects.active().filter(access_type=AccessType.DIRECT)
    )
    role = serializers.ChoiceField(choices=[(r, r) for r in (Role.ADMIN, Role.STAFF, Role.VIEWER)])


class TerminationSerializer(serializers.Serializer):
    confirm_name = serializers.CharField(max_length=200)
    reason = serializers.CharField(max_length=2000, required=False, allow_blank=True, default="")


class ClientProfileSerializer(serializers.ModelSerializer):
    """Agency owners/admins only. `account_manager` must be an active DIRECT membership in
    the managing agency; the serializer context's "organization" is that agency.
    Fees are read-only here: they come from service agreements."""

    organization = serializers.PrimaryKeyRelatedField(read_only=True)
    account_manager = OrganizationScopedRelatedField(
        queryset=Membership.objects.active().filter(access_type=AccessType.DIRECT),
        allow_null=True, required=False,
    )
    current_monthly_fee_cents = serializers.SerializerMethodField()

    class Meta:
        model = ClientProfile
        fields = ("organization", "account_manager", "primary_contact_name",
                  "primary_contact_email", "primary_contact_phone", "website_url",
                  "current_monthly_fee_cents", "contract_start_date", "onboarding_status",
                  "onboarding_checklist", "internal_notes", "created_at", "updated_at")
        read_only_fields = ("organization", "current_monthly_fee_cents", "created_at", "updated_at")

    def get_current_monthly_fee_cents(self, profile):
        from .services import current_monthly_fee_cents

        return current_monthly_fee_cents(profile.organization)

    def validate_onboarding_checklist(self, value):
        return validate_checklist(value)
