# ScoutAI Architecture

_Last updated: 2026-12-22 (after B2 + F0)._

## System overview

```
Browser ── React 19 + Vite + Tailwind (frontend/)
   │        api/index.js chooses demoAdapter (fake data) or liveAdapter (Django)
   │        Auth: HttpOnly JWT cookies (access, refresh) + X-CSRFToken header
   ▼  same-origin /api  (Vite dev proxy → localhost:8001; reverse proxy in production)
Django 6.1 + DRF 3.18 (backend/)  — modular monolith
   ├─ config/         settings, cookie-JWT auth, JWT views, URL root, hermetic test runner
   ├─ core/           TimeStampedModel, AuditLog, pagination, /api/health/, deploy checks
   ├─ organizations/  Organization, Membership (direct | managed_service), Invitation,
   │                  ClientProfile, ServiceAgreement, tenancy classes, client management, MRR
   └─ prospects/      agency prospecting: prospects (org-scoped, owner-private), pipeline
                      stages, activity history, convert-to-client, audits, outreach drafts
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
- **Managed-service access (B2):** agency employees reach a client only through an explicit
  `access_type=managed_service` membership granted by an agency owner/admin. It never carries the
  `owner` role, can't be changed through the client's member endpoints, and stops granting access
  when the person leaves the agency or the relationship is terminated (enforced inside
  `Membership.objects.active()`, so every check in the system inherits it).
- **Authority layers:** platform administration (Django superusers in the admin site — no API
  shortcut), agency administration (agency owners/admins), client ownership (client direct owners).
- **Prospects** belong to an agency organization and are private to their owner
  (`Prospect.objects.visible_to(membership)` — the single place to add shared visibility later).
- **Money:** agreed fees live only in `ServiceAgreement`; projected MRR is computed in Django
  (`organizations.services.calculate_mrr`). Collected revenue is not tracked yet and never inferred.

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
- `organizations/tests/test_concurrency.py`: real parallel transactions (`TransactionTestCase` + threads)
  for last-owner protection, simultaneous invitation acceptance and concurrent invitations.
- `prospects/test_migrations.py`: data migrations run against historical schemas with synthetic rows.
- CI: `manage.py check`, `makemigrations --check`, Django tests, Vitest, Vite build.
- Deploy check `scoutai.W001` (`manage.py check --deploy`) until `DJANGO_NUM_PROXIES` is set.

## Frontend architecture (F0)

```
main.jsx → BrowserRouter → WorkspaceProvider → App
App: session gate (live) → OrganizationProvider → Routes inside Shell
  OrganizationProvider  GET /api/me/ → memberships, current org (remembered per user id)
  Shell                 role-aware nav, OrgSwitcher, <Outlet key={orgKey}/> (remount on switch)
  OrgGate               waits for /api/me/, checks org kind + minimum role → PermissionDenied
  AgencyToolGuard       original Scout tools; hidden only when a client org is selected
  pages/agency/*        Overview, Prospects, Prospect detail, Sales Pipeline, Clients, Client detail
  pages/client/*        Client home (foundation)
api/index.js            one switch: demoAdapter (fictional, in memory) | liveAdapter (Django)
```

- New screens use the API's snake_case shapes directly; `demoOrgs.js` returns the same shapes and
  computes its figures from its own fictional data.
- **Switching organizations** remounts every page (`orgKey`), so no component state or fetched
  data from the previous organization survives; the selected prospect is cleared. Only the chosen
  organization *id* is stored (localStorage key `scoutai.currentOrg.<userId>`).
- The original Scout Patrol/Audit/Outreach screens keep using the legacy endpoints and render even
  if `/api/me/` fails.
- The UI hides what a role can't use, but the server enforces everything again.

## Planned components (not built yet)

`crm`, `communications`, `intelligence`, `integrations`, `billing` apps; provider interfaces with
mock implementations selected by environment variables (`SMS_PROVIDER=mock`, etc.); Celery workers
using the existing Redis. See [scoutai-v2-plan.md](scoutai-v2-plan.md).
