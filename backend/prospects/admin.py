from django.contrib import admin

from .models import Prospect, ProspectActivity

admin.site.register(Prospect)


@admin.register(ProspectActivity)
class ProspectActivityAdmin(admin.ModelAdmin):
    list_display = ("prospect", "kind", "from_stage", "to_stage", "actor", "created_at")
    list_filter = ("kind",)
    raw_id_fields = ("prospect", "organization", "actor")
