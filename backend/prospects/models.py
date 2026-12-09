from django.db import models

# Create your models here.
class Prospect(models.Model):
    business_name = models.CharField(max_length=100)
    city = models.CharField(max_length=50)
    contacted = models.BooleanField(default=False)
    
    def __str__(self):
        return f"{self.business_name}"
    
    def toggle_contacted(self):
        self.contacted = not self.contacted
        self.save()