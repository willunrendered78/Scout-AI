"""Deployment checks (run with `python manage.py check --deploy`)."""
from django.conf import settings
from django.core.checks import Tags, Warning, register


@register(Tags.security, deploy=True)
def trusted_proxy_count_configured(app_configs, **kwargs):
    """PRODUCTION BLOCKER: throttles and audit IPs need the real client address.

    DRF identifies clients by IP. With NUM_PROXIES unset it trusts the entire
    X-Forwarded-For header, which any client can forge to dodge rate limits. The correct
    value depends on the production reverse-proxy chain, so it must be set deliberately
    (DJANGO_NUM_PROXIES) — never guessed.
    """
    if settings.REST_FRAMEWORK.get("NUM_PROXIES") is None:
        return [Warning(
            "DJANGO_NUM_PROXIES is not set, so rate limits trust client-supplied X-Forwarded-For headers.",
            hint="Confirm how many reverse proxies sit in front of Django in production and set "
                 "DJANGO_NUM_PROXIES to that number. See docs/progress.md (production blockers).",
            id="scoutai.W001",
        )]
    return []
