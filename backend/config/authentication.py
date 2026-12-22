from django.conf import settings
from rest_framework.authentication import SessionAuthentication, TokenAuthentication
from rest_framework.exceptions import AuthenticationFailed
from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import InvalidToken


class CookieJWTAuthentication(JWTAuthentication):
    def authenticate(self, request):
        raw_token = request.COOKIES.get("access")
        if not raw_token:
            return None

        validated_token = self.get_validated_token(raw_token)
        user = self.get_user(validated_token)
        SessionAuthentication().enforce_csrf(request)
        return user, validated_token


class OptionalCookieJWTAuthentication(CookieJWTAuthentication):
    """For public endpoints that behave differently when signed in (invitation accept).

    An expired or invalid access cookie (e.g. left over from another account) means
    "anonymous" here instead of a 401. CSRF failures for valid sessions still raise.
    """

    def authenticate(self, request):
        try:
            return super().authenticate(request)
        except (InvalidToken, AuthenticationFailed):
            return None


def api_authentication_classes():
    """Authentication for protected API views: HttpOnly cookie JWT (+ CSRF), plus the
    legacy DRF token in local development only (ENABLE_LEGACY_TOKEN_AUTH)."""
    classes = [CookieJWTAuthentication]
    if settings.ENABLE_LEGACY_TOKEN_AUTH:
        classes.append(TokenAuthentication)
    return classes
