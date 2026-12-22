# ScoutAI Architecture

_Last updated: 2026-12-21 (after B0 + B1)._

## System overview

```
Browser ── React 19 + Vite + Tailwind (frontend/)
   │        api/index.js chooses demoAdapter (fake data) or liveAdapter (Django)
   │        Auth: HttpOnly JWT cookies (access, refresh) + X-CSRFToken header
   ▼  same-origin /api  (Vite dev proxy → localhost:8001; reverse proxy in production)
Django 6.1 + DRF 3.18 (backend/)  — modular monolith
   ├─ config/         settings, cookie-JWT auth, JWT views, URL root, hermetic test runner
   ├─ core/           TimeStampedModel, AuditLog, OptionalPageNumberPagination, /api/health/
   ├─ organizations/  Organization, Membership, Invitation, ClientProfile, tenancy classes
   └─ prospects/      agency prospecting: prospects, website audits, outreach drafts
   │
   ├─ Postgres 18  (Compose service "db")
   └─ Redis 8      (Compose service "redis": cache + throttle counters)

External (server): Google PageSpeed, Anthropic Messages API (optional; template fallback)
External (browser): Google Maps JS + Places
```

## Request lifecycle (protected endpoint)

1. Browser sends cookies `access` (path `/api/`) and, for writes, header `X-CSRFToken`.
2. Django middleware (security, sessions, CSRF cookie handling, auth middleware).
3. URL routing (`config/urls.py` → `organizations/urls.py` / prospects views).
4. DRF `APIView.initial()`:
   1. **Authentication** — `CookieJWTAuthentication` validates the JWT, loads the user
      (rejects disabled accounts), enforces CSRF. Dev only: DRF `Token` header too.
   2. **Permissions** — `IsAuthenticated` by default; org endpoints use
      `OrganizationRolePermission` which loads the **active Membership from the database**
      (404 if none, 403 if role too low).
   3. **Throttling** — anon 30/min, user 120/min, invitation accept 10/min (cache-backed).
5. View → serializer validation → **services** (business rules + audit events) → ORM.
6. Response; optional pagination only when `?page=` / `?page_size=` is present.

## Multi-tenancy model

- A **tenant** is an `Organization` (`kind` = `agency` or `client`). Client orgs point to their
  agency via `managed_by`.
- A **Membership** (user, organization, role, is_active) is the only source of authorization.
  Roles rank `viewer < staff < admin < owner`.
- Organization comes from the URL (`/api/orgs/<org_id>/...`) — never from the body.
- `OrganizationScopedMixin` (in `organizations/tenancy.py`) resolves the membership, filters
  querysets by organization, sets the organization on create, and passes it to serializers.
- `OrganizationScopedRelatedField` restricts foreign keys in request bodies to the same
  organization.
- Agency staff reach client data only through **explicit memberships** in the client org.
  Agency-internal client data (`ClientProfile`) is addressed through the agency
  (`/api/orgs/<agency_id>/clients/<client_id>/profile/`) and requires agency owner/admin.
- Prospects remain per-user (`Prospect.owner`) until B2 adds an organization link.

## Layers inside an app

| Layer | File | Responsibility |
|---|---|---|
| Models | `models.py` | Data shape, database constraints, small invariants |
| Services | `services.py` | Business rules, transactions, audit events |
| Serializers | `serializers.py` | Input validation, output shape, scoped FKs |
| Views | `views.py` | HTTP ↔ services; choose roles; map errors to status codes |
| Tenancy | `organizations/tenancy.py` | Shared org scoping for every org-owned endpoint |

## Configuration

| Setting | Source | Default |
|---|---|---|
| Settings module | `DJANGO_SETTINGS_MODULE` | `config.settings` (dev); production uses `config.settings_production` |
| Database | `POSTGRES_DB/USER/PASSWORD/HOST/PORT` | host `db`, port `5432` |
| Cache | `REDIS_URL` | Compose dev sets `redis://redis:6379/0`; empty → in-process cache; tests always in-process |
| Throttles | `DJANGO_API_ANON_RATE`, `DJANGO_API_USER_RATE`, `DJANGO_INVITATION_ACCEPT_RATE` | 30/min, 120/min, 10/min |
| Invitations | `INVITATION_TTL_DAYS` | 7 |
| Logging | `DJANGO_LOG_LEVEL` | INFO (`scoutai.*` loggers) |
| Suri drafts | `SURI_DRAFT_PROVIDER` (`template`/`claude`), `ANTHROPIC_API_KEY` | template |
| Audits | `PAGESPEED_API_KEY` | unset → 503 "not configured" |

Production (`settings_production.py`) additionally requires `DJANGO_SECRET_KEY`,
`DJANGO_ALLOWED_HOSTS`, forces secure cookies/HTTPS, disables legacy token auth, and always uses Redis.

## Testing architecture

- `config/test_runner.HermeticTestRunner`: forces `SURI_DRAFT_PROVIDER=template`, removes
  `ANTHROPIC_API_KEY`/`PAGESPEED_API_KEY` from the environment, clears the cache before every test.
- Tests use the in-process cache and a fast password hasher (test-only).
- `organizations/tests/test_isolation.py` is the tenant isolation matrix: every org-scoped
  endpoint is listed once and checked against every isolation scenario.
- CI: `manage.py check`, `makemigrations --check`, Django tests, Vitest, Vite build.

## Planned components (not built yet)

`crm`, `communications`, `intelligence`, `integrations`, `billing` apps; provider interfaces with
mock implementations selected by environment variables (`SMS_PROVIDER=mock`, etc.); Celery workers
using the existing Redis. See [scoutai-v2-plan.md](scoutai-v2-plan.md).
