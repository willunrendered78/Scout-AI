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
