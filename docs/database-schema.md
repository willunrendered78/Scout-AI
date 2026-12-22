# Database Schema

_Last updated: 2026-12-21 (after B1). Postgres 18._

## Current entity relationships

```mermaid
erDiagram
    USER ||--o{ PROSPECT : "owns (PROTECT)"
    PROSPECT ||--o{ WEBSITE_FINDING : "has (CASCADE)"
    WEBSITE_FINDING ||--o{ OUTREACH_DRAFT : "has (CASCADE)"

    USER ||--o{ MEMBERSHIP : has
    ORGANIZATION ||--o{ MEMBERSHIP : "has (CASCADE)"
    ORGANIZATION |o--o{ ORGANIZATION : "managed_by (PROTECT)"
    ORGANIZATION ||--o| CLIENT_PROFILE : "client details (CASCADE)"
    MEMBERSHIP |o--o{ CLIENT_PROFILE : "account_manager (SET_NULL)"
    ORGANIZATION ||--o{ INVITATION : "issues (CASCADE)"
    ORGANIZATION |o--o{ AUDIT_LOG : "SET_NULL"
    USER |o--o{ AUDIT_LOG : "actor (SET_NULL)"
```

## Tables

### `organizations_organization` (Organization)
| Column | Type | Notes |
|---|---|---|
| id | bigint PK | |
| name | varchar(200) | |
| slug | varchar(80) | **unique** |
| kind | varchar(20) | `agency` \| `client` |
| industry | varchar(20) | `hvac` \| `plumbing` \| `legal` \| `other` (default `other`) |
| status | varchar(20) | `onboarding` \| `active` \| `paused` \| `churned` (default `active`; new clients start `onboarding`) |
| timezone | varchar(64) | IANA name, validated; default `America/New_York` |
| managed_by_id | FK → organization, nullable | the agency managing a client |
| created_at / updated_at | timestamptz | |

Constraints: `org_kind_valid`, `org_industry_valid`, `org_status_valid` (values must be valid
choices); `org_agency_not_managed` (agency ⇒ `managed_by` is null); `org_not_self_managed`.
Model validation (`clean`): `managed_by` must be an agency.

### `organizations_membership` (Membership)
| Column | Type | Notes |
|---|---|---|
| id | bigint PK | |
| user_id | FK → auth_user (CASCADE) | |
| organization_id | FK → organization (CASCADE) | |
| role | varchar(20) | `viewer` \| `staff` \| `admin` \| `owner` |
| is_active | bool | false = revoked |
| invited_by_id, revoked_by_id | FK → auth_user (SET_NULL) | |
| revoked_at | timestamptz null | |
| created_at / updated_at | timestamptz | |

Constraints: `membership_unique_user_org` (one row per user per org), `membership_role_valid`,
`membership_revocation_consistent` (active ⇔ `revoked_at` is null).
Index: `membership_user_active_idx (user_id, is_active)`.

### `organizations_invitation` (Invitation)
| Column | Type | Notes |
|---|---|---|
| id | bigint PK | |
| organization_id | FK (CASCADE) | |
| email | varchar | stored lower-case |
| role | varchar(20) | role granted on acceptance |
| token_hash | char(64) | **unique**; SHA-256 of the raw token (raw token never stored) |
| invited_by_id | FK → auth_user (SET_NULL) | must still be an authorized admin+ when accepted |
| expires_at | timestamptz | created + `INVITATION_TTL_DAYS` |
| accepted_at / accepted_by_id | | set once |
| revoked_at / revoked_by_id | | |
| created_at / updated_at | | |

Constraints: `invitation_role_valid`; `invitation_not_accepted_and_revoked`;
`invitation_one_pending_per_email` — partial unique index on (organization, email) where not
accepted and not revoked.

### `organizations_clientprofile` (ClientProfile) — agency-confidential
| Column | Type | Notes |
|---|---|---|
| id | bigint PK | |
| organization_id | one-to-one → organization (CASCADE) | must be a client org |
| account_manager_id | FK → membership (SET_NULL) | active membership in the managing agency |
| primary_contact_name / email / phone | varchar | |
| monthly_fee_cents / setup_fee_cents | positive int | money in integer cents |
| contract_start_date | date null | |
| onboarding_checklist | jsonb | object of checklist items |
| internal_notes | text | |
| created_at / updated_at | | |

### `core_auditlog` (AuditLog) — append-only
| Column | Type | Notes |
|---|---|---|
| id | bigint PK | |
| organization_id | FK null (SET_NULL) | |
| actor_id | FK → auth_user null (SET_NULL) | |
| action | varchar(100) | e.g. `membership.revoked` |
| target_type / target_id | varchar | model name + primary key |
| metadata | jsonb | field names / roles only — no secrets, tokens, fees or PII |
| ip_address | inet null | `REMOTE_ADDR` |
| created_at | timestamptz | |

Indexes: `(organization_id, created_at desc)`, `(action)`. The ORM refuses updates and deletes.

### Existing tables (unchanged)
`prospects_prospect` (business_name, city, website_url, contacted, notes, owner_id PROTECT),
`prospects_websitefinding` (prospect_id CASCADE, source_url, observation, checked_at),
`prospects_outreachdraft` (finding_id CASCADE, subject, body, created_at, updated_at), plus Django
auth, sessions, DRF authtoken and simplejwt token blacklist tables.

## Migration history (new)

| Migration | Contents | Reversible |
|---|---|---|
| `organizations/0001_initial` | Organization, Membership, Invitation, ClientProfile + constraints/index | yes (verified on local dev DB) |
| `core/0001_initial` | AuditLog (depends on organizations 0001) | yes (verified) |

## Planned (B2+) — not yet created

- **B2 prospects:** `organization` FK (data migration: one personal agency per existing owner, so
  per-user isolation is unchanged), `category`, `phone`, `address`, `google_place_id`, `lat/lng`,
  `stage`, timestamps; `ProspectActivity`; `Organization.source_prospect` (convert-to-client).
- **B3 crm:** Contact, Lead, Opportunity (`kind` estimate/consultation/retainer; money in cents),
  Appointment, Note. **B4:** RecoveryTask and the distinct revenue states.
- **Later:** communications, intelligence (AIRequestLog, Suri conversations), integrations, billing.

```mermaid
erDiagram
    ORGANIZATION ||--o{ PROSPECT : "agency owns (B2)"
    PROSPECT |o--o| ORGANIZATION : "converted into (B2)"
    PROSPECT ||--o{ PROSPECT_ACTIVITY : logs
    ORGANIZATION ||--o{ CONTACT : "client owns (B3)"
    CONTACT ||--o{ LEAD : creates
    LEAD ||--o{ OPPORTUNITY : becomes
    CONTACT ||--o{ APPOINTMENT : books
    CONTACT ||--o{ NOTE : has
    OPPORTUNITY ||--o{ RECOVERY_TASK : "targets (B4)"
    LEAD |o--o{ RECOVERY_TASK : targets
    CONTACT ||--o{ CONVERSATION : "has (communications)"
    CONVERSATION ||--o{ MESSAGE : contains
    ORGANIZATION ||--o{ AI_REQUEST_LOG : "usage (B5)"
    ORGANIZATION ||--o{ INTEGRATION_CONNECTION : "B6"
    ORGANIZATION ||--o{ SUBSCRIPTION : "billing (post-beta)"
```

Every new org-owned table: `organization` FK + index, created through `OrganizationScopedMixin`,
foreign keys in request bodies via `OrganizationScopedRelatedField`, and an entry in the isolation
matrix (`organizations/tests/test_isolation.py`).
