# Progress Log

Read this first when resuming work. Then [scoutai-v2-plan.md](scoutai-v2-plan.md) for scope and
[decisions.md](decisions.md) for why things are the way they are.

## Current state (2026-12-21)

- Branch: `feature/scoutai-commercial-platform` (from `ba3f213`). **Changes for B0 + B1 are
  uncommitted** in the working tree until the owner reviews them.
- Milestones complete: **B0, B1**. Next: **B2** — waiting for owner authorization.
- Local dev database (`scout-ai_scout_pgdata` volume) has migrations `organizations.0001` and
  `core.0001` applied. No synthetic data seeded yet (run `seed_dev_data` yourself; see below).
- Test status: backend 114/114 ✅ · frontend 84/84 ✅ · Vite build ✅ · `check` ✅ ·
  `makemigrations --check` ✅.

## Baseline before B0 (2026-12-21)

- Backend: 20 tests. With the template provider: 20/20 pass. **With the developer's local `.env`
  (`SURI_DRAFT_PROVIDER=claude`), 1 failure**: `prospects.tests.ProspectModelsTests.
  test_draft_creation_checks_prospect_and_finding` made a real Claude API call and asserted the
  template wording. CI was unaffected (it forces `template`). Fixed by the hermetic test runner
  (ADR-009); the test itself was not changed and now passes under any `.env`.
- Frontend: 81/81 pass.

## B0 — Foundations ✅ (2026-12-21)

- `.env.example` and `backend/.env.example` documented (were empty).
- `POSTGRES_HOST`/`POSTGRES_PORT` configurable (default `db`/`5432`).
- `DJANGO_SECRET_KEY` read from env in development too (insecure fallback kept for dev only).
- Dev cache: Redis via `REDIS_URL` (Compose sets it; backend now depends on the `redis` service);
  in-process fallback; tests always in-process.
- Throttling now active in development too (same rates as production); production inherits
  `REST_FRAMEWORK` from base settings. Optional `DJANGO_NUM_PROXIES`.
- Secure-by-default DRF: `IsAuthenticated` + cookie-JWT auth as defaults.
- `GET /api/health/` (database + cache, no details, no auth, no throttle).
- Logging config (`scoutai.*` loggers, `DJANGO_LOG_LEVEL`), quiet during tests.
- Opt-in pagination (`core.pagination.OptionalPageNumberPagination`) on `/api/prospects/` (plain
  list unchanged) + frontend test for both shapes.
- Hermetic test runner; test-only fast password hasher.
- CI: `manage.py check` and `makemigrations --check` steps added.

## B1 — Organizations & multi-tenancy ✅ (2026-12-21)

- Apps `core` (TimeStampedModel, AuditLog) and `organizations` (Organization, Membership,
  Invitation, ClientProfile) with database constraints.
- `organizations/tenancy.py`: `get_active_membership`, `OrganizationRolePermission`,
  `OrganizationScopedMixin`, `OrganizationScopedRelatedField`.
- `organizations/services.py`: client/agency creation, role change, revocation, invitations
  (create/revoke/accept) with org-row locking and audit events.
- Endpoints: `/api/me/`, `/api/orgs/<id>/`, members, invitations, invitation accept, agency
  clients, client profile — see [api-reference.md](api-reference.md).
- Django admin for all new models (audit log read-only; invitations not creatable in admin).
- `seed_dev_data` management command (DEBUG only, synthetic data).
- Tests: isolation matrix, cross-org objects and relationships, role escalation, revocation with a
  live JWT, invitation lifecycle (expiry, reuse, revocation, inviter authority, email binding, CSRF,
  throttling, stale cookie), client-profile confidentiality, constraints, seed command.
- Independent code review performed; fixes applied: org-row lock to prevent the last-owner race and
  stale actors; stale access cookie treated as anonymous on invitation accept; re-invite can't cancel
  a higher-role invitation; concurrent invites serialized.

## Open questions for the owner

1. Agency users who create a client become that client's **owner** (managed service). A client
   owner could therefore revoke the agency user, and client members see that agency user's email in
   the member list. Keep, or give agency users a distinct role/visibility? (Decide before B2's
   convert-to-client flow.)
2. Viewers can see teammates' emails in the member list. Acceptable?
3. Admins can demote/revoke peer admins (only owners are protected). Acceptable?
4. Production: set `DJANGO_NUM_PROXIES=1` once the reverse-proxy setup is confirmed.

## Next: B2 (not started — needs authorization)

Prospect ↔ organization link with data migration (personal agency per existing owner), prospect
detail/PATCH/stage/activity, convert-prospect-to-client, agency client creation API, frontend F0
(`/api/me/`-driven organization context).

## How to resume

```bash
docker compose up -d --wait db redis
docker compose run --rm --no-deps backend python manage.py test
cd frontend && npm test && npm run build
```
