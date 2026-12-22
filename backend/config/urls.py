"""
URL configuration for config project.

The `urlpatterns` list routes URLs to views. For more information please see:
    https://docs.djangoproject.com/en/6.1/topics/http/urls/
Examples:
Function views
    1. Add an import:  from my_app import views
    2. Add a URL to urlpatterns:  path('', views.home, name='home')
Class-based views
    1. Add an import:  from other_app.views import Home
    2. Add a URL to urlpatterns:  path('', Home.as_view(), name='home')
Including another URLconf
    1. Import the include() function: from django.urls import include, path
    2. Add a URL to urlpatterns:  path('blog/', include('blog.urls'))
"""
from django.contrib import admin
from django.urls import include, path
from django.conf import settings
from prospects.views import ProspectList, ProspectDetail, ProspectDraftCreate, ProspectAuditCreate
from rest_framework.authtoken.views import obtain_auth_token
from .jwt_views import JWTLogin, JWTLogout, JWTRefresh, jwt_csrf
from core.views import HealthCheck


urlpatterns = [
    path('admin/', admin.site.urls),
    path('api/prospects/', ProspectList.as_view(), name="Prospect-list"),
    path('api/prospects/<int:prospect_id>/', ProspectDetail.as_view(), name="prospect-detail"),
    path('api/prospects/<int:prospect_id>/drafts/', ProspectDraftCreate.as_view(), name="prospect-draft-create"),
    path("api/prospects/<int:prospect_id>/audit/", ProspectAuditCreate.as_view(), name="prospect-audit"),
    path("api/auth/jwt/csrf/", jwt_csrf),
    path("api/auth/jwt/login/", JWTLogin.as_view()),
    path("api/auth/jwt/refresh/", JWTRefresh.as_view()),
    path("api/auth/jwt/logout/", JWTLogout.as_view()),
    path("api/health/", HealthCheck.as_view(), name="health"),
    path("api/", include("organizations.urls")),
    path("api/", include("prospects.urls")),
]

if settings.ENABLE_LEGACY_TOKEN_AUTH:
    urlpatterns.append(
        path("api/auth/token/", obtain_auth_token, name="api-token-auth")
    )
