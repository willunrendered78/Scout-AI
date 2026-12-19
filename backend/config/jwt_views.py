from django.conf import settings
from django.http import JsonResponse
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_protect, ensure_csrf_cookie
from django.views.decorators.http import require_GET
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle
from rest_framework.views import APIView
from rest_framework_simplejwt.exceptions import InvalidToken, TokenError
from rest_framework_simplejwt.serializers import (
    TokenObtainPairSerializer,
    TokenRefreshSerializer,
)
from rest_framework_simplejwt.settings import api_settings
from rest_framework_simplejwt.tokens import RefreshToken


@require_GET
@ensure_csrf_cookie
def jwt_csrf(request):
    return JsonResponse({"detail": "CSRF cookie set."}, headers={"Cache-Control": "no-store"})


class JWTAuthThrottle(AnonRateThrottle):
    scope = "jwt_auth"
    rate = "20/min"


def token_response(tokens):
    response = Response({"detail": "Authenticated."}, headers={"Cache-Control": "no-store"})
    for name, path, lifetime in (
        ("access", "/api/", api_settings.ACCESS_TOKEN_LIFETIME),
        ("refresh", "/api/auth/jwt/", api_settings.REFRESH_TOKEN_LIFETIME),
    ):
        if name in tokens:
            response.set_cookie(
                name, tokens[name], max_age=int(lifetime.total_seconds()),
                path=path, httponly=True, secure=not settings.DEBUG, samesite="Lax",
            )
    return response


@method_decorator(csrf_protect, name="dispatch")
class JWTAuthView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]
    throttle_classes = [JWTAuthThrottle]

    def get_authenticate_header(self, request):
        return "Bearer"


class JWTLogin(JWTAuthView):
    def post(self, request):
        serializer = TokenObtainPairSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return token_response(serializer.validated_data)


class JWTRefresh(JWTAuthView):
    def post(self, request):
        refresh = request.COOKIES.get("refresh")
        if not refresh:
            raise InvalidToken("Refresh cookie is missing.")
        serializer = TokenRefreshSerializer(data={"refresh": refresh})
        try:
            serializer.is_valid(raise_exception=True)
        except TokenError as exc:
            raise InvalidToken("Refresh token is invalid or expired.") from exc
        return token_response(serializer.validated_data)


class JWTLogout(JWTAuthView):
    def post(self, request):
        refresh = request.COOKIES.get("refresh")
        if refresh:
            try:
                RefreshToken(refresh).blacklist()
            except TokenError:
                pass  # Already expired or invalid. Still clear the browser cookies.
        response = Response(status=204, headers={"Cache-Control": "no-store"})
        response.delete_cookie("access", path="/api/", samesite="Lax")
        response.delete_cookie("refresh", path="/api/auth/jwt/", samesite="Lax")
        return response