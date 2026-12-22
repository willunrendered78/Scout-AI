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
