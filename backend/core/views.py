import logging

from django.core.cache import cache
from django.db import connection
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

logger = logging.getLogger("scoutai.health")


class HealthCheck(APIView):
    """GET /api/health/ — liveness and dependency check for monitors and load balancers.

    Public, unthrottled and read-only. It reports only "ok" or "error" per check and
    never includes exception text, hostnames or configuration.
    """

    authentication_classes = []
    permission_classes = [AllowAny]
    throttle_classes = []

    def get(self, request):
        checks = {"database": "ok", "cache": "ok"}
        try:
            with connection.cursor() as cursor:
                cursor.execute("SELECT 1")
                cursor.fetchone()
        except Exception:
            logger.exception("Health check: database unavailable")
            checks["database"] = "error"
        try:
            cache.set("health-check", "ok", timeout=5)
            if cache.get("health-check") != "ok":
                raise RuntimeError("cache round trip failed")
        except Exception:
            logger.exception("Health check: cache unavailable")
            checks["cache"] = "error"

        healthy = all(value == "ok" for value in checks.values())
        return Response(
            {"status": "ok" if healthy else "error", "checks": checks},
            status=200 if healthy else 503,
            headers={"Cache-Control": "no-store"},
        )
