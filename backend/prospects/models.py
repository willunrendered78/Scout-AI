from django.db import models
from django.conf import settings
from django.utils import timezone

# Create your models here.
class Prospect(models.Model):
    business_name = models.CharField(max_length=100)
    city = models.CharField(max_length=50)
    website_url = models.URLField(blank=True, default="")
    contacted = models.BooleanField(default=False)
    notes = models.TextField(blank=True, default="")

    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
    )

    def __str__(self):
        return f"{self.business_name}"

    def toggle_contacted(self):
        self.contacted = not self.contacted
        self.save()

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
