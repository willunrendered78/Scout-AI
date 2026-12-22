# API Reference

_Last updated: 2026-12-22 (after B2 + F0)._ All paths are same-origin under `/api/`.

## Conventions

- **Authentication:** HttpOnly cookie `access` (JWT) set by `/api/auth/jwt/login/`. Unsafe methods
  (POST/PATCH/DELETE) require header `X-CSRFToken` with the `csrftoken` cookie value. Local
  development also accepts `Authorization: Token <key>` (legacy; disabled in production).
- **Default:** every endpoint requires authentication unless listed as public.
- **Errors:** `{"detail": "..."}`; invitation errors add `"code"`. 401 = not signed in;
  403 = member but role too low (or CSRF failure); 404 = not found **or not a member** (existence
  is never revealed to outsiders); 409 = conflicts with current state; 429 = throttled.
- **Pagination (opt-in, backwards compatible):** lists marked _paginatable_ return a plain JSON
  array by default. Add `?page=N` and/or `?page_size=N` (max 100, default 50) to receive
  `{"count", "next", "previous", "results"}`.
- **Throttles:** anonymous 30/min, signed-in 120/min, JWT auth 20/min, invitation accept 10/min.
- **Roles:** `viewer < staff < admin < owner`. "admin+" = admin or owner.
- **Access types:** `direct` (ordinary member) or `managed_service` (agency employee explicitly
  authorized inside a client organization; never `owner`).
- **Money:** always integer **cents** (`*_cents`).

## Public

| Method | Path | Description |
|---|---|---|
| GET | `/api/health/` | `{"status":"ok","checks":{"database":"ok","cache":"ok"}}`; 503 with `"error"` values if a dependency is down. |
| GET | `/api/auth/jwt/csrf/` | Sets the `csrftoken` cookie. |
| POST | `/api/auth/jwt/login/` | `{username, password}` → sets `access`/`refresh` cookies. |
| POST | `/api/auth/jwt/refresh/` | Rotates cookies using the `refresh` cookie. |
| POST | `/api/auth/jwt/logout/` | Blacklists refresh token, clears cookies (204). |
| POST | `/api/auth/token/` | Dev only (legacy DRF token). |
| POST | `/api/invitations/accept/` | See Invitations. CSRF-protected; anonymous allowed. |

## Current user — `GET /api/me/`

```json
{ "id": 7, "username": "dev_agency_owner", "email": "…", "first_name": "Avery", "last_name": "Synthetic",
  "memberships": [
    {"id": 3, "role": "owner", "access_type": "direct",
     "organization": {"id": 2, "name": "ScoutAI Dev Agency (synthetic)", "slug": "…", "kind": "agency",
                      "industry": "other", "status": "active", "timezone": "America/New_York"}},
    {"id": 9, "role": "admin", "access_type": "managed_service", "organization": {"id": 3, "kind": "client", "…": "…"}}
  ] }
```
Only memberships that grant access **right now** appear (managed-service access disappears when the
agency relationship ends or the person leaves the agency).

## Any organization — `/api/orgs/<org_id>/…`

| Method | Path | Min role | Notes |
|---|---|---|---|
| GET | `/` | viewer | id, name, slug, kind, industry, status, timezone, managed_by |
| PATCH | `/` | admin | Writable: `name`, `industry`, `timezone`. Audited. |
| GET | `/members/` | viewer | _paginatable_. `{id, user{id, display_name[, username, email]}, role, access_type, created_at}` — **username/email only for admin+** |
| GET | `/members/<membership_id>/` | viewer | same shape |
| PATCH | `/members/<membership_id>/` | admin | `{"role"}`. Owners manage anyone; **admins only staff/viewers and may assign only staff/viewer**. Nobody changes their own role. Managed-service access → 403. Last owner protected. Audited. |
| POST | `/members/<membership_id>/revoke/` | admin | 204, effective on the member's next request. Same rules. |
| GET | `/invitations/` | admin | _paginatable_; never includes tokens |
| POST | `/invitations/` | admin | `{email, role}`; admins may invite staff/viewer, owners any role (managed-service admins never `owner`). Returns `token` + `accept_path` once. Re-inviting revokes the previous open invite (403 if that one is for a role you couldn't issue). |
| POST | `/invitations/<id>/revoke/` | admin | 204; 400 `not_pending` |

## Agency — `/api/orgs/<agency_id>/…` (client organizations in the URL → 404)

### Overview, pipeline and prospects

Prospects are **private to their owner** (`Prospect.objects.visible_to`): every member sees only
the prospects they own, including admins and owners.

| Method | Path | Min role | Notes |
|---|---|---|---|
| GET | `/overview/` | staff | See "Agency overview" below |
| GET | `/pipeline/` | viewer | `{scope:"own", stages:[{stage, label, count, estimated_monthly_value_cents}]}` — all 11 stages |
| GET | `/prospects/` | viewer | _paginatable_; filters `?stage=`, `?industry=`, `?search=` (name/city/contact) |
| POST | `/prospects/` | staff | create; `organization`/`owner` set by server; can't start as `won` (Won comes from conversion) |
| GET | `/prospects/<id>/` | viewer | full record |
| PATCH | `/prospects/<id>/` | staff | any editable field except `stage` (400 — use the stage endpoint) |
| DELETE | `/prospects/<id>/` | staff | 204; **409 if converted** (kept for the record) |
| POST | `/prospects/<id>/stage/` | staff | `{stage, note?}` → records `stage_changed`; 409 for converted prospects unless `won` |
| GET | `/prospects/<id>/activities/` | viewer | newest first (max 200) |
| POST | `/prospects/<id>/activities/` | staff | `{note}` |
| POST | `/prospects/<id>/convert/` | admin | see "Convert to client" |

**Prospect fields:** `id, organization, owner{id, display_name}, business_name, industry`
(`hvac|plumbing|legal|other`), `category, contact_name, phone, email, website_url, street_address,
city, state` (2 letters, upper-cased), `zip_code` (`12345` or `12345-6789`), `google_place_id,
latitude` (−90..90, number), `longitude` (−180..180), `stage, stage_label, stage_changed_at,
contacted` (read-only; set when a contacted stage is reached, never cleared automatically),
`next_follow_up_date, estimated_monthly_value_cents, notes, converted_client, converted_at,
created_at, updated_at`.

**Stages (in order):** `new` New Prospect · `researched` · `audited` · `outreach_drafted` ·
`contacted` · `follow_up_required` · `discovery_call_scheduled` · `proposal_sent` · `negotiating` ·
`won` · `lost`. Any stage may follow any other. Running a website audit or drafting outreach through
the original endpoints moves a prospect *forward* to Audited / Outreach Drafted (never backwards).

**Agency overview** (`/overview/`):
```json
{ "prospects": {"scope": "own", "total": 14, "contacted": 8, "discovery_calls_scheduled": 1,
                "proposals_outstanding": 2, "converted": 2, "conversion_rate": 0.1429},
  "clients": {"active": 3, "onboarding": 1, "paused": 0, "cancelled": 0},
  "revenue": {"as_of": "2026-12-22", "projected_mrr_cents": 229700, "counting_agreements": 3,
              "counting_clients": 3, "scheduled_mrr_cents": 120000,
              "collected_revenue_cents": null, "collected_revenue_note": "Payment collection is not tracked yet."},
  "definitions": {"…": "…"} }
```
`revenue` is `null` for staff. `conversion_rate` is `null` when there are no prospects.
Definitions: contacted = reached Contacted or later at any time; proposals outstanding = currently
Proposal Sent or Negotiating; conversion = converted ÷ all (own prospects).

### Convert to client — `POST /prospects/<id>/convert/` (agency owners/admins)

Body: `{monthly_fee_cents (required, ≥0), industry?, client_name?, contract_start_date?, account_manager?}`
(`account_manager` = an active **direct** membership id in this agency). In one transaction:
creates the client organization (status `onboarding`), ClientProfile (contact details copied from
the prospect, default onboarding checklist), managed-service **admin** access for the converting
user, an active ServiceAgreement for the fee, links `prospect.converted_client`, sets `converted_at`
and stage `won`, writes activity and an audit entry. Returns `{client_id, prospect}` (201). Second
attempt → 409. **Sends nothing.**

### Clients

| Method | Path | Min role | Notes |
|---|---|---|---|
| GET | `/clients/` | staff | _paginatable_, `?status=`. Staff: `id, name, slug, industry, status, timezone, onboarding_status, account_manager{membership_id, display_name}, managed_service_active, source_prospect_id, created_at`. Admin+: also `current_monthly_fee_cents`. |
| POST | `/clients/` | admin | create directly: `{name, industry, website_url?, primary_contact_name/email/phone?, account_manager?, contract_start_date?, internal_notes?, monthly_fee_cents?}` (fee creates an agreement). Sends nothing. |
| GET | `/clients/<client_id>/` | staff | staff: summary (`source_prospect_id` only for the prospect's owner); admin+: adds `profile{primary_contact_*, website_url, contract_start_date, onboarding_status, onboarding_checklist[{key,label,done}], internal_notes}`, `agreements[]`, `converted_at`, `managed_service_ended_at` |
| PATCH | `/clients/<client_id>/` | admin | `name, industry, status` (`onboarding|active|paused|cancelled`), contact fields, `website_url, account_manager, onboarding_status, contract_start_date, internal_notes, onboarding_checklist`. Cancelling ends active agreements. After managed-service termination the status can't change (409). Audited (field names only). |
| GET/PATCH | `/clients/<client_id>/profile/` | admin | B1 profile endpoint (still supported); fee is read-only `current_monthly_fee_cents` |
| GET | `/clients/<client_id>/agreements/` | admin | ServiceAgreements |
| POST | `/clients/<client_id>/agreements/` | admin | `{monthly_fee_cents, start_date, setup_fee_cents?, name?, notes?}`; 409 for cancelled clients |
| POST | `/clients/<client_id>/agreements/<id>/end/` | admin | `{end_date?}` (default today); 409 if already ended or before start |
| GET | `/clients/<client_id>/access/` | admin | managed-service memberships (incl. revoked, with `is_active`, `revoked_at`) |
| POST | `/clients/<client_id>/access/` | admin | `{agency_member: <agency membership id>, role: admin|staff|viewer}` — granting admin-level access (even to yourself) or changing someone who has it is **agency-owner-only**; 409 after termination |
| POST | `/clients/<client_id>/access/<membership_id>/revoke/` | admin | managed-service access only (409 for direct members); removing admin access is owner-only |
| POST | `/clients/<client_id>/invitations/` | admin | invite one of the **client's own** people; becomes a direct member on acceptance. Agency admins may invite admin/staff/viewer; **only agency owners may invite the client's `owner`**. Emails of agency members are refused (409) and agency members can't accept (they get managed-service access instead). Link returned once; nothing sent. Dies if the inviter loses authority or the relationship ends. |
| POST | `/clients/<client_id>/terminate/` | **owner** | `{confirm_name: "<exact client name>", reason?}` — ends the managed service (see below) |
| GET | `/revenue/` | admin | projected MRR (same object as `overview.revenue`) |

**Projected MRR rule:** sum of `monthly_fee_cents` over agreements with `status = active`,
`start_date ≤ today`, `end_date` empty or ≥ today, whose client is `onboarding` or `active`, still
managed by this agency, and whose managed service has not been terminated. Future-dated active agreements are reported separately as
`scheduled_mrr_cents`. **Collected revenue is never inferred** — it is `null` until billing exists.

## Client organization — `/api/orgs/<client_id>/…`

| Method | Path | Min role | Notes |
|---|---|---|---|
| GET | `/managed-service/` | viewer | `{agency{id,name}|null, active, ended_at, members[]}` — who has managed-service access (no hidden access) |
| POST | `/managed-service/terminate/` | **direct owner** | `{confirm_name, reason?}` |

**Managed-service termination** (either side): revokes every managed-service membership, ends active
agreements, sets status `cancelled`, records `managed_service_ended_at/by/reason`, audits
`managed_service.terminated` with `initiated_by`. Irreversible through the API; afterwards access
cannot be re-granted (409) and old rows no longer grant access.

## Invitations — `POST /api/invitations/accept/`

| Caller | Body | Result |
|---|---|---|
| Signed in, email matches invite | `{"token"}` | 201 `{id, role, access_type, organization}` |
| Not signed in, new person | `{"token", "username", "password"}` | 201; account created with the invited email |

400 `code`s: `invalid` (unknown/expired/revoked/used, or inviter no longer authorized —
indistinguishable on purpose), `email_mismatch`, `sign_in_required`, `account_required`,
`username_taken`, `already_member`; weak password → `{"password": [...]}`. A stale access cookie is
treated as anonymous. The frontend should read the token from the URL fragment.

## Prospects — original endpoints (response shapes unchanged)

Scope: prospects you own **in agencies where you are still an active direct member**.

| Method | Path | Notes |
|---|---|---|
| GET | `/api/prospects/` | `[{id, business_name, city, website_url, contacted, notes}]`, ordered by id; _paginatable_ |
| POST | `/api/prospects/` | `{business_name, city, website_url?, notes?}`. Agency resolved automatically: your single agency; a personal agency if you have no memberships at all; **400 if you belong to several agencies or only to client organizations** (use the org-scoped endpoint). |
| DELETE | `/api/prospects/<id>/` | 204; 409 if converted |
| GET/POST | `/api/prospects/<id>/audit/` | latest finding / run PageSpeed audit (also logs activity, advances to Audited) |
| POST | `/api/prospects/<id>/drafts/` | `{finding_id}` → draft (logs activity, advances to Outreach Drafted). Nothing is sent. |
