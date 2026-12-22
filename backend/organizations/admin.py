from django.contrib import admin

from .models import ClientProfile, Invitation, Membership, Organization, ServiceAgreement


class MembershipInline(admin.TabularInline):
    model = Membership
    fk_name = "organization"
    extra = 0
    fields = ("user", "role", "access_type", "is_active", "revoked_at")
    readonly_fields = ("revoked_at",)
    raw_id_fields = ("user",)


@admin.register(Organization)
class OrganizationAdmin(admin.ModelAdmin):
    list_display = ("name", "kind", "industry", "status", "managed_by", "created_at")
    list_filter = ("kind", "industry", "status")
    search_fields = ("name", "slug")
    readonly_fields = ("created_at", "updated_at")
    inlines = [MembershipInline]


@admin.register(Membership)
class MembershipAdmin(admin.ModelAdmin):
    list_display = ("user", "organization", "role", "access_type", "is_active", "created_at")
    list_filter = ("role", "access_type", "is_active", "organization__kind")
    search_fields = ("user__username", "user__email", "organization__name")
    raw_id_fields = ("user", "organization", "invited_by", "revoked_by")


@admin.register(Invitation)
class InvitationAdmin(admin.ModelAdmin):
    list_display = ("email", "organization", "role", "status", "expires_at", "created_at")
    list_filter = ("role",)
    search_fields = ("email", "organization__name")
    # token_hash is not editable and never displayed.
    exclude = ("token_hash",)
    readonly_fields = ("accepted_at", "accepted_by", "revoked_at", "revoked_by", "created_at")

    def has_add_permission(self, request):
        # Create invitations through the API so a token is generated and audited.
        return False


@admin.register(ClientProfile)
class ClientProfileAdmin(admin.ModelAdmin):
    list_display = ("organization", "account_manager", "onboarding_status", "contract_start_date")
    raw_id_fields = ("organization", "account_manager")


@admin.register(ServiceAgreement)
class ServiceAgreementAdmin(admin.ModelAdmin):
    list_display = ("organization", "agency", "name", "monthly_fee_cents", "status", "start_date", "end_date")
    list_filter = ("status",)
    raw_id_fields = ("organization", "agency", "created_by")
