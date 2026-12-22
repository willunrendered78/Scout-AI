# Database Schema

_Last updated: 2026-12-22 (after B2). Postgres 18._

## Entity relationships

```mermaid
erDiagram
    USER ||--o{ MEMBERSHIP : has
    ORGANIZATION ||--o{ MEMBERSHIP : "has (CASCADE)"
    ORGANIZATION |o--o{ ORGANIZATION : "managed_by (PROTECT)"
    ORGANIZATION ||--o| CLIENT_PROFILE : "client details (CASCADE)"
    MEMBERSHIP |o--o{ CLIENT_PROFILE : "account_manager (SET_NULL)"
    ORGANIZATION ||--o{ SERVICE_AGREEMENT : "client (PROTECT)"
    ORGANIZATION ||--o{ SERVICE_AGREEMENT : "agency (PROTECT)"
    ORGANIZATION ||--o{ INVITATION : "issues (CASCADE)"
    ORGANIZATION |o--o{ INVITATION : "issued_by_agency (SET_NULL)"
    ORGANIZATION |o--o{ AUDIT_LOG : "SET_NULL"
    USER |o--o{ AUDIT_LOG : "actor (SET_NULL)"

    ORGANIZATION ||--o{ PROSPECT : "agency owns (PROTECT)"
    USER ||--o{ PROSPECT : "owner (PROTECT)"
    PROSPECT |o--o| ORGANIZATION : "converted_client (PROTECT)"
    PROSPECT ||--o{ PROSPECT_ACTIVITY : "history (CASCADE)"
    PROSPECT ||--o{ WEBSITE_FINDING : "has (CASCADE)"
    WEBSITE_FINDING ||--o{ OUTREACH_DRAFT : "has (CASCADE)"

    ORGANIZATION { bigint id string name string slug enum kind enum industry enum status string timezone bigint managed_by_id datetime managed_service_ended_at }
    MEMBERSHIP { bigint id bigint user_id bigint organization_id enum role enum access_type bool is_active datetime revoked_at }
    CLIENT_PROFILE { bigint organization_id bigint account_manager_id string website_url date contract_start_date enum onboarding_status json onboarding_checklist text internal_notes }
    SERVICE_AGREEMENT { bigint id bigint organization_id bigint agency_id int monthly_fee_cents int setup_fee_cents enum status date start_date date end_date }
    PROSPECT { int id bigint organization_id int owner_id string business_name enum industry enum stage bool contacted int estimated_monthly_value_cents bigint converted_client_id datetime converted_at }
    PROSPECT_ACTIVITY { bigint id int prospect_id bigint organization_id int actor_id enum kind string from_stage string to_stage text note json metadata }
```

## organizations

### `organizations_organization`
| Column | Notes |
|---|---|
| name, slug (unique) | |
| kind | `agency` \| `client` |
| industry | `hvac` \| `plumbing` \| `legal` \| `other` |
| status | `onboarding` \| `active` \| `paused` \| `cancelled` (B2 renamed `churned` → `cancelled`) |
| timezone | IANA, validated |
| managed_by_id | client → its agency (PROTECT) |
| managed_service_ended_at / _by_id / _end_reason | set by termination; access stops immediately |

Constraints: valid kind/industry/status; agency never managed; not self-managed.

### `organizations_membership`
| Column | Notes |
|---|---|
| user_id, organization_id | unique together |
| role | `viewer` \| `staff` \| `admin` \| `owner` |
| access_type | `direct` \| `managed_service` (B2) |
| is_active, revoked_at, revoked_by_id, invited_by_id | soft revocation |

Constraints: unique (user, organization); valid role; valid access_type;
**`membership_managed_service_not_owner`** (agency access is never client ownership); active ⇔ no
`revoked_at`. A managed-service row grants access only while the client's managed service is active
**and** the user is an active direct member of the managing agency (`Membership.objects.active()`).

### `organizations_clientprofile` (agency-confidential)
`organization_id` (1:1, client only), `account_manager_id` (active direct agency membership),
`primary_contact_name/email/phone`, `website_url`, `contract_start_date`, `onboarding_status`
(`not_started|in_progress|completed`), `onboarding_checklist` (list of `{key,label,done}`),
`internal_notes`. B2 removed `monthly_fee_cents`/`setup_fee_cents` (moved to agreements).

### `organizations_serviceagreement` (B2) — single source of agreed fees
`organization_id` (client, PROTECT), `agency_id` (PROTECT), `name`, `monthly_fee_cents`,
`setup_fee_cents`, `status` (`active|paused|ended`), `start_date`, `end_date`, `notes`,
`created_by_id`. Constraints: valid status; `end_date ≥ start_date`. Index (agency, status).

### `organizations_invitation`
As B1, plus `issued_by_agency_id` (agency-issued invitations into a client; authority checked
against the agency). Hash-only tokens; one open invitation per (organization, email).

## prospects

### `prospects_prospect`
Original: `business_name, city, website_url, contacted, notes, owner_id` (unchanged).
B2: `organization_id` (NOT NULL after 0010, PROTECT), `stage` (11 values), `stage_changed_at`,
`industry`, `category`, `contact_name`, `phone`, `email`, `street_address`, `state`, `zip_code`,
`google_place_id`, `latitude`/`longitude` (decimal 9,6), `next_follow_up_date`,
`estimated_monthly_value_cents`, `converted_client_id` (unique, PROTECT), `converted_at`,
`created_at`, `updated_at`.
Constraints: valid stage; valid industry; converted fields both set or both empty.
Index (organization, owner, stage).

### `prospects_prospectactivity` (B2) — append-only history
`prospect_id` (CASCADE), `organization_id`, `actor_id`, `kind`
(`created|updated|stage_changed|note|audit|draft|converted`), `from_stage`, `to_stage`, `note`,
`metadata`, `created_at`. Index (prospect, created_at desc).

### `core_auditlog`
Append-only. B2 actions: `client.updated`, `agreement.created/ended`, `managed_access.granted/revoked`,
`managed_service.terminated`, `prospect.converted`, `prospects.organization_assigned`.

## Migration history

| Migration | Contents | Notes |
|---|---|---|
| organizations 0001, core 0001 | B1 | |
| organizations 0002 | ServiceAgreement; access_type; managed-service fields; issued_by_agency; profile website/onboarding_status; status choices | schema only |
| organizations 0003 | data: churned→cancelled; checklist dict→list; B1 creator memberships → managed-service admin; profile fees → agreements | reversible |
| organizations 0004 | re-add status constraint; drop profile fee columns | split from 0002 because Postgres can't ALTER a table with pending row updates in the same transaction |
| prospects 0008 | new prospect fields (organization nullable), ProspectActivity | schema |
| prospects 0009 | assign organizations + backfill stages | reversible; never guesses |
| prospects 0010 | refuse if any prospect unassigned; make organization NOT NULL | |

**0009 assignment rule** (per prospect owner, counting active direct agency memberships):
one → that agency (no duplicates); none and no memberships at all → personal agency
"`<username>` (personal agency)" with the owner as owner; otherwise left empty and 0010 stops with
instructions to run `manage.py assign_prospect_organization --owner <username> --organization <id>`.
Reverse clears assignments but keeps created organizations (no data deletion), so re-applying reuses
them. Existing prospects get `created_at` = migration time (the original time was never recorded).
