from prospects.models import Prospect

oak_city = Prospect.objects.get(pk=1)
print(oak_city.contacted)


new_prospect = Prospect.objects.create(
    business_name="Apex Pipe Service",
    city="Apex",
)
print(new_prospect.contacted)