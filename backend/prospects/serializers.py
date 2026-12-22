from rest_framework import serializers
from .models import Prospect

class ProspectSerializer(serializers.ModelSerializer):
    class Meta:
        model = Prospect
        fields = (
            "id",
            "business_name",
            "city",
            "website_url",
            "contacted",
            "notes")

class DraftRequestSerializer(serializers.Serializer):
    finding_id = serializers.IntegerField(min_value=1)


# ---------------------------------------------------------------- B2 (org-scoped API)
# ProspectSerializer above is the legacy /api/prospects/ shape and must not change.

from organizations.models import AccessType, Industry, Membership  # noqa: E402
from organizations.serializers import display_name  # noqa: E402
from organizations.tenancy import OrganizationScopedRelatedField  # noqa: E402

from .models import ProspectActivity, ProspectStage, us_state_validator  # noqa: E402


class UpperCaseCharField(serializers.CharField):
    def to_internal_value(self, data):
        return super().to_internal_value(data).upper()


class ProspectDetailSerializer(serializers.ModelSerializer):
    """Full prospect record for /api/orgs/<agency>/prospects/.

    `stage` can be set on create; afterwards use the stage endpoint so every change is
    recorded in the activity history. Organization, owner and conversion fields are
    always set by the server.
    """

    latitude = serializers.DecimalField(max_digits=9, decimal_places=6, required=False, allow_null=True,
                                        coerce_to_string=False, min_value=-90, max_value=90)
    longitude = serializers.DecimalField(max_digits=9, decimal_places=6, required=False, allow_null=True,
                                         coerce_to_string=False, min_value=-180, max_value=180)
    stage_label = serializers.CharField(source="get_stage_display", read_only=True)
    owner = serializers.SerializerMethodField()
    state = UpperCaseCharField(max_length=2, required=False, allow_blank=True, validators=[us_state_validator])

    class Meta:
        model = Prospect
        fields = (
            "id", "organization", "owner", "business_name", "industry", "category",
            "contact_name", "phone", "email", "website_url", "street_address", "city", "state",
            "zip_code", "google_place_id", "latitude", "longitude", "stage", "stage_label",
            "stage_changed_at", "contacted", "next_follow_up_date", "estimated_monthly_value_cents",
            "notes", "converted_client", "converted_at", "created_at", "updated_at",
        )
        read_only_fields = (
            "id", "organization", "owner", "stage_label", "stage_changed_at", "contacted",
            "converted_client", "converted_at", "created_at", "updated_at",
        )

    def get_owner(self, prospect):
        return {"id": prospect.owner_id, "display_name": display_name(prospect.owner)}

    def validate_stage(self, value):
        if self.instance is not None and value != self.instance.stage:
            raise serializers.ValidationError("Use the stage endpoint to change the stage.")
        if self.instance is None and value == ProspectStage.WON:
            raise serializers.ValidationError("A prospect becomes Won by converting it to a client.")
        return value


class StageChangeSerializer(serializers.Serializer):
    stage = serializers.ChoiceField(choices=ProspectStage.choices)
    note = serializers.CharField(max_length=2000, required=False, allow_blank=True, default="")


class ActivitySerializer(serializers.ModelSerializer):
    actor = serializers.SerializerMethodField()
    kind_label = serializers.CharField(source="get_kind_display", read_only=True)

    class Meta:
        model = ProspectActivity
        fields = ("id", "kind", "kind_label", "from_stage", "to_stage", "note", "metadata", "actor", "created_at")
        read_only_fields = fields

    def get_actor(self, activity):
        if activity.actor is None:
            return None
        return {"id": activity.actor_id, "display_name": display_name(activity.actor)}


class NoteSerializer(serializers.Serializer):
    note = serializers.CharField(max_length=5000)


class ConvertSerializer(serializers.Serializer):
    monthly_fee_cents = serializers.IntegerField(min_value=0)
    industry = serializers.ChoiceField(choices=Industry.choices, required=False)
    client_name = serializers.CharField(max_length=200, required=False, allow_blank=True)
    contract_start_date = serializers.DateField(required=False, allow_null=True)
    account_manager = OrganizationScopedRelatedField(
        queryset=Membership.objects.active().filter(access_type=AccessType.DIRECT),
        required=False, allow_null=True,
    )



