# Architecture Decision Log

Each entry: context → decision → consequences. Newest last.

## ADR-001 Modular Django monolith (2026-12-21, approved)
One deployable Django project split into apps with single responsibilities. Microservices would
add deployments, network calls and distributed failure modes without benefit for a one-person
managed service. One database also makes organization scoping simple to enforce and test.

## ADR-002 Keep Django's default User (2026-12-21, approved)
Swapping `AUTH_USER_MODEL` after migrations exist is disruptive. Roles and tenancy live on
`Membership`, not `User`. Profile data, if needed, goes in a separate one-to-one model.

## ADR-003 Membership is the only source of authorization (2026-12-21, approved)
A user may act in an organization only through an **active** `Membership` row, checked against the
database on every request. JWTs carry identity only — no roles or organization claims — so
revoking a membership takes effect on the next request even if the JWT is still valid. Revocation
is soft (`is_active=False`, `revoked_at`) to keep history.

## ADR-004 Organization comes from the URL; outsiders get 404 (2026-12-21)
Org-scoped endpoints live under `/api/orgs/<org_id>/`. The organization is never read from a
request body. Non-members receive 404 (not 403) so they cannot learn which organizations exist;
members with an insufficient role receive 403. Integer IDs are acceptable because of the 404 rule;
public UUIDs can be added later if needed.

## ADR-005 Explicit agency memberships for client access (2026-12-21, approved)
Agency users reach a client's data only through their own membership in that client organization
(created automatically for the agency user who creates the client). No implicit inheritance from
the agency. One code path, per-client revocation, clear audit trail.

## ADR-006 ClientProfile is addressed through the agency (2026-12-21)
Commercial client data (fees, internal notes, checklist) is served only at
`/api/orgs/<agency_id>/clients/<client_id>/profile/` and requires agency **owner/admin**. Client
users — even client owners — have no route to it. Agency staff see a client list without
commercial fields. Audit entries record changed field *names*, never values.

## ADR-007 Secure-by-default DRF settings (2026-12-21)
`DEFAULT_PERMISSION_CLASSES = IsAuthenticated` and `DEFAULT_AUTHENTICATION_CLASSES =
CookieJWTAuthentication`. Public endpoints must opt out explicitly. Existing views already declared
their classes, so behaviour is unchanged. Production now inherits `REST_FRAMEWORK` from base
settings (same throttle rates as before) instead of redefining it.

## ADR-008 Opt-in pagination (2026-12-21, owner requirement)
No global `DEFAULT_PAGINATION_CLASS`. `core.pagination.OptionalPageNumberPagination` returns the
existing plain list unless `?page=`/`?page_size=` is present; the React adapter already accepts both
shapes (covered by `frontend/src/test/livePagination.test.js`). `/api/prospects/` is now ordered by
id so pages are stable.

## ADR-009 Hermetic test runner (2026-12-21)
Baseline finding: with a local `.env` containing `SURI_DRAFT_PROVIDER=claude`, the test
`test_draft_creation_checks_prospect_and_finding` made a **real, billed Claude API call** and failed
on Claude's wording. `config.test_runner.HermeticTestRunner` now forces the template provider,
removes API keys from the environment, and clears the cache before each test. The test itself was
not changed. Tests also use the in-process cache and a fast test-only password hasher.

## ADR-010 Development cache uses Redis; tests do not (2026-12-21)
Compose sets `REDIS_URL=redis://redis:6379/0` for the dev backend so development matches production
(throttle counters shared across processes). Without `REDIS_URL` Django falls back to an in-process
cache. Tests always use the in-process cache so CI does not need Redis.

## ADR-011 Invitations: hashed, single-use, inviter-bound (2026-12-21)
Only SHA-256 hashes of tokens are stored; the raw token is returned once at creation and shared
manually (no email is sent). Acceptance runs in a transaction with `SELECT … FOR UPDATE`, so two
simultaneous accepts cannot both succeed. An invitation is honoured only if its inviter is *still*
an active admin+ whose role is at least the invited role. Signed-in acceptors must match the
invited email. All invalid states return the same generic `invalid` error. Re-inviting an email
revokes the previous open invitation (enforced by a partial unique constraint) — but an admin
cannot replace an open invitation for a role above their own. Membership and invitation changes
lock the Organization row and re-read the actor's membership inside the transaction, so concurrent
changes cannot remove the last owner and a just-demoted actor cannot finish an action (found by
independent review). The accept endpoint treats a stale/invalid access cookie as anonymous.

## ADR-012 Services layer for business rules (2026-12-21)
Rules (role changes, invitations, client creation) live in `organizations/services.py`, not in
views, so API, admin and management commands share them and every sensitive action writes an
`AuditLog` entry.

## ADR-013 Industry-neutral models (2026-12-21, owner decision)
Industry is a classification (`hvac`, `plumbing`, `legal`, `other`). Shared models avoid vertical
terms (planned `Opportunity.kind` = estimate/consultation/retainer instead of `Estimate`).

## ADR-014 Configurable AI models with mock providers (2026-12-21, owner decision)
Model IDs come from environment variables (planned: Haiku 5.5 for drafting/extraction, Sonnet 5.5
for complex reasoning, optional Opus). A template/mock provider is the default for tests and local
development. Implementation in B5.

## ADR-015 Money and revenue categories (2026-12-21, owner requirement — applies from B3)
Money is stored as integer cents and calculated in Django, never by the LLM. Potential, outstanding,
booked, completed, collected and recovery-associated revenue are distinct; an opportunity's full
estimated value is never automatically labelled "recovered".

## ADR-016 Throttle client identity behind proxies (2026-12-21)
DRF identifies anonymous clients by IP. Without `NUM_PROXIES`, it trusts the full
`X-Forwarded-For` header, which clients can forge. `DJANGO_NUM_PROXIES` is now configurable;
unset keeps today's behaviour. Recommended production value: `1` once the reverse proxy is confirmed.

## ADR-017 Managed-service access model (2026-12-22, owner decision)
Agency employees access a client only through an explicit `Membership(access_type=managed_service)`
granted per client by an agency owner/admin (admin-level client access: agency owners only). Such
memberships can never be `owner` (database constraint), are visible to client members
(`/managed-service/`), and cannot be changed or revoked through the client's ordinary member
endpoints. `Membership.objects.active()` only honours them while the client's managed service is
active and the user remains an active direct member of the managing agency — leaving the agency
removes all client access on the next request. Ending the relationship uses a separate audited
termination process (client direct owner, or agency owner) requiring the exact organization name.
Clients created by an agency start with no owner; an **agency owner** invites the client's owner
through `/clients/<id>/invitations/`, which yields a *direct* owner. Agency members can never become
direct client members this way (refused at creation and at acceptance). Removing someone from the
agency **revokes** (not just hides) their managed-service memberships, so re-adding them later
restores nothing. Granting or changing admin-level client access is agency-owner-only, including for
oneself. Terminated clients can't be reactivated or given agreements and never count in MRR.
Platform administrators (Django superusers) have no API path into client data.
(Hardened after the second independent review, 2026-12-22.)

## ADR-018 Owners manage admins; admins manage staff and viewers (2026-12-22, owner decision)
Admins may assign, invite, change and revoke only `staff`/`viewer`. Only owners can grant or remove
`admin`/`owner`. Nobody changes their own role; the last active owner is protected (with
organization-row locking — concurrency tests prove it). Three B1 tests were updated to the stricter
rule (admins previously could act on peer admins).

## ADR-019 Member contact details on a need-to-know basis (2026-12-22, owner decision)
Member lists show display name, role and access type to everyone; usernames and email addresses only
to the organization's owners/admins.

## ADR-020 Service agreements are the source of fees; MRR is projected (2026-12-22)
`ClientProfile.monthly_fee_cents/setup_fee_cents` moved into `ServiceAgreement` rows (data migration,
reversible) so fee history is kept and there is one source of truth. Projected MRR counts active,
started, not-ended agreements of onboarding/active clients still managed by the agency; future
agreements are reported as scheduled. Collected revenue is `null` until billing records payments.
Cancelling a client ends its active agreements.

## ADR-021 Prospect organization migration never guesses (2026-12-22, owner requirement)
See docs/database-schema.md. Ambiguous owners leave prospects unassigned in 0009; 0010 refuses to
continue until a person runs `assign_prospect_organization`. Reversal keeps created organizations so
nothing is deleted and re-applying creates no duplicates. Organizations data and schema changes are
split across migrations because Postgres can't ALTER a table with pending row updates in one
transaction.

## ADR-022 Legacy prospect endpoints stay, scoped by agency membership (2026-12-22)
`/api/prospects/...` keep their exact response shapes. They now only show prospects in agencies where
the user is an active direct member (revocation applies). Legacy create resolves the agency with the
migration rule and returns 400 instead of guessing. Converted prospects can't be deleted (409).

## ADR-023 Pipeline stage changes go through one endpoint (2026-12-22)
`PATCH` cannot change `stage`; `POST /stage/` does, so every change is in the activity history.
Original audit/draft actions advance stages forward only. `contacted` becomes true when a contacted
stage is reached and is never cleared automatically (it feeds "prospects contacted").

## ADR-024 Frontend organization context remounts on switch (2026-12-22)
`OrganizationProvider` loads `/api/me/`; the shell keys its `<Outlet>` by organization, so switching
discards every page's state and fetched data. Only the chosen organization id is persisted, per user.
New screens consume the API's snake_case shapes directly; demo mode mirrors them with fictional,
self-consistent data.

## ADR-025 Reverse-proxy configuration is a production blocker (2026-12-22, owner decision)
`manage.py check --deploy` emits `scoutai.W001` until `DJANGO_NUM_PROXIES` is set. The value depends
on the real proxy chain and must not be assumed.

## ADR-026 Test the tests (2026-12-22)
After the review fixes, eight key protections were deliberately disabled one at a time
(managed-access revocation guard, termination check in `active()`, client-owner-only termination,
owner-only admin grants, MRR termination filter, owner-only admin management, owner-private
prospects, duplicate-conversion guard). The suite failed for every one, then each file was restored.
Repeat this for new security rules.
