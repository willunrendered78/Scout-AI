from django.contrib.auth import get_user_model
from rest_framework import serializers

from .models import ClientProfile, Invitation, Membership, Organization, Role
from .tenancy import OrganizationScopedRelatedField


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
        fields = ("id", "role", "organization")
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


class MemberUserSerializer(serializers.ModelSerializer):
    class Meta:
        model = get_user_model()
        fields = ("id", "username", "email", "first_name", "last_name")
        read_only_fields = fields


class MembershipSerializer(serializers.ModelSerializer):
    user = MemberUserSerializer(read_only=True)

    class Meta:
        model = Membership
        fields = ("id", "user", "role", "created_at")
        read_only_fields = ("id", "user", "created_at")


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
    """What any agency staff member may see about a client: no fees, no notes."""

    class Meta:
        model = Organization
        fields = ("id", "name", "slug", "industry", "status", "timezone", "created_at")
        read_only_fields = fields


class ClientProfileSerializer(serializers.ModelSerializer):
    """Agency owners/admins only. `account_manager` must be an active membership in the
    managing agency; the serializer context's "organization" is that agency."""

    organization = serializers.PrimaryKeyRelatedField(read_only=True)
    account_manager = OrganizationScopedRelatedField(
        queryset=Membership.objects.active(), allow_null=True, required=False,
    )

    class Meta:
        model = ClientProfile
        fields = ("organization", "account_manager", "primary_contact_name",
                  "primary_contact_email", "primary_contact_phone", "monthly_fee_cents",
                  "setup_fee_cents", "contract_start_date", "onboarding_checklist",
                  "internal_notes", "created_at", "updated_at")
        read_only_fields = ("organization", "created_at", "updated_at")

    def validate_onboarding_checklist(self, value):
        if not isinstance(value, dict):
            raise serializers.ValidationError("Expected an object of checklist items.")
        return value
