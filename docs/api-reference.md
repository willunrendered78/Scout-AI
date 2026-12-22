# API Reference

_Last updated: 2026-12-21 (after B1)._ All paths are same-origin under `/api/`.

## Conventions

- **Authentication:** HttpOnly cookie `access` (JWT) set by `/api/auth/jwt/login/`. Unsafe methods
  (POST/PATCH/DELETE) require header `X-CSRFToken` with the `csrftoken` cookie value. Local
  development also accepts `Authorization: Token <key>` (legacy; disabled in production).
- **Default:** every endpoint requires authentication unless listed as public.
- **Errors:** `{"detail": "..."}`; invitation errors add `"code"`. 401 = not signed in;
  403 = member but role too low (or CSRF failure); 404 = not found **or not a member** (existence
  is never revealed to outsiders); 429 = throttled.
- **Pagination (opt-in, backwards compatible):** list endpoints marked _paginatable_ return a plain
  JSON array by default. Add `?page=N` and/or `?page_size=N` (max 100, default 50) to receive
  `{"count", "next", "previous", "results"}`.
- **Throttles:** anonymous 30/min, signed-in 120/min, JWT auth 20/min, invitation accept 10/min.
- **Roles:** `viewer < staff < admin < owner`. "admin+" means admin or owner.

## Public

| Method | Path | Description |
|---|---|---|
| GET | `/api/health/` | `{"status":"ok","checks":{"database":"ok","cache":"ok"}}`, 503 with `"error"` values if a dependency is down. No auth, no throttle, no details. |
| GET | `/api/auth/jwt/csrf/` | Sets the `csrftoken` cookie. |
| POST | `/api/auth/jwt/login/` | `{username, password}` → sets `access`/`refresh` cookies. |
| POST | `/api/auth/jwt/refresh/` | Rotates cookies using the `refresh` cookie. |
| POST | `/api/auth/jwt/logout/` | Blacklists refresh token, clears cookies (204). |
| POST | `/api/auth/token/` | Dev only (legacy DRF token). |
| POST | `/api/invitations/accept/` | See Invitations. CSRF-protected; anonymous allowed. |

## Current user

### `GET /api/me/`
```json
{
  "id": 7, "username": "dev_agency_owner", "email": "dev_agency_owner@example.test",
  "first_name": "", "last_name": "",
  "memberships": [
    {"id": 3, "role": "owner",
     "organization": {"id": 1, "name": "ScoutAI Dev Agency", "slug": "scoutai-dev-agency",
                      "kind": "agency", "industry": "other", "status": "active",
                      "timezone": "America/New_York"}}
  ]
}
```
Only **active** memberships appear.

## Organizations — `/api/orgs/<org_id>/…`

| Method | Path | Min role | Notes |
|---|---|---|---|
| GET | `/api/orgs/<org>/` | viewer | id, name, slug, kind, industry, status, timezone, managed_by, timestamps |
| PATCH | `/api/orgs/<org>/` | admin | Writable: `name`, `industry`, `timezone`. Others ignored. Audited. |
| GET | `/api/orgs/<org>/members/` | viewer | _paginatable_. Active members: `{id, user{id,username,email,first_name,last_name}, role, created_at}` |
| GET | `/api/orgs/<org>/members/<membership_id>/` | viewer | |
| PATCH | `/api/orgs/<org>/members/<membership_id>/` | admin | `{"role": "..."}`. Cannot change own role, act on a higher role, or grant above own role; last owner protected. Audited. |
| POST | `/api/orgs/<org>/members/<membership_id>/revoke/` | admin | 204. Access ends on the member's next request. Same rules as above. Audited. |
| GET | `/api/orgs/<org>/invitations/` | admin | _paginatable_. Never includes tokens. `status`: pending/accepted/revoked/expired |
| POST | `/api/orgs/<org>/invitations/` | admin | `{email, role}` (role ≤ own role). 201 includes `token` and `accept_path` **once**. Re-inviting an email revokes its previous open invitation (403 if that one is for a role above yours). Audited. |
| POST | `/api/orgs/<org>/invitations/<id>/revoke/` | admin | 204; 400 `not_pending` if already used/revoked. Audited. |

### Agency-only (`<org>` must be an agency; otherwise 404)

| Method | Path | Min role | Notes |
|---|---|---|---|
| GET | `/api/orgs/<agency>/clients/` | staff | _paginatable_. Clients managed by this agency: id, name, slug, industry, status, timezone, created_at. **No fees or notes.** |
| GET | `/api/orgs/<agency>/clients/<client_id>/profile/` | admin | ClientProfile (fees in cents, checklist, internal notes, contacts, account_manager membership id) |
| PATCH | `/api/orgs/<agency>/clients/<client_id>/profile/` | admin | `account_manager` must be an **active membership of this agency** (400 otherwise). Audited with field names only. |

## Invitations — `POST /api/invitations/accept/`

| Caller | Body | Result |
|---|---|---|
| Signed in, email matches invite | `{"token": "..."}` | 201 membership `{id, role, organization}` |
| Not signed in, new person | `{"token", "username", "password"}` | 201; account created with the invited email; sign in normally afterwards |

Error `code`s (400): `invalid` (unknown, expired, revoked, already used, or inviter no longer
authorized — deliberately indistinguishable), `email_mismatch`, `sign_in_required`,
`account_required`, `username_taken`, `already_member`; weak password → `{"password": [...]}`.
A stale or invalid `access` cookie is treated as anonymous here.
The frontend should read the token from the URL fragment (`/accept-invitation#token=…`) so it is
never sent to servers in a query string.

## Prospects (existing, unchanged responses)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/prospects/` | Own prospects only, ordered by id. _paginatable_ (plain list by default — unchanged). |
| POST | `/api/prospects/` | `{business_name, city, website_url?, notes?}`; owner set server-side. |
| DELETE | `/api/prospects/<id>/` | 204; cascades to findings and drafts. |
| GET/POST | `/api/prospects/<id>/audit/` | Latest saved finding / run PageSpeed audit. |
| POST | `/api/prospects/<id>/drafts/` | `{finding_id}` → draft with `provider` and `fallback`. Nothing is sent. |
