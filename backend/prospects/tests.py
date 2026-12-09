from django.test import TestCase

from .models import Prospect
# Create your tests here.
class ProspectModelsTests(TestCase):
    def build_prospect(self, **overrides):
        data = {
            "business_name": "Test Plumbing",
                "city": " Raleigh",      
        }
        data.update(**overides)
        return Prospect(**data)
    
    def test_valid_prospect_is_saved(self):
        prospect = self.build_prospect()
        prospect.full_clean()
        prospect.save()