# ScoutAI V2 — Approved Implementation Plan

Status: **approved 2026-12-21**; B0, B1 (committed) and B2 + F0 (2026-12-22, awaiting review) complete.
Branch: `feature/scoutai-commercial-platform` (started from `ba3f213`). The original
capstone lives on `capstone-deploy` and must not be modified.

See also: [architecture.md](architecture.md) · [database-schema.md](database-schema.md) ·
[api-reference.md](api-reference.md) · [progress.md](progress.md) · [decisions.md](decisions.md) ·
[learning-notes.md](learning-notes.md)

---

## 1. Product vision

ScoutAI becomes an AI-powered sales, lead-recovery, appointment-booking and business-intelligence
platform. Initial verticals: **HVAC/plumbing** (private beta focus) and **independent law firms**
(supported by the data model from day one; law-specific workflows come after the beta).

It starts as a **managed service** (the owner operates it for paying clients) and later becomes
a **multi-tenant self-service SaaS**.

Two dashboards:

| Agency dashboard (internal) | Client dashboard (per paying business) |
|---|---|
| Prospect discovery, Google Maps, website audits, outreach (existing) | Leads, customers/contacts |
| Prospect research, sales pipeline | Sales pipeline |
| Client onboarding & account management | Appointment calendar |
| Lead-recovery operations, appointments | Communication history |
| Cross-client analytics, revenue reporting | Recovered opportunities, outstanding estimates |
| Subscription management | Revenue reporting, business intelligence |
| Suri AI assistant | Suri AI assistant, account settings |

## 2. Owner decisions (2026-12-21)

1. **Prospect visibility** — agency prospects stay private to their owner (`Prospect.owner`).
   Shared agency visibility may be added later through *explicit* permissions; nothing in B0/B1
   changes prospect ownership or behaviour.
2. **Beta vertical** — HVAC and plumbing first. Industry classifications from the start:
   `hvac`, `plumbing`, `legal`, `other`. No HVAC-specific terms in shared models, business
   logic or reusable components (e.g. `Opportunity` with a `kind`, not `Estimate`).
3. **Suri models** — configurable via environment variables; mock/template providers for tests
   and local development; no hard-coded credentials. Preferred initial configuration (subject to
   availability): Haiku 5.5 (`claude-haiku-5-5`) for routine drafting, classification and
   extraction; Sonnet 5.5 (`claude-sonnet-5-5`) for business intelligence and complex reasoning;
   optional Opus (`claude-opus-5-5`) for premium analysis. The beta must not *require* more than
   one model.
4. **Documentation** — this plan plus the six companion documents, kept current so another
   session can resume work.

## 3. Approved architecture

- Modular Django monolith; existing Django + React stack.
- Keep the default Django `User`; authorization comes from organization **Memberships**.
- **Explicit** memberships for agency access to client organizations.
- Organization-owned queries go through reusable backend classes (`organizations/tenancy.py`).
- Agency **prospects** and client **leads** are separate tables in separate apps.
- Existing JWT-cookie + CSRF protections, throttling, website audits and prospect features preserved.
- **Deterministic Python rules** decide revenue recovery; **Django** does financial calculations
  (integer cents); **Claude** provides intelligence and recommendations only.

### Apps

| App | Responsibility | Milestone |
|---|---|---|
| `core` | Timestamps base model, audit log, optional pagination, health check | B0/B1 ✅ |
| `organizations` | Organization, Membership (direct/managed-service), Invitation, ClientProfile, ServiceAgreement, tenancy, client management, MRR | B1 ✅ B2 ✅ |
| `prospects` | Agency prospecting: org-scoped, owner-private, 11-stage pipeline, activity, convert-to-client | B2 ✅ |
| `crm` | Contacts, leads, opportunities, appointments, notes, recovery tasks, analytics queries | B3–B4 |
| `communications` | Conversations, messages, templates, consent/opt-out | B3+ |
| `intelligence` | LLM provider interface, Suri conversations, AI usage log | B5 |
| `integrations` | Provider interfaces + mocks (SMS, email, calendar, payments), webhooks | B6 |
| `billing` | Plans, Stripe subscriptions | post-beta |

## 4. Required modifications (owner, 2026-12-21)

1. **Backwards-compatible API responses.** No global pagination. Opt-in pagination only
   (`?page=` / `?page_size=`), coordinated with the frontend adapters and their tests. ✅ B0
2. **ClientProfile confidentiality.** Fees, internal onboarding notes and subscription data are
   restricted to the managing agency's owners/admins. ✅ B1
3. **Revenue categories must be distinct** (B3/B4):
   - *Potential revenue* — estimated value of open leads/opportunities.
   - *Outstanding estimate value* — sent, undecided estimates/proposals.
   - *Booked revenue* — accepted/scheduled work not yet completed.
   - *Completed sales* — work delivered.
   - *Collected revenue* — money actually received.
   - *Recovery-associated revenue* — revenue on items that went through a recovery action,
     reported **with its attribution rule**. Never automatically count an opportunity's entire
     estimated value as "recovered".
4. **Explicit authorization for every membership; revocation is immediate**, even with a still-valid
   JWT. ✅ B1
5. **Invitations are single-use, expiring, revocable and role-restricted.** ✅ B1
6. **Tests prove objects from another organization cannot be referenced or attached** through
   foreign keys, nested serializers or request bodies. ✅ B1 (pattern reused for every later FK)
7. Preserve existing auth, throttling, audits and prospects. ✅ verified by the existing tests
8. Synthetic data only for development and testing. ✅ (`seed_dev_data`, test factories)

## 5. Milestones

### Backend
- **B0 Foundations** ✅ — env examples, configurable DB host, dev caching (Redis) + throttling,
  health endpoint, logging, opt-in pagination, hermetic test runner, CI checks.
- **B1 Organizations & tenancy** ✅ — models, constraints, roles, scoped base classes, `/api/me/`,
  members, invitations, agency client list + ClientProfile, audit log, isolation test matrix.
- **B2 Prospects ↔ organizations** ✅ — organization link (reversible, never-guessing data
  migration), prospect detail/edit, 11-stage pipeline, activity history, atomic convert-to-client,
  client management, service agreements, projected MRR, managed-service access model, concurrency
  tests.
- **B3 Client CRM** — contacts, leads, opportunities (`kind`: estimate/consultation/retainer),
  appointments, notes, CSV import.
- **B4 Recovery & analytics** — deterministic recovery rules, revenue categories (above),
  client KPIs, agency rollup.
- **B5 Suri V2** — official `anthropic` SDK behind `LLMProvider` (template/mock/claude), model IDs
  from env, AI usage log, recovery drafts, then chat.
- **B6 Integrations framework** — provider interfaces + mocks, webhook events, encrypted credentials.
- **Post-beta** — Celery, Twilio, Google/Outlook calendars, Stripe, self-service signup, MFA,
  Postgres row-level security.

### Frontend
- **F0** ✅ `OrganizationProvider` from `/api/me/`, switcher, role-aware nav, permission states,
  agency Overview/Prospects/Pipeline/Clients/Client detail, client home foundation.
- **F1** agency polish: client creation UI, agreements/access management UI, analytics.
- **F2** client shell (`/app/:orgId/*`): home KPIs, leads, contacts, pipeline, appointments,
  estimates, timeline, recovery queue, settings.
- **F3** Suri drawer. **F4** charts, polish, consolidate duplicate demo/live pages.

## 6. Private beta scope (target 2027-01-08)

Managed-service only, HVAC/plumbing, **draft-only** (nothing sent automatically).

In: organizations/memberships/invitations (links shared manually); agency + client shells; existing
prospect features; convert-to-client; client leads/contacts (manual + CSV), pipeline, appointments
(manual), opportunities/outstanding estimates, notes/communication log; rule-based recovery queue
with Suri-drafted follow-ups the operator copies and sends; KPI dashboard with the distinct revenue
categories; AI usage logging; audit log; isolation tests.

Stretch: Suri read-only Q&A chat; website lead-intake webhook.

Out: real SMS/email sending, calendar sync, Stripe, self-serve signup, Celery, law-specific
workflows, row-level security, MFA.

## 7. Constraints that always apply

No branch switching, pushing, deploying, production database access, AWS/infrastructure changes,
paid resources, external communications, `docker compose down -v`, or deletion of volumes/existing
functionality — unless the owner explicitly authorizes it for a specific task.

## 8. Owner decisions (2026-12-22, B2 authorization)

1. Managed-service access model — distinct platform / agency / client-owner authority; explicit
   per-client agency access; client admins can't remove it through ordinary member management;
   separate audited termination; no hidden access. (ADR-017)
2. Member emails only for users with administrative need. (ADR-019)
3. Only owners modify admins; admins manage staff/viewers; no escalation; last owner protected. (ADR-018)
4. Concurrency tests added; reverse-proxy configuration documented as a production blocker. (ADR-025)
