# Progress Log

Read this first when resuming work. Then [scoutai-v2-plan.md](scoutai-v2-plan.md) for scope and
[decisions.md](decisions.md) for why things are the way they are.

## Current state (2026-12-22, end of day)

- Branch: `feature/scoutai-commercial-platform`, pushed to GitHub (`origin`). Commits:
  `8d92b2a` (B0 + B1) and the B2 + F0 commit on top of it. Not merged; no pull request; not deployed.
- Milestones complete: **B0, B1, B2, F0**.
- **Next priority: AWS staging deployment** (see "Next steps"). Then **B3** (client CRM) and **F1**.
- Local dev database: all migrations applied (organizations 0001–0004, core 0001, prospects
  0001–0010). The pre-existing 10 prospects of the original local user were assigned to a personal
  agency. Synthetic demo data is seeded (`seed_dev_data`); the synthetic users' password was random and
  unrecorded, so **run `seed_dev_data` yourself to set a password you know** (it resets them).
- Backup taken before B2 migrations: `~/scoutai-dev-backups/scoutai-dev-before-b2-*.dump`
  (`pg_restore` format; outside the repository).
- Tests: backend **192/192** ✅ · frontend **100/100** ✅ · Vite build ✅ · `check` ✅ ·
  `makemigrations --check` ✅ · `check --deploy` reports the expected `scoutai.W001`.

## Current architecture (summary — details in architecture.md)

- Django 6.1 + DRF modular monolith: `core` (audit log, health, pagination, deploy checks),
  `organizations` (tenancy, memberships incl. managed-service access, invitations, client
  management, service agreements, MRR), `prospects` (org-scoped owner-private pipeline, activity,
  conversion, audits, drafts). Postgres 18, Redis 8 (cache + throttles). Cookie JWT + CSRF.
- React 19 + Vite: `OrganizationProvider` (`/api/me/`), role-aware shell with organization switcher,
  agency screens (Overview, Prospects, Pipeline, Clients), client home, original Scout tools;
  demo and live adapters.
- Tenant isolation enforced by URL-scoped organization + active membership on every request,
  covered by the isolation matrix, concurrency, migration and mutation-checked tests.

## ⚠️ Production deployment blockers

1. **Trusted proxy count not configured.** Set `DJANGO_NUM_PROXIES` to the real number of reverse
   proxies in front of Django (do not guess). Until then, rate limits trust client-supplied
   `X-Forwarded-For` headers and audit IPs are the proxy's. `manage.py check --deploy` warns
   `scoutai.W001`. (Owner decision 2026-12-22: document, don't assume.)
2. **Back up production before applying B2 migrations** (`pg_dump`). prospects 0010 will stop if any
   production prospect owner belongs to several agencies or only to client organizations; resolve
   with `manage.py assign_prospect_organization` (see docs/database-schema.md).
3. Production has never had B1/B2 applied; deploy only after review and a staging run.

## Baselines

- Before B0: backend 20 tests (1 environment-dependent failure that made a real Claude call — fixed
  by the hermetic runner); frontend 81.
- Before B2: backend 114 ✅, frontend 84 ✅.

## B0 — Foundations ✅ (2026-12-21) · B1 — Organizations & multi-tenancy ✅ (2026-12-21)

See git commit `8d92b2a` and earlier sections of docs/decisions.md (ADR-001…016).

## B2 — Prospect and client management ✅ (2026-12-22)

**Owner decisions implemented**
- Managed-service access model (ADR-017): explicit per-client agency access, never client
  ownership, invisible-to-nobody, separate audited termination (client direct owner or agency owner).
- Member emails/usernames only for owners/admins (ADR-019).
- Owners manage admins; admins manage staff/viewers only (ADR-018).
- Concurrency tests: last-owner protection (revoke and demote races), simultaneous invitation
  acceptance, concurrent invitations (`organizations/tests/test_concurrency.py`).
- Proxy configuration documented as a production blocker + deploy check (ADR-025).

**Prospects**
- Organization link with reversible data migration (never guesses; 0010 refuses until resolved;
  `assign_prospect_organization` command). Ownership preserved; prospects stay owner-private.
- New fields: category, contact name, phone, email, street address, state, ZIP, Google Place ID,
  latitude/longitude, created/updated timestamps, next follow-up, estimated monthly value, industry.
  Existing fields reused (business_name, city, website_url, notes, contacted).
- 11-stage pipeline, stage endpoint, activity history (created/updated/stage/note/audit/draft/
  converted); audits and drafts advance stages forward automatically.
- Org-scoped API (`/api/orgs/<agency>/prospects/…`, `/pipeline/`, `/overview/`); legacy
  `/api/prospects/` shapes unchanged.

**Convert to client** — atomic, admin+, duplicate-proof, preserves the prospect and research,
records conversion date, fee (agreement), industry, account manager, onboarding checklist, managed
access and audit; sends nothing.

**Client management** — create/list/detail/update, agreements (create/end), managed access
(grant/revoke), agency-issued client invitations, termination, projected MRR (agency-only, separate
from collected revenue, which is not tracked). Client statuses: onboarding/active/paused/cancelled.

**Demonstration data** — `seed_dev_data`: one synthetic agency, 13 prospects across HVAC/plumbing/legal
and 10 stages, two active HVAC clients (converted from prospects), one active plumbing client, one
onboarding law firm with a future-dated agreement, client users, managed access for staff.
Idempotent; upgrades the B1 seed in place.

**Reviews** — independent review found 4 blocking issues (admin self-grant of client admin; agency
path to direct client ownership; MRR/agreements for terminated clients; client access restored when
re-added to the agency) and 7 smaller ones; all fixed with regression tests, then 8 protections were
mutation-tested (ADR-026).

**Requirement-driven test changes (not weakening):** three B1 tests now expect the stricter admin rule;
five fee tests now read fees from service agreements; one migration fixture now matches real B1 data.

## F0 — Frontend organization integration ✅ (2026-12-22)

- `OrganizationProvider` (`/api/me/`), organization switcher, role-aware navigation, `OrgGate` and
  permission-denied states, authenticated loading state, remount-on-switch isolation, per-user
  remembered organization.
- Agency screens: Overview (verified metrics only), Prospects (filters + add), Prospect detail
  (edit, stage, activity, notes, convert), Sales Pipeline (11-column board), Clients, Client detail
  (profile, agreements, checklist). Client workspace foundation (managed-service transparency).
- Scout Patrol / Audit / Outreach unchanged and still available (also if `/api/me/` fails).
- Demo mode supports the new screens with fictional, self-consistent data.

## Open questions for the owner

1. Should demoting an agency member (e.g. admin → viewer) also reduce their managed-service roles in
   clients? Today client access is a separate explicit grant and is only revoked when they leave the
   agency or an owner/admin revokes it.
2. Should agency owners be able to *reactivate* a terminated managed service (new consent flow), or is
   termination permanent? Currently permanent through the API.
3. Should the session check move from `/api/prospects/` to `/api/me/` (saves one request; touches
   existing session tests)?

## Outstanding technical debt

- No UI yet for: creating clients directly, editing agreements, granting/revoking managed access,
  agency-issued client invitations, the accept-invitation page.
- Scout Patrol uses the legacy endpoint (users in several agencies see all their prospects there).
- Session check still uses `/api/prospects/` instead of `/api/me/`; roles shown in the UI refresh only
  on reload (the server always enforces current roles).
- Duplicate demo/live audit pages; Claude called via raw HTTP pinned to Haiku 4.5 (B5 moves to the
  `anthropic` SDK with env-configured models).
- PageSpeed audits run synchronously (Celery later).
- `backend/db.sqlite3` (empty) and `backend/practice.py` still tracked.
- Open questions above.

## Next steps

1. **AWS staging deployment (next priority, needs explicit authorization).** Stand up a staging
   environment separate from production; confirm the reverse-proxy chain and set
   `DJANGO_NUM_PROXIES`; run `check --deploy`; apply migrations on a copy of production data and
   resolve any `assign_prospect_organization` cases; smoke-test login, organization switching and
   conversion. No production changes until staging passes.
2. **B3 — Client CRM:** contacts, leads, opportunities (`kind` estimate/consultation/retainer;
   distinct revenue states per ADR-015), appointments, notes, CSV import.
3. **F1 — Frontend:** the missing agency forms listed above, accept-invitation page, then the client
   workspace screens for B3 data.

## How to resume tomorrow

```bash
cd ~/Developer/scout-ai
git checkout feature/scoutai-commercial-platform && git pull   # stay on the feature branch
docker compose up -d --wait db redis backend
docker compose run --rm --no-deps backend python manage.py migrate   # local dev DB only
docker compose run --rm backend python manage.py seed_dev_data      # sets your synthetic-user password
docker compose run --rm --no-deps backend python manage.py test     # expect 192 passing
cd frontend && npm test && npm run build                            # expect 100 passing
VITE_DATA_MODE=live npm run dev                                     # http://localhost:5173
```
Then read this file, `decisions.md` (ADR-017 onwards) and `scoutai-v2-plan.md`.
