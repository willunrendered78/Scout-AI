import json
import os
from urllib.parse import urlencode
from urllib.request import urlopen


def generate_outreach_draft(observation):
    draft = {
        "subject": "Quick question about your website",
        "body": f"Hi, I noticed this on your website {observation}."
    }

    return draft

def run_mobile_audit(url):
    endpoint = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed"
    params = urlencode({
        "url": url,
        "strategy": "mobile",
        "category": "performance",
        "key": os.environ["PAGESPEED_API_KEY"],
    })

    with urlopen(f"{endpoint}?{params}", timeout=90) as response:
        data = json.load(response)
    lighthouse = data.get("lighthouseResult", {})

    raw_score = lighthouse.get("categories", {}).get("performance", {}).get("score")
    if raw_score is None:
        raise ValueError("PageSpeed did not return a performance score.")
    performance_score = round(raw_score * 100)
    lcp = lighthouse.get("audits", {}).get("largest-contentful-paint", {}).get("displayValue")
    return {"performance_score": performance_score, "lcp": lcp}
