# FSM kickoff: repository assessment and implementation plan

| Field           | Value                                                                                                                               |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Source of truth | [`docs/prd/fsm-prd-v1.1.md`](../prd/fsm-prd-v1.1.md) (PRD v1.1, original `.docx` alongside; supersedes v1.0 from Sprint 8, see §12) |
| Responds to     | PRD Appendix A.4 kickoff prompt: planning deliverables **before** broad feature coding                                              |
| Status          | **Sprints 1–10 delivered** — see §7.1–§7.10 for what shipped and deviations; §12 adopts PRD v1.1 Appendix C                         |
| Companion docs  | [Requirements traceability](02-requirements-traceability.md) · [ADR-0001](../adr/0001-modular-monolith-and-api-boundary.md)         |

Labels used below: **[ASSUMPTION]** = reversible default taken so work can proceed; **[DECISION NEEDED]** = owner input required; **[VERIFIED]** = checked in this environment on 2026-12-09.

---

## 1. Repository findings

| Item                             | Finding                                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Repository                       | `jubairahmed22/FSM`, private, default branch `main`                                                           |
| History                          | One commit (`Initial commit`)                                                                                 |
| Contents                         | `README.md` containing only `# FSM`. No manifests, source, config, tests, CI, migrations or environment files |
| Database state                   | None — no schema, migrations or seed data exist                                                               |
| Existing conventions to preserve | None. Conventions will be established in Sprint 1 and recorded in ADRs                                        |

**Conclusion:** greenfield. There is no working code to protect, so the PRD's recommended baseline (§10) can be adopted without deviation.

### 1.1 Toolchain available in the build environment [VERIFIED]

| Tool              | Version | Note                                                                               |
| ----------------- | ------- | ---------------------------------------------------------------------------------- |
| Node.js           | 22.23.5 | LTS line; pin via `.nvmrc` / `engines`                                             |
| pnpm              | 10.28.0 | Workspace package manager (pnpm 12.x is current on npm; pin with `packageManager`) |
| Docker            | 29.9.3  | Local Postgres/Valkey/MinIO via Compose                                            |
| PostgreSQL client | 16.15   | Local tooling only; server version is pinned in Compose                            |
| Redis             | 7.0.15  | Local only; Compose will run Valkey                                                |

### 1.2 Current package versions on npm [VERIFIED 2026-12-09]

| Package                       | Latest                  | Plan                                                                                                                                                                                                                           |
| ----------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `next`                        | 16.5.1                  | Use; peer `react ^19`                                                                                                                                                                                                          |
| `@nestjs/core`                | 12.6.3                  | Use; peers `reflect-metadata ^0.2`, `rxjs ^7`                                                                                                                                                                                  |
| `typescript`                  | 7.0.2 (native compiler) | Use. **Verified** that TS 7.0.2 emits `design:paramtypes` with `experimentalDecorators` + `emitDecoratorMetadata`, which NestJS DI depends on. Remaining check in PLAT-001: Nest CLI / test runner transforms (SWC) under TS 7 |
| `drizzle-orm` / `drizzle-kit` | 0.45.4 / 0.31.11        | Use; reviewed SQL migrations, no `push` outside local dev                                                                                                                                                                      |
| `bullmq`                      | 6.7.13                  | Use in `apps/worker`                                                                                                                                                                                                           |
| `zod`                         | 4.6.7                   | Contract schemas                                                                                                                                                                                                               |
| `vitest`                      | 5.1.2                   | Unit + integration                                                                                                                                                                                                             |
| `@playwright/test`            | 1.65.2                  | E2E                                                                                                                                                                                                                            |
| `better-auth`                 | 1.7.30                  | Candidate for D-A (self-hosted auth)                                                                                                                                                                                           |

Exact versions are pinned in lockfile at PLAT-001; the PRD (§10.4) asks for "current supported versions at implementation kickoff".

---

## 2. Proposed architecture

Adopts PRD §10 unchanged. Rationale and migration triggers are recorded in [ADR-0001](../adr/0001-modular-monolith-and-api-boundary.md).

```
FSM/
  apps/
    web/        Next.js App Router (office app /app/*, technician PWA /field/*, public /portal/*)
    api/        NestJS modular monolith, /api/v1, OpenAPI
    worker/     BullMQ consumers + scheduled tasks (outbox relay, email, PDFs, exports, webhooks)
  packages/
    contracts/      Zod schemas → OpenAPI 3.1 → generated typed client
    database/       Drizzle schema, reviewed SQL migrations, seed fixtures
    domain/         Pure domain logic: money, tax, state machines, permission keys
    design-system/  Tokens + accessible primitives
    config/         tsconfig / eslint / prettier presets
  infrastructure/   docker-compose, Dockerfiles, deploy, monitoring
  docs/             PRD, plans, ADRs, runbooks
  tests/            cross-app e2e (Playwright) + shared fixtures
```

Additions to the PRD layout, each small and reversible:

- **`packages/domain`** [ASSUMPTION] — pure TypeScript (no Nest, no DB) for money arithmetic, tax/rounding, state-transition tables and permission keys. The API is the only _authority_. The web app imports the same functions for optimistic previews, which satisfies QUO-002 "client and server recalculate consistently; server authoritative" without duplicating math.
- **No `packages/utils` grab-bag** until a real shared need appears.

### 2.1 API module boundaries (NestJS)

| Module           | Owns tables                                                                                 | PRD domains    |
| ---------------- | ------------------------------------------------------------------------------------------- | -------------- |
| `identity`       | users, sessions, invitations                                                                | Workspace      |
| `organizations`  | organizations, branches, memberships, roles, role_permissions, settings, document_sequences | Workspace      |
| `audit`          | audit_events                                                                                | Platform       |
| `crm`            | customers, customer_contacts, service_locations                                             | CRM            |
| `intake`         | requests, public_form_tokens                                                                | Sales intake   |
| `catalog`        | service_categories, service_items, tax_codes                                                | Catalog        |
| `quoting`        | quotes, quote_revisions, quote_lines, quote_approvals                                       | Quoting        |
| `operations`     | jobs, job_visits, visit_assignments, checklist_*, time_entries, notes                       | Operations     |
| `scheduling`     | working_hours, time_off, schedule_blocks (+ read models over visits)                        | Scheduling     |
| `billing`        | invoices, invoice_lines, payments, payment_allocations, provider_events                     | Financials     |
| `files`          | attachments                                                                                 | Platform       |
| `communications` | notifications, message_templates, consent_events                                            | Communications |
| `reporting`      | read-only queries / views                                                                   | Insights       |
| `platform`       | outbox_events, idempotency_keys, public_access_tokens, webhook_*                            | Platform       |

Rules: a module writes only its own tables. Cross-module writes go through the owning module's service, or through domain events from the transactional outbox. Lint rules enforce imports (`eslint-plugin-boundaries` or dependency-cruiser).

### 2.2 Request pipeline (every protected request)

1. **AuthN guard** resolves the session to `user_id` (401 if absent or invalid).
2. **Tenant guard** reads the organization from the route/session-selected org. It then loads the `membership` from the DB and builds a `TenantContext { orgId, userId, membershipId, permissions:Set, branchScope }`. A client-supplied `organization_id` in a body is never trusted (PRD §11.1, §11.2).
3. **Permission guard** compares `@RequirePermission('quote.send')` with the context. The guard is **deny-by-default**: a route with no `@RequirePermission` or `@Public()` fails at boot (see §5.4).
4. **Domain service** receives `ctx` explicitly. Repositories cannot be called without it.
5. **Transaction** runs `SET LOCAL app.org_id` for RLS (see §3.3). It writes business rows, `audit_events` and `outbox_events` atomically.
6. **Response** carries a correlation ID. Errors use the problem+json envelope (§5.2).

---

## 3. Tenant-security plan

### 3.1 Data layer

- Every tenant-owned table has `organization_id uuid not null`.
- **Composite foreign keys** stop cross-tenant links in the database itself (PRD §8.2, §11.2). Each parent gets `unique (organization_id, id)`. Each child references `(organization_id, parent_id)`. Example: `job_visits (organization_id, job_id) → jobs (organization_id, id)`.
- Human-readable numbers (`Q-1042`, `J-2210`, `INV-0042`) are unique per `(organization_id, number)`. They are allocated from `document_sequences` with a row lock inside the creating transaction.
- `branch_id` is present from day one. Each organization gets a **default branch** at creation, so ORG-005 (P1) needs no backfill migration [ASSUMPTION].

### 3.2 Application layer

- Repositories take `TenantContext` as a required first argument, and every query starts from `where organization_id = ctx.orgId`. A lint rule bans the raw `db` client outside `packages/database` repository base classes.
- **Record-level policy** is applied in query builders, not in controllers. A technician gets an `exists (visit_assignments where user_id = ctx.userId)` predicate unless they hold `job.read_all`.
- **Not-found policy**: when the requested record exists but belongs to another tenant, or is outside the caller's scope, return **404**, not 403, so existence is not leaked (PRD §9.3). Use 403 only when the caller can see the record but cannot perform the action.

### 3.3 Database defence-in-depth (RLS)

- Two DB roles: `fsm_migrator` (owns schema, runs migrations) and `fsm_app` (runtime; not owner, no `BYPASSRLS`).
- RLS policy on tenant tables: `organization_id = current_setting('app.org_id')::uuid`. The value is set with **`SET LOCAL` inside every transaction**, which is safe with pooled connections because it resets at commit or rollback.
- Integration tests run as `fsm_app` against real Postgres. They assert that (a) a query without `app.org_id` returns zero rows, and (b) a query with org A's context cannot see org B's rows.
- RLS supplements application authorization and does not replace it (PRD §11.2).
- [ASSUMPTION] RLS is enabled from the first tenant table. If it causes measurable friction it can be relaxed per table with an ADR, but adding it later is harder than having it from the start.

### 3.4 Public tokens (quotes, invoices, request forms)

- Tokens are 256-bit random values, base64url-encoded. The DB stores only the **SHA-256 hash**, never the token.
- `public_access_tokens(id, organization_id, purpose ['quote_view','invoice_view','request_form'], target_type, target_id, target_revision_id, expires_at, revoked_at, last_used_at)`.
- A token binds to **one quote revision** or **one invoice**. A token for a superseded revision cannot approve (QUO-004).
- Public responses are built from dedicated customer-facing DTOs (an allow-list). They never serialize the internal entity, so internal notes and costs cannot leak (QUO-003, CUS-002).
- Rate limits are per IP and per token hash. Invalid, expired and revoked tokens all return an identical 404.

### 3.5 Other surfaces

| Surface         | Control                                                                                                                                      |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Files           | Object keys `org/{orgId}/{entity}/{uuid}`; private bucket; presigned URLs ≤ 5 min issued only after a permission check; MIME/size validation |
| Queue jobs      | Payload carries `organizationId` + `actorId`; the worker reloads and re-checks tenant/membership before acting                               |
| Caches / search | Keys and indexes prefixed with `orgId`                                                                                                       |
| Exports         | Run through the same repository scope; audited (CRM-004)                                                                                     |
| Sessions        | HttpOnly, Secure, SameSite=Lax cookies; rotated on login and role change; CSRF token on cookie-authenticated writes                          |
| Audit           | `audit_events` is append-only: `fsm_app` has `INSERT`/`SELECT` only, and an `UPDATE`/`DELETE` trigger raises                                 |

### 3.6 Tenant-escape test suite (Beta gate)

The suite is generated from the route registry. For every authenticated route it seeds org A and org B, signs in as A, and calls the route with B's IDs (list, detail, update, transition, export, attachment, public token). Every call must return 404 or 403 with no B data in the body. Any new route is covered automatically, and CI fails if a route is not classified.

---

## 4. Schema and migration sequence

Migrations are generated by `drizzle-kit generate`, **hand-reviewed**, committed as SQL, and applied by `fsm_migrator` with a forward-only policy. Each migration's PR documents its rollback approach. `drizzle-kit push` is allowed against disposable local databases only.

Conventions: `uuid` PKs (UUIDv7, time-ordered, generated in app); `created_at/updated_at timestamptz`; `version int` on concurrency-sensitive rows; `archived_at` for soft archive; money as `bigint *_minor` + `char(3) currency`; quantity `numeric(14,4)`; time as `timestamptz` (UTC) plus an IANA `timezone text` on appointments.

| #    | Migration          | Tables                                                                                                           | Sprint | Requirements              |
| ---- | ------------------ | ---------------------------------------------------------------------------------------------------------------- | ------ | ------------------------- |
| 0001 | Platform base      | extensions (`citext`), roles/grants, `set_updated_at()` trigger fn                                               | 1      | PLAT-005                  |
| 0002 | Identity & tenancy | `users`, `organizations`, `branches`, `memberships`, `roles`, `role_permissions`, `organization_settings`        | 1–2    | PLAT-006, ORG-001/002     |
| 0003 | Audit & outbox     | `audit_events` (append-only), `outbox_events`, `idempotency_keys`                                                | 1–2    | PLAT-008, §10.4           |
| 0004 | Auth & invitations | auth-library tables (sessions/accounts/verification), `invitations`                                              | 2      | PLAT-007, ORG-003         |
| 0005 | RLS policies       | Enable RLS + policies on 0002–0004 tenant tables                                                                 | 2      | §11.2                     |
| 0006 | Document numbering | `document_sequences`                                                                                             | 3      | §8.2                      |
| 0007 | CRM                | `customers`, `customer_contacts`, `service_locations` (+ `geo_point` as lat/lng numeric until PostGIS is needed) | 3      | CRM-001/002               |
| 0008 | Catalog            | `service_categories`, `service_items`, `tax_codes`                                                               | 4      | CAT-001–003               |
| 0009 | Intake             | `requests`, `public_access_tokens`                                                                               | 4      | REQ-001–004               |
| 0010 | Quoting            | `quotes`, `quote_revisions`, `quote_lines`, `quote_approvals`                                                    | 5–6    | QUO-001–005               |
| 0011 | Operations         | `jobs`, `job_visits`, `visit_assignments`, `job_notes`                                                           | 7      | JOB-001–004               |
| 0012 | Field execution    | `checklist_templates`, `checklist_runs`, `checklist_responses`, `time_entries`, `signatures`, `attachments`      | 8–9    | JOB-004/005, TEC-003–005  |
| 0013 | Scheduling         | `working_hours`, `time_off`, `schedule_blocks`, `user_skills`; exclusion/overlap indexes                         | 8      | SCH-001–005, TEAM-001/002 |
| 0014 | Billing            | `invoices`, `invoice_lines`, `payments`, `payment_allocations`, `provider_events`                                | 10     | FIN-001–006               |
| 0015 | Communications     | `message_templates`, `notifications`, `notification_preferences`, `consent_events`                               | 11     | NOT-001/002               |
| 0016 | Reporting          | Indexes / views for dashboard metrics                                                                            | 12     | REP-001/002               |

---

## 5. API contract strategy

### 5.1 Source of truth

- **Zod schemas in `packages/contracts`** define request and response DTOs. They are **not** derived from DB tables (PRD §9.1: never expose table structure).
- NestJS controllers validate with those schemas. An OpenAPI 3.1 document is generated from them at build time and committed as `packages/contracts/openapi.json`.
- CI regenerates the spec and **fails on drift**. A breaking-change check (e.g. `oasdiff`) runs on PRs.
- The web app uses a generated typed client (`openapi-typescript` + `openapi-fetch`) wrapped in TanStack Query hooks.

### 5.2 Conventions (PRD §9.3)

| Concern       | Convention                                                                                                                                                                                                                |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Base path     | `/api/v1`                                                                                                                                                                                                                 |
| Create        | `201` + `Location` header + representation                                                                                                                                                                                |
| Lists         | `{ data: [...], page: { next_cursor, has_more } }`; cursor pagination by default, offset only for small admin lists                                                                                                       |
| Errors        | `application/problem+json`: `{ type, title, status, code, detail, correlation_id, errors?: [{ path, code, message }] }`; 401 / 403 / 404 / 409 / 422 / 429 / 500 as in PRD §9.3; no stack traces                          |
| Idempotency   | `Idempotency-Key` header **required** on create/issue/send/convert/pay/allocate. Stored in `idempotency_keys (org, key, route, request_hash, response_status, response_body)`. Same key with a different body returns 422 |
| Concurrency   | `version` field + `ETag`; `If-Match` required on PATCH of schedule/financial entities; mismatch returns 409 or 412                                                                                                        |
| State changes | Explicit command endpoints (`POST /quotes/:id/send`, `POST /visits/:id/reschedule`). PATCH never accepts `status` (PRD §7.3)                                                                                              |
| Money in JSON | `{ amount_minor: integer, currency: "USD" }`; never floats                                                                                                                                                                |
| Time in JSON  | RFC 3339 UTC + `timezone` (IANA) where an appointment is local                                                                                                                                                            |

### 5.3 Domain events

Events from PRD §15.1 are written to `outbox_events` in the same transaction as the change. The worker relays them to BullMQ with `jobId = event_id` for de-duplication. Consumers (email, timeline, webhooks) are idempotent per event ID.

### 5.4 Permission catalog

Permission keys are typed constants in `packages/domain/permissions.ts`, starting with PRD §5.2. System role templates (Owner, Admin, Dispatcher, Technician, Finance, Read-only) are **seeded per organization** as editable rows, encoding the PRD §5.2 matrix. A unit test asserts the matrix cell by cell.

---

## 6. Ambiguities and contradictions found in the PRD

Each needs a product-owner ruling. The proposed resolution is applied unless overruled.

| #    | Where                                                                          | Issue                                                                                                              | Proposed resolution                                                                                                                                                           |
| ---- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C-1  | QUO-004 (P0) vs QUO-006 (P1); §17.2 "approves revision 2"                      | P0 says a superseded revision cannot be approved, and a critical P0 E2E test uses revision 2, but revisions are P1 | Build the **revision data model in P0** (`quote_revisions`; send = freeze revision N). Defer to P1 only the optional/add-on items UI                                          |
| C-2  | TEC-006 (P0), TEC-007 (P1) vs §17.2 offline checklist scenario                 | P0 requires "no silent data loss" and sync state; offline is P1; the critical test assumes offline                 | **P0:** durable client write queue (IndexedDB) with operation IDs + idempotent server endpoints + visible pending/failed state. **P1:** offline _read_ cache of assigned work |
| C-3  | FIN-004, §7.4                                                                  | `overdue` and `partially paid` are listed as exclusive states but can both be true                                 | Store `lifecycle_status ∈ {draft, issued, void}`; **derive** `payment_status ∈ {unpaid, partially_paid, paid}` and the `is_overdue` flag. The UI shows the combined label     |
| C-4  | §7.2 Quote "Viewed"                                                            | Treating "viewed" as a status can overwrite "changes requested"                                                    | Track `first_viewed_at`/`last_viewed_at` as engagement fields, not status                                                                                                     |
| C-5  | §7.1 Request states                                                            | When a request converts to a quote, is it `Quoted` or `Converted`? Which state does "reopen" return to?            | Convert-to-quote sets `quoted`; convert-to-job, or a linked quote converting to a job, sets `converted`. Reopen returns to `new` and needs `request.reopen` + audit           |
| C-6  | CAT-002 "tax" line type vs QUO-002/CAT-003 per-line tax treatment              | Is tax a line item or a calculation?                                                                               | Tax is **calculated** from per-line `tax_code`; no manual "tax" line type in MVP. Rounding rule (per line vs per document) is set by launch jurisdiction (D-1)                |
| C-7  | A-05 vs FIN-006 (P0)                                                           | A-05 allows launch with manual payments; FIN-006 makes a provider integration P0                                   | FIN-006 is **P0-conditional**: a provider adapter interface and webhook pipeline are built; a concrete provider ships when D-4 is made                                        |
| C-8  | ORG-005 (P1) vs §5.3/§8 branch scoping                                         | Branches are P1 but authorization rules reference `branch_id` throughout                                           | Default branch auto-created; `branch_id` columns present; branch UI is P1                                                                                                     |
| C-9  | Sitemap `/portal/request/:token` "P0" vs CUS-004 (P1)                          | Conflicting priority                                                                                               | REQ-004 (P0 public form endpoint) wins; branded form polish stays P1                                                                                                          |
| C-10 | §9.2 `POST /auth/signup`, `/auth/login` vs §11.1 "reputable identity provider" | Endpoint list implies in-house auth                                                                                | See D-A below; the API keeps an `identity` port so either choice fits                                                                                                         |
| C-11 | Money: "unit_price" in minor units                                             | Some trades price below one minor unit (e.g. per sq ft / per litre)                                                | `unit_price` stored as `numeric(18,6)`; **line totals and document totals** stored as `bigint` minor units after rounding (half-even [ASSUMPTION], confirm with D-1)          |

---

## 7. First three sprints (2 weeks each)

Scope is sized for the PRD team assumption (4–6 engineers + design + QA). A smaller team should expect each sprint to take longer, not to drop the quality bar.

### Sprint 1 — Platform foundation (PRD §18.3 first-sprint backlog)

| Ticket   | Outcome / acceptance                                                                                                                                                               |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PLAT-001 | pnpm + Turborepo monorepo; `apps/web`, `apps/api`, `apps/worker`, `packages/*`; GitHub Actions runs install → typecheck → lint → unit → integration (Postgres service) on every PR |
| PLAT-002 | ADR-0001 accepted (drafted in this PR)                                                                                                                                             |
| PLAT-003 | Next.js app shell with design tokens (color/type/spacing/radius), light/dark, responsive layout compiles; `/app`, `/field`, `/portal` route groups                                 |
| PLAT-004 | NestJS `/api/v1/health` (liveness + DB readiness), Zod validation pipe, problem+json filter, correlation-ID middleware, OpenAPI served at `/api/docs`                              |
| PLAT-005 | `docker compose up` brings up Postgres (pinned provider-supported major), Valkey, MinIO, Mailpit; migration 0001 applied by `fsm_migrator`; `fsm_app` runtime role                 |
| PLAT-006 | Migrations 0002–0003; composite-FK pattern; integration tests for unique membership and cross-org FK rejection                                                                     |
| PLAT-009 | Deterministic seed: 2 orgs, one user per role, sample customers; labelled `DEMO`; refuses to run when `NODE_ENV=production`                                                        |
| PLAT-010 | `docs/runbooks/local-setup.md`; a new engineer runs web + API + worker + DB from it                                                                                                |

**Exit:** CI green on a PR; health endpoint and empty app shell running locally from the docs.

### 7.1 Sprint 1 delivery record

Delivered on branch `claude/tender-cori-lu153g`. Every ticket above has passing automated tests (77 unit/integration + 9 Playwright E2E).

| Planned  | What shipped / deviation                                                                                                                                                                                                                                                                           |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PLAT-001 | Done. CI workflow `.github/workflows/ci.yml`: format → build → OpenAPI drift → lint → typecheck → unit/integration (Postgres 18 + Valkey services) → E2E. Shared lint/TS config lives at the repo root rather than `packages/config` (one less package, same effect)                               |
| PLAT-002 | ADR-0001 accepted; ADR-0002 records toolchain deviations (TypeScript 6.0.3, own contract layer instead of `@nestjs/swagger`/`nestjs-zod`, ESM)                                                                                                                                                     |
| PLAT-003 | Done. Office shell (grouped, collapsible, remembered nav; unavailable items disabled with an explanation), field Today screen with bottom nav, tokens with light/dark, axe-clean                                                                                                                   |
| PLAT-004 | Done, plus: contract-bound handlers, response schemas that strip undeclared fields, deny-by-default guard, boot-time contract coverage check, Swagger UI at `/api/docs`                                                                                                                            |
| PLAT-005 | Done for Postgres + Valkey. **MinIO and Mailpit moved** to the sprints that first need them (Mailpit: added in Sprint 2B for invitations; S3 storage: SeaweedFS in Sprint 3 for logo upload). Migrations 0000–0002                                                                                 |
| PLAT-006 | Done: tenant root, branches (one default per org), roles, role permissions, memberships with composite tenant FKs; transactional organization provisioning (ORG-001 core, endpoint in Sprint 2). **`organization_settings` moved to Sprint 2** with ID-06 so its shape follows the settings screen |
| PLAT-008 | Done (pulled forward): append-only `audit_events` (privileges revoked + trigger for every role), secret-key guard on metadata; transactional outbox + relay worker publishing to BullMQ with idempotent job ids; idempotency-key table                                                             |
| PLAT-009 | Done: two `DEMO` organizations, one user per role; idempotent; refuses production                                                                                                                                                                                                                  |
| PLAT-010 | Done: `docs/runbooks/local-setup.md`                                                                                                                                                                                                                                                               |

### Sprint 2 — First vertical slice: identity, tenancy, permissions, audit (EPIC-01 + EPIC-02 core)

This is the slice the PRD kickoff names as the first one to build after review.

| Ticket | Requirement             | Outcome / acceptance                                                                                                                                                                                           |
| ------ | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ID-01  | PLAT-007                | Sign-up, sign-in, sign-out, session cookie; protected API returns 401 without a session; protected web routes redirect                                                                                         |
| ID-02  | ORG-001                 | Onboarding wizard creates org + default branch + owner membership + seeded system roles + `organization.created` audit event in **one transaction**; country, currency, time zone and locale chosen explicitly |
| ID-03  | §5.2                    | Permission catalog, role templates, `@RequirePermission`, deny-by-default boot check; matrix unit test                                                                                                         |
| ID-04  | §11.2                   | TenantContext guard, scoped repository base, RLS migration 0005, `fsm_app` RLS integration tests                                                                                                               |
| ID-05  | ORG-003                 | Invite by email (Mailpit locally) with role; time-limited, hashed token; expired or revoked invites rejected; acceptance joins only the intended org                                                           |
| ID-06  | ORG-002, CFG-001 (part) | Business settings page: hours, working week, address, invoice contact, locale formatting preview; save state visible; audit on change                                                                          |
| ID-07  | PLAT-008                | Audit viewer (owner/admin) for org events                                                                                                                                                                      |
| ID-08  | §17.2 #1                | Tenant-escape suite scaffold generated from the route registry; passing for all Sprint 2 routes                                                                                                                |

**Exit:** ORG-001, ORG-002 (settings persistence), ORG-003 and PLAT-006/007/008 meet their acceptance criteria with unit, integration and E2E tests. UI includes loading, empty, error and permission-denied states.

### 7.2 Sprint 2 delivery record

Delivered on branch `claude/tender-cori-lu153g` in three slices (2A auth and tenancy, 2B invitations, 2C settings, team and audit). Automated tests: 158 unit/integration (domain 23, contracts 9, database 28, worker 6, API 92) and 19 Playwright E2E, including axe accessibility checks on every new screen.

| Ticket | Outcome and deviations                                                                                                                                                                                                               |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ID-01  | Done. Better Auth (ADR-0003); the web app proxies `/api/*` so the session cookie is first-party.                                                                                                                                     |
| ID-02  | Done. Onboarding prefills region defaults from the browser; provisioning also creates default business settings.                                                                                                                     |
| ID-03  | Done. Implemented as `access: { kind, permission }` on route contracts rather than a `@RequirePermission` decorator, so the OpenAPI document shows each route's permission.                                                          |
| ID-04  | Done. RLS landed as migration 0004 (not 0005). There is no scoped repository base class: every query runs inside `withTenant`, and RLS fails closed if one does not.                                                                 |
| ID-05  | Done. Migration 0005. Token in the URL fragment; Mailpit added to Compose; worker sends via SMTP with redelivery dedupe. Inviters cannot grant permissions they lack.                                                                |
| ID-06  | Done for persistence and the settings screen (migration 0006). Use by scheduling, documents and number formatting lands with those epics (traceability ORG-002/CFG-001). Optimistic concurrency via `version` (409 `edit_conflict`). |
| ID-07  | Done. `GET /audit-events` with keyset pagination and action/entity filters; viewer under Settings → Audit log.                                                                                                                       |
| ID-08  | Done. `test/tenant-escape.test.ts` iterates the route registry: anonymous → 401 on every non-public route; foreign or non-existent organization → identical 404 on every organization route.                                         |
| Extra  | Team page: role change and deactivate/reactivate (`users.manage`) with last-owner and no-self-change guards, audited.                                                                                                                |

### Sprint 3 — App shell + CRM (EPIC-03 + EPIC-04)

| Ticket | Requirement    | Outcome / acceptance                                                                                                                                                                            |
| ------ | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| UI-01  | EPIC-03        | Collapsible grouped nav (remembers preference), top bar, page header, quick-create (permission-aware), toasts, dialogs, form primitives, table with responsive fallback; keyboard + focus tests |
| UI-02  | ORG-004        | Logo upload (presigned, MIME/size validated), brand basics; document preview component                                                                                                          |
| CRM-01 | CRM-001        | Customer create/edit (individual/business), duplicate warning on email/phone with deliberate override + audit                                                                                   |
| CRM-02 | CRM-002        | Contacts and service locations (address, access instructions, active flag, timezone)                                                                                                            |
| CRM-03 | CRM-004        | Customer list: search, filter, sort, cursor pagination, CSV export (scoped + audited)                                                                                                           |
| CRM-04 | CRM-003 (part) | Customer profile with activity timeline; related-record tabs as empty states pending later epics                                                                                                |
| NUM-01 | §8.2           | `document_sequences` + per-org prefixes (CFG-001)                                                                                                                                               |

**Exit:** CRM-001/002/004 done to the Definition of Done. CRM-003 is partially done, and the remaining tabs are tracked against EPIC-05 to EPIC-10.

### 7.3 Sprint 3 delivery record

Delivered in three slices: 3A CRM backend, 3B CRM screens, 3C numbering, branding and shared UI. Automated tests: 244 unit/integration (domain 23, contracts 9, database 35, worker 6, API 171) and 24 Playwright E2E, with axe checks on every new screen.

| Ticket | Outcome and deviations                                                                                                                                                                                                                                                                                      |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| UI-01  | Done. Toasts (polite live region; errors stay until dismissed) and an accessible confirm dialog (native `<dialog>`, focus returns to the opener) replace every `window.confirm`. Permission-aware **New** menu in the top bar. The responsive table fallback lands with the first wide table that needs it. |
| UI-02  | Done. Logo upload through a presigned PUT bound to content type and length; the API then checks size and **file signature** (PNG/JPEG/WebP; SVG refused). Document preview on the settings page. **Deviation:** local S3 is SeaweedFS, not MinIO (MinIO no longer publishes a community image).             |
| CRM-01 | Done. Duplicate warning on email/phone digits with a required, audited override reason.                                                                                                                                                                                                                     |
| CRM-02 | Done. Contacts with one primary; service locations with access instructions, time zone and active flag.                                                                                                                                                                                                     |
| CRM-03 | Done. Trigram search, filters, sort, keyset pagination; CSV export needs `data.export`, neutralises formula injection and is audited.                                                                                                                                                                       |
| CRM-04 | Partial as planned: profile with activity timeline and notes; related-record tabs show empty states until their epics land.                                                                                                                                                                                 |
| NUM-01 | Done. `document_sequences` (migration 0008) per organization and type; numbers are allocated by a row-locked increment inside the document's transaction, so a rollback returns the number and concurrent allocations never collide. Prefixes are edited on the settings page.                              |

### 7.4 Sprint 4 delivery record — requests and catalog (EPIC-05)

Delivered in three slices: 4A catalog and requests API, 4B screens, 4C public request form. Automated tests: 316 unit/integration (domain 31, contracts 9, database 35, worker 6, API 235) and 27 Playwright E2E.

| Area    | Outcome and deviations                                                                                                                                                                                                                                                                                     |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CAT-001 | Categories and items (`/app/services`), archive instead of delete (runtime roles cannot delete), optimistic concurrency. Use on quotes and jobs lands in Sprints 5 and 7.                                                                                                                                  |
| CAT-002 | Item types service, material, fee and discount. Per ruling C-6, tax is calculated from each item's tax treatment rather than being a line type. Preview behaviour is verified with the quote preview (Sprint 5).                                                                                           |
| CAT-003 | `numeric(18,6)` unit prices as decimal strings end to end; `@fsm/domain` money helpers round half-even to minor units (C-11) with property-based tests. Internal cost is returned only to members with `service.manage`. Tax rates wait for D-1.                                                           |
| REQ-001 | Requests numbered from `document_sequences`; creator and time recorded; customer, location, category and assignee validated (assignee must be an active member: composite FK to memberships).                                                                                                              |
| REQ-002 | PRD 7.1 lifecycle with ruling C-5 in `@fsm/domain`; UI offers only allowed transitions; decline, close and reopen need a reason; reopen needs `request.reopen`. Counts come from committed rows. Dashboard tiles land with EPIC-12.                                                                        |
| REQ-004 | Hosted form at `/portal/request/{token}` (ruling C-9). Rotatable public token resolved by a SECURITY DEFINER lookup, then RLS as usual. Spam protection: honeypot plus a Valkey rate limit per client and form; a CAPTCHA (e.g. Turnstile) is deferred until abuse is seen. Matching customers are reused. |
| Extra   | Customer profile Requests tab and timeline entries; quick-create “New request”; demo seed with catalog and requests.                                                                                                                                                                                       |

### 7.5 Sprint 5 delivery record — quotes (EPIC-06)

Delivered in two slices: 5A quotes API and 5B screens. Automated tests: 347 unit/integration (domain 43, contracts 9, database 35, worker 6, API 254) and 28 Playwright E2E.

| Area    | Outcome and deviations                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| QUO-001 | Draft quotes numbered from `document_sequences` (`Q-`), linked to a customer, an active service location and optionally a request. Issue date is today in the organization's time zone; expiry defaults to the new **quote validity** setting; currency comes from the organization. Voiding needs `quote.void` and a reason and keeps the quote.                                                                                                                                                          |
| QUO-002 | Lines are added from the catalog (price, cost and tax treatment are copied, so later catalog edits never change a quote) or entered by hand, then edited, reordered and removed. The web preview and the server run the same `@fsm/domain` `computeTotals`; the server result is stored and authoritative. Tax is calculated (C-6) as the quote's tax rate on the sum of taxable lines, rounded half-even once per document — **[ASSUMPTION] pending D-1**. Discounts cannot exceed the rest of the quote. |
| REQ-003 | Creating a quote from a request needs `request.convert` and moves an open request to `quoted` (C-5); declined, closed or converted requests must be reopened first. The job path follows in Sprint 7.                                                                                                                                                                                                                                                                                                      |
| C-1/C-4 | Status vocabulary and lifecycle rules for all of PRD 7.2 are in `@fsm/domain`. Only drafts are editable. `issued_revision` and `first/last_viewed_at` exist now; the frozen revision snapshots and the customer link arrive with sending in Sprint 6, so no revision table was added before it had a writer.                                                                                                                                                                                               |
| Extra   | Default tax rate and quote validity in business settings; Quotes in navigation and quick-create; quotes on the customer profile and request page; reusable reason dialog; demo seed draft quote.                                                                                                                                                                                                                                                                                                           |

### 7.6 Sprint 6 delivery record — sending quotes and customer approval (EPIC-06)

Delivered in three slices: 6A sending API, customer link and worker email; 6B staff and customer screens; 6C PDFs. Automated tests: 381 unit/integration (domain 43, contracts 9, database 35, worker 7, API 287) and 29 Playwright E2E.

| Area    | Outcome and deviations                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| QUO-003 | Preview and send run the same server code (`buildQuoteSnapshot`), so the preview is exactly what is issued. Sending freezes revision N in `quote_revisions` (no UPDATE/DELETE grants), moves the quote to `sent`, replaces the customer link and optionally emails it through the outbox. PDFs (pdfkit, embedded DejaVu fonts, PNG/JPEG logo) are rendered on request from the frozen snapshot for staff, the draft preview and the customer; nothing is cached, so a PDF always matches its revision. Internal notes and costs never enter the snapshot. |
| QUO-004 | The customer opens `/portal/quote#token`; the token stays in the URL fragment and in POST bodies, so it never reaches access logs, and only its SHA-256 hash is stored. The customer can approve, ask for changes (comment required) or decline, always naming the revision they read; a superseded revision returns 409 `revision_superseded`. Each response records signer name, IP, user agent and time, is audited with the customer as actor and notifies staff through the outbox. Responses are rate-limited per link and IP.                      |
| C-1     | Revising a sent quote returns it to draft and the next send issues revision N+1; earlier revisions stay viewable and downloadable.                                                                                                                                                                                                                                                                                                                                                                                                                        |
| C-4     | First and last viewed times are engagement fields, not statuses; the first view is audited.                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Expiry  | A quote past its expiry date is marked `expired` when it is next opened or answered (system audit entry). **A scheduled worker sweep that expires untouched quotes is deferred** to the jobs/scheduling work.                                                                                                                                                                                                                                                                                                                                             |
| Extra   | Revoke and re-share links; revisions list, link state and responses on the quote page; download buttons for staff and customers.                                                                                                                                                                                                                                                                                                                                                                                                                          |

### 7.7 Sprint 7 delivery record — jobs and visits (EPIC-07)

Delivered in two slices: 7A jobs API (migration `0014_jobs`) and 7B staff screens. Automated tests: 432 unit/integration (domain 52, contracts 9, database 35, worker 7, API 329) plus Playwright E2E for jobs.

| Area      | Outcome and deviations                                                                                                                                                                                                                                                                                                                         |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| JOB-001   | Jobs are created directly, from a request (`request.convert`; the request row is locked and moves to `converted`) or from an approved quote. New jobs start `ready`, or `draft` if asked. Shared line-item editor and server-side totals reuse the quote code.                                                                                 |
| QUO-005   | `POST /quotes/{id}/convert-to-job` locks the quote, copies the issued revision's lines, terms and tax rate, and moves the quote to `converted`. A partial unique index (`jobs_org_quote_unique`) makes conversion idempotent: a second attempt returns 409 `quote_already_converted` naming the job; the concurrent test gets exactly one 201. |
| JOB-002   | Priority, expected duration, instructions with an explicit "customer can see" flag. Lifecycle is explicit actions only (mark ready, hold, resume, cancel; hold and cancel need a reason). `scheduled` is derived from visits. Cancelling a job cancels its open visits.                                                                        |
| JOB-003   | A job has many visits; each visit stores a UTC window plus an IANA time zone (DST-safe wall-time conversion in `@fsm/domain`), and many technicians through `visit_assignments` (soft removal keeps history). Technicians with only `job.read_assigned` see just the jobs they are assigned to.                                                |
| REQ-003   | The job path from a request is now live alongside the quote path from Sprint 5.                                                                                                                                                                                                                                                                |
| Deviation | Completion (JOB-005), notes/attachments/timeline (JOB-004) and the scheduling calendar (EPIC-08) are not in this sprint. Under PRD v1.1, job attachments and photos move to the Work Project media domain (§12).                                                                                                                               |

### 7.8 Sprint 8 delivery record — Work Projects and media foundation (E-VIS-01)

The first PRD v1.1 sprint, delivered in two slices: 8A API, migration `0015_work_projects_media` and the worker pipeline; 8B project screens.

Automated tests: 494 unit/integration (domain 62, contracts 9, database 35, worker 11, API 377) and 33 Playwright E2E. The worker now runs during E2E.

| Area    | Outcome and deviations                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C.1     | Every job gets its primary Work Project in the job's own transaction; a unique index allows one per job, and existing jobs were backfilled. Standalone projects (inspection, warranty, site record) can be created, completed, archived and restored. **Deviation:** projects have no separate code; job projects carry the job number in their name.                                                                                                |
| VIS-001 | Office upload is live. The browser gets a signed PUT bound to the exact type and size, then confirms; the API checks size and sniffs the bytes. Disguised files are marked failed and stay visible, and their bytes are deleted. Assets carry project, job, visit, uploader, device capture time and upload state. Moving an asset to another project needs `project.manage` and a reason, and is audited on both feeds. Field capture comes in S11. |
| VIS-002 | Videos (MP4, MOV, WebM) and PDFs upload and play or download from the original. No transcoding (C-15).                                                                                                                                                                                                                                                                                                                                               |
| VIS-003 | Device-reported time, time-zone offset and optional coordinates with accuracy and source are stored apart from server times. The office uploader never sends a location; consented location capture comes with the field capture workspace (S11).                                                                                                                                                                                                    |
| VIS-004 | Client-generated asset ids make retried upload sessions idempotent; the full offline queue is S11.                                                                                                                                                                                                                                                                                                                                                   |
| VIS-005 | Originals are immutable: a trigger blocks any change to object, type, size or checksum after confirmation. The worker verifies SHA-256, then writes EXIF-free WebP thumbnail and preview derivatives, recording each recipe for provenance. Public export derivatives arrive with share links (S14).                                                                                                                                                 |
| VIS-011 | Project activity feed (media and job events, newest first); library filters by type and category.                                                                                                                                                                                                                                                                                                                                                    |
| VIS-034 | Archive hides an asset and keeps the original and its row; only `media.delete` (Owner/Admin) can archive. Retention policies and legal hold are P1.                                                                                                                                                                                                                                                                                                  |
| C.9     | Six new permissions, seeded into role templates and added to existing organizations by migration. Technicians see only the projects of jobs they are assigned to and edit only their own uploads.                                                                                                                                                                                                                                                    |
| UX      | Projects directory, project detail (photos, videos and files; activity; details), and an accessible viewer: arrow-key navigation, caption as text alternative, device and server metadata kept apart, checksum shown. The job page links to its project.                                                                                                                                                                                             |

### 7.9 Sprint 9 delivery record — organizing and discussing media (E-VIS-03)

Delivered in slices. **9A** added migration `0016_media_tags_comments`, tags, labels, comments and search. **9B** added migration `0017_media_annotations_comparisons`, markup and before/after pairs. **9C** added migration `0018_media_albums`, albums, per-item bulk actions and the company photo feed.

Automated tests after 9C: 553 unit/integration (domain 62, contracts 9, database 35, worker 11, API 436) and 35 Playwright E2E.

| Area    | Outcome and deviations                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| VIS-012 | Media tags form one organization vocabulary, matched without regard to case; anyone who may edit an asset may tag it, and every change is audited with tag names. Project labels are set as a whole by `project.manage` and filter the directory. Folders and saved filters are P1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| VIS-018 | Comments on a project or on one photo, optionally pinned to a point (stored as fractions of width and height, so derivatives agree). Withdrawing clears the text but keeps the comment's place; the application role cannot delete comments. Mentions and notifications are P1 (C-12).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| VIS-033 | Library search: each word must prefix-match the caption or file name (GIN full-text index) or start a tag name. Tag filter alongside type and category. OCR search is P1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| VIS-009 | Markup is an append-only series of revisions of vector shapes with coordinates as fractions of the image, so it fits every derivative. Tools: arrow, line, rectangle, circle, pen, highlighter, text and numbered marker; undo and clear before saving. Saving needs the revision it started from, so a concurrent save is a conflict, never an overwrite. Earlier revisions can be viewed and restored as a new revision. Pinned comments record the revision they were made against. Whether customers may see markup is a `media.manage` decision. **Deferred:** blur/redaction and the flattened export derivative come with share links and reports (S14), because a blur that exists only on screen would be misleading while the original is downloadable. Measurement notes are P1. |
| VIS-007 | Before/after pairs join two photos of one project, with name, caption and report order. Side by side is the default and the accessible alternative to the slider, whose range input announces the split. Approval for customers needs `media.manage`. **Deviation:** a pair is one row with before and after columns rather than a set with items; multi-step sequences are P1. Links to checklists and report sections arrive with those features (S12, S14).                                                                                                                                                                                                                                                                                                                              |
| VIS-013 | Albums group a project's media without moving it; an asset can sit in several albums, and the cover is the newest live photo. Bulk actions (tag, untag, set category, add to or remove from an album, move, archive; up to 100 items) run each item in its own savepoint, so one refused item never blocks the rest, and the result lists what succeeded and what was skipped and why. Every item is audited exactly as the single action would be. Moving a photo removes it from its albums and archives pairs that contain it. **Deferred:** bulk download, share links and customer galleries need revocable links and come in S14.                                                                                                                                                     |
| VIS-011 | Company photo feed across every project the user may see, newest first, filtered by search, type, category, tag, uploader and date range (in the organization's time zone), linking each item to its project viewer.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| UX      | Viewer gains tag chips, a comment thread and "Mark a point on the photo"; tiles show comment counts; the project page has a discussion thread and labels; the directory shows labels and filters by them. Pinning a point needs a pointer; comments without a point work from the keyboard.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

### 7.10 Sprint 10 delivery record — scheduling and dispatch (EPIC-08)

Delivered in two slices. **10A** added migration `0019_scheduling`, the availability engine and the dispatch API. **10B** added the dispatch board, booking with live conflict checks, time off and team profiles.

Automated tests after 10B: 584 unit/integration (domain 67, contracts 9, database 35, worker 11, API 462) and 37 Playwright E2E.

| Area     | Outcome and deviations                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SCH-001  | Dispatch board: rows are technicians (plus an "Unassigned" row), columns are the organization's calendar days, in day or week view, with a technician filter. Each cell shows that person's working hours or "Not working", their time off and blocks, and their visits; cancelled visits stay visible, struck through. A resource-by-day table was chosen over a time grid because it reads well with a screen reader and on narrow screens; a drag-and-drop time grid is a later enhancement.                                                                                                                            |
| SCH-002  | Booking, moving and staffing use the existing visit routes, each one transaction with audit. Moving and adding technicians in one dialog is two calls; if the second fails the dialog says "Partly saved". **Deferred:** notifying affected people of schedule changes comes with NOT-001 (S15).                                                                                                                                                                                                                                                                                                                           |
| SCH-003  | `@fsm/domain` works out conflicts for a window: other booked visits, time off, blocks and time outside working hours, each with a sentence in the organization's time zone. Overlaps, time off and blocks are refused with `409 schedule_conflict` and the details; working hours only warn. `schedule.override_conflict` with a reason books anyway, audited as `visit.conflict_overridden` with what was overridden. A per-person advisory lock serializes check and write, so of three simultaneous bookings exactly one wins. The board checks while the dispatcher types, so conflicts are visible before confirming. |
| SCH-004  | Queue of unscheduled visits, booked visits with nobody assigned, overdue visits (end passed, still scheduled or dispatched) and open jobs with no open visit, most urgent first, with true counts beyond the first 100.                                                                                                                                                                                                                                                                                                                                                                                                    |
| SCH-005  | Working intervals are resolved day by day in the time zone, so 08:00–17:00 stays 08:00–17:00 across daylight-saving changes (tested). Time off and manual blocks are cancelled, never deleted; adding one over booked work reports the clashing visits without moving them. Time off is recorded as approved; a request-and-approve flow is P1.                                                                                                                                                                                                                                                                            |
| TEAM-001 | Member profiles gain job title and skills (case-insensitive duplicates dropped). Inactive members already cannot be assigned. Skills feed technician suggestions (SCH-007, P1).                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| TEAM-002 | A personal working week overrides the organization's business hours for scheduling; edits need `users.manage`, use version checks and are audited with before and after values.                                                                                                                                                                                                                                                                                                                                                                                                                                            |

### 7.11 Sprint 11 delivery record — technician PWA, field capture and offline queue (EPIC-09, E-VIS-02)

Delivered in two slices. **11A** added migration `0020_field_execution` (`field_operations`, `time_entries`), the field API and office time-entry corrections. **11B** added the installable technician app, the visit workspace and the durable write queue.

Automated tests after 11B: 607 unit/integration (domain 70, contracts 9, database 35, worker 11, API 482) and 38 Playwright E2E. The exit gate passed end to end in the browser: with the network off, a technician marked "On my way" and "Arrived", saved a note and added 30 photos and a video. Back online, everything synced in order, exactly once.

| Area    | Outcome and deviations                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TEC-001 | `/field/today` lists the caller's assigned visits: today, then the next 7 days, plus any still under way from earlier. Days are the organization's calendar days. The API returns only visits the caller is assigned to.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| TEC-002 | The visit view has customer and site contact as tap-to-call and email links, the address with a directions link, access instructions, visit and job instructions, and service items without prices. Internal job instructions are labelled "not shared with the customer". Prices, costs and other customers' data are not in the field contract.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| TEC-003 | Status actions follow `@fsm/domain` rules: on my way, arrived, start work, complete. Completing needs `visit.complete_assigned`. Notes go to the job's project feed. Photos are project media (C-13). Every write carries a device-generated operation id, and a replay returns `replayed: true` and changes nothing. A reused id with a different payload gets `409 operation_conflict`. **Checklists:** S12.                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| TEC-004 | Travel and on-site time entries open and close from the actions, at the time the action happened on the device. A device clock more than 5 minutes ahead, or an action older than 7 days, is refused. Office corrections need `job.update` and a reason, use version checks, and are audited as `time_entry.edited` with before and after values.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| TEC-006 | The app installs from a web manifest. A service worker caches built assets and serves an offline page for field pages, but does not store page HTML or API data, because those hold customer details. The offline read cache is P1 and will be wiped on sign-out. Changes go to an IndexedDB queue first and are sent oldest first, one at a time. Network errors, 408, 429 and 5xx retry with backoff, and the backoff is skipped when the connection returns. Other refusals are marked failed and stay visible with the server's reason, with "Try again" or a confirmed "Discard". Nothing leaves the queue until the server accepts it. The header always shows "All changes saved", "N waiting to sync" or "N failed to sync", and links to `/field/sync`. The queue is per device, not per user; a change queued by another user is refused by the server and shows as failed. |
| VIS-001 | Field capture: the camera input (rear camera, several files at once) or the device picker. Unsupported types and oversize files are rejected before queueing, with the reason shown. Photos are filed against the job's project and the visit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| VIS-002 | Videos queue and upload like photos, within the C-15 size limit. There is no in-app recorder; the device camera app records.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| VIS-003 | The device's capture time (file time) and time-zone offset are sent. Location is added only when the technician turns on "Add my location to new photos". The choice is remembered on the device, one position is taken per batch with a 5 s timeout, and no position is sent if location is refused (C-17).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| VIS-004 | Each queued capture keeps its bytes, SHA-256 and client asset id in IndexedDB. Resuming after a crash or a lost response repeats an idempotent sequence: upload session, PUT (skipped when the bytes are already stored), complete. A retry never creates a second asset (E2E: 31 captured, 31 stored).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

### 7.12 Sprint 12 delivery record — checklists, completion requirements, signatures and tasks (EPIC-07, EPIC-09, E-VIS-05)

Delivered in two slices. **12A** added migration `0021_checklists_signatures_tasks` (checklist templates and immutable published versions, runs, responses, signatures, project tasks), the checklist, signature and completion API, and the field operations for them. **12B** added project tasks, the office screens (checklist builder, job requirements panel, project tasks) and the field checklist, signature pad and task list, all through the offline queue.

Automated tests after 12B: 689 unit/integration (domain 74, contracts 9, database 35, worker 11, API 560) and 41 Playwright E2E. The exit gate passed in the browser: a required checklist blocked completion in the office and in the field. It was cleared either by evidence (a technician, offline, answered, added the required photo, submitted, captured a signature and completed the visit; everything synced once) or by audited exceptions with reasons. An owner override needed a reason, which was recorded with what was missing.

| Area    | Outcome and deviations                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| VIS-016 | Templates in Settings → Checklists (`checklist.template.manage`). Field types: instruction, yes/no, short and long text, number, choose one, choose any, date, photo evidence (with a minimum count). The draft is edited freely. Publishing snapshots an immutable version, and a run keeps the version it started with. Templates are archived, not deleted. **Deviation:** the conditional-logic builder is P1, as in the PRD.                                                                              |
| JOB-004 | Checklists start on the job page, for the whole job or one visit, required or optional (`job.update`). Answers, exceptions, submissions, reopen and cancel (with reasons) are versioned and written to the job's history. Timeline and attachments remain the Work Project (C-13).                                                                                                                                                                                                                             |
| JOB-005 | Completion is blocked by required checklists not submitted, by a missing signature when the job asks for one, and by open visits. Blockers are listed on the job page and returned as `409 completion_blocked`. `job.complete_override` can record an exception per field, or complete with a reason over checklist and signature blockers. Open visits can never be overridden. Overrides are audited as `job.completed_with_override` with the reason and what was missing, and the reason shows on the job. |
| TEC-003 | Checklist answers (including photo evidence captured into the project first) and submissions are queued with operation ids like other field writes, and are shown optimistically. "Complete visit" stays disabled while the visit's required checklists are unsubmitted, and the server checks again.                                                                                                                                                                                                          |
| TEC-005 | An on-screen signature pad with the signer's name, role (customer, site contact, other), what they are signing for and the statement shown to them. It is stored as an immutable PNG (8 B–300 KB) with a SHA-256 checksum, and audited as `signature.captured`. Signatures cannot be updated or deleted at the database level. **Deviation:** legal review of the signature wording is still open (§9.2).                                                                                                      |
| VIS-015 | Project tasks with title, details, priority, assignee, due date and an optional visit, photo and anchor point. `task.manage` creates and edits them. Assignees may tick their own tasks done or reopen them. The project page lists them, and the field visit shows the technician's open tasks. **Deviation:** placing an anchor on a photo in the viewer is P1; the API accepts anchors. Changing a task in the field needs a connection (not queued).                                                       |

### 7.13 Sprint 13 delivery record — invoices and manual payments (EPIC-10)

Delivered in two slices. **13A** added migration `0022_invoices` (invoices, line items, customer links, append-only payments), the invoice and payment rules in `@fsm/domain`, the invoice API and PDF, and the worker's invoice email. **13B** added the office screens (invoice list, editor, detail with payments, document preview), invoicing from the job page, the customer's invoices tab with the outstanding balance, the customer invoice page and the payment-terms setting.

Automated tests after 13B: 739 unit/integration (domain 80, contracts 9, database 35, worker 11, API 604) and 43 Playwright E2E. The exit gate passed in the browser: a job was invoiced from its page, edited, issued and emailed. A partial payment showed the invoice as partially paid, an overpayment was refused, and the final payment made it paid. The customer saw the document, payments and a zero balance through their link, with no internal notes. A manual invoice was voided with a reason, and its link stopped working.

| Area    | Outcome and deviations                                                                                                                                                                                                                                                                                                                                                                        |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FIN-001 | Manual invoices (`invoice.create`) with the quote line editor. The due date defaults to today plus the new Settings → Business "Invoices due after (days)" (default 14; 0 means due on receipt).                                                                                                                                                                                              |
| JOB-006 | "Create invoice" on the job page bills the whole job (copying its lines, costs and tax rate) or one visit (starting empty, titled "… (visit N)"). A job or visit is never billed twice while a non-void invoice covers it (`409 already_invoiced`). Draft and cancelled jobs cannot be invoiced.                                                                                              |
| FIN-002 | Issuing (`invoice.issue`) dates the invoice in the organization's calendar, freezes the customer document and makes the invoice immutable. Database triggers refuse content changes after issue and line changes outside drafts. Customer links work like quote links: the token sits in the URL fragment, only its SHA-256 is stored, and a new link or "Turn off link" revokes the old one. |
| FIN-003 | "Record payment" (`payment.record`) with amount, method, date (not in the future), reference and notes. Each dialog sends one idempotency key, so a retry records nothing new. Payments are append-only at the database level, and `paid_minor` is maintained by a trigger. **Deviation:** online card payments are FIN-006 (waiting on D-4).                                                 |
| FIN-004 | Only the lifecycle (draft, issued, void) is stored. Partially paid, paid and overdue are derived from payments and the due date in the organization's time zone (C-3), and the list filters by them, including "Outstanding".                                                                                                                                                                 |
| FIN-005 | Any number of partial payments. Their sum can never exceed the total (API `422 exceeds_balance` and a database check). Void (`invoice.void`, with a reason) is allowed only before any payment. **Deviation:** refunds and credit notes are FIN-007 (P1).                                                                                                                                     |
| CUS-002 | `/portal/invoice#token` shows the document, amount due or paid status, the payments received, and a PDF download. First and last views are recorded and shown on the invoice. Internal notes and costs are never sent.                                                                                                                                                                        |

### 7.14 Sprint 14 delivery record — photo reports and customer share links (E-VIS-06)

FIN-006 (online card payments) stays waiting on founder decision D-4, so this sprint took the next item of §12.5. Delivered in three slices. **14A** added migration `0023_reports_sharing`, the `report.create`, `report.approve` and `share.manage` permissions, the report API and the worker's PDF renderer. **14B** added share links for approved report revisions and photo galleries, with the public view, PDF, passcodes, access history and the share email. **14C** added the project's Photo reports and Customer links panels, the report builder with revisions and approval, the share dialog and the public `/share` page.

Automated tests after 14C: 873 unit/integration (domain 166, contracts 9, database 35, worker 14, API 649) and 44 Playwright E2E. The exit gate passed in the browser. Two processed photos went into a report, which was saved, generated and rendered by the worker. The revision was approved, downloaded and shared behind a passcode. A signed-out visitor was refused with a wrong passcode, then saw the report and downloaded its PDF. The team saw both visits and the refused attempt in the link's history. A one-photo gallery link was then shared, opened and turned off, after which the visitor was refused.

| Area    | Outcome and deviations                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| VIS-021 | A report draft (template: completion, inspection, progress or damage; title; summary; cover job facts on or off) holds up to 60 ordered photos and before/after pairs with captions. "Generate revision" freezes an immutable snapshot and leaves out photos that are not ready or are archived, markup not marked shareable, and pairs not approved for customers. The worker renders an A4 PDF with markup drawn in and the title, revision and page number in every footer. A revision is approved (`report.approve`) only once its PDF exists; approving supersedes the previous one. Withdrawing needs a reason and turns off the revision's links. Database triggers keep the content and rendered PDF unchangeable and allow one approved revision per report. **Deviation:** custom templates, a logo-placement editor and report emailing wait for the P1 builder. |
| VIS-019 | `share.manage` creates links to an approved report revision or to chosen photos. Every link expires (default 30 days, at most 365). The token sits in the URL fragment, and only its SHA-256 is stored. An optional passcode is stored as a scrypt hash, and guessing pauses after 10 wrong tries per link and client. Every attempt is logged (viewed, downloaded, or refused as expired, turned off or wrong passcode) with a keyed hash of the client address, and staff see this history. Galleries freeze captions and the shareable markup revision when shared, and photos archived later stop showing. Recipients never see addresses beyond the cover, GPS, file names or staff details beyond the preparer. Links cannot be edited, only turned off. **Deviation:** guest uploads through a link are P1 (E-VIS-07).                                               |

### 7.15 Sprint 15 delivery record — notifications, dashboard and reports (EPIC-11, EPIC-12)

Delivered in four slices. **15A** added migration `0024_notifications`: a delivery log of notification messages, member preferences, the organization's customer-email switch and each customer's service-email consent. Every existing email now goes through one queueing helper, and new notices tell staff about visit changes, customers about bookings, and a quote's creator about the customer's response. **15B** added Settings → Notifications (my emails, customer emails, a test email and the delivery log) and the consent checkbox on the customer form. **15C** added the dashboard and report API with CSV exports. **15D** added the Overview dashboard, the Reports screens and the CSV download, and enabled the Reports menu item. Reporting needed no migration: the queries use the existing organization-scoped indexes, so the reporting migration planned in §4 was not needed. Query plans are checked again with beta data volumes.

Automated tests after 15D: 933 unit/integration (domain 168, contracts 9, database 35, worker 19, API 702) and 47 Playwright E2E. The exit gate passed in the browser. A member turned off quote-response emails. An owner switched on customer visit emails, which the audit log recorded, and sent a test email; the delivery log showed the worker's attempt as sent or failed. A customer created without service-email consent showed as opted out. On the dashboard, a booked visit with nobody assigned, a ready job, a sent quote and an unpaid invoice each showed up in the right figure. Custom dates changed the period figures. Each figure opened a report listing the same records, and the CSV export matched the rows on screen.

| Area    | Outcome and deviations                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NOT-001 | Templates for invitations, quotes, invoices, share links, visit changes (staff and customer), quote responses and test emails. Each message is queued through the outbox after the change commits, so sending never blocks the request. The log records queued, sent, failed or suppressed. The worker records each attempt, with addresses removed from error text, and never sends the same message twice. **Deviation:** the email provider is still decision D-6; any SMTP service works meanwhile. |
| NOT-002 | Members switch off "My schedule" and "Quote responses" emails; messages that are part of the work itself (invitations, documents sent on request) cannot be switched off. Customer visit emails are off until an owner or admin turns them on, and a customer who declined service emails is skipped. Opt-outs are checked before queueing and logged as suppressed with the reason. **Deviation:** lawful basis per market needs legal review before launch in each country.                           |
| SCH-002 | Staff hear when they are put on or taken off a visit, or when their visit is booked, moved, unscheduled or cancelled; the person making the change is not told. Customers hear about bookings, moves and cancellations only.                                                                                                                                                                                                                                                                            |
| REP-001 | Overview shows figures that need attention now and figures for a period (this month by default, presets or custom dates up to 366 days), each with its definition and a link to the records it counts. Each section needs the matching read permission, and money is totalled per currency, never converted. **Deviation:** PRD 16.1 also lists completion rate, time to schedule, time to invoice and technician utilization; these are not in REP-001 and wait for the P1 reporting work.             |
| REP-002 | Visit, job, quote and invoice reports with date and status filters in the organization's timezone, 500 rows on screen and a CSV export of up to 10,000 rows (`409 export_too_large` beyond that). Exports need `data.export`, use the same filters as the screen, show local times with the timezone and are audited. **Deviation:** no branch or team breakdown until branches ship (ORG-005, P1).                                                                                                     |

**Metric definitions (PRD 16.3).** Each figure is computed by the same API filter as the report it opens, so a dashboard number, the report total and the export always agree. A period runs from `from` 00:00 to the end of `to` in the organization's timezone. "Now" figures ignore the dates. The owner is the role that relies on the figure; changing a definition needs the product owner's approval and a test change.

| Metric              | Formula                                                                                                  | Source                                                 | Time-zone rule                                   | Drill-down                                      | Owner      | Test fixture                      |
| ------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------ | ----------------------------------------------- | ---------- | --------------------------------- |
| Scheduled visits    | Visits starting in the period, any status except cancelled                                               | `job_visits.start_at`, `status`                        | Period in the organization's timezone            | Visit report, the period, "All but cancelled"   | Operations | API: New York day boundaries; E2E |
| Unassigned visits   | Visits unscheduled or booked but not finished, with no active assignment (one person makes a crew count) | `job_visits.status`, `visit_assignments.status`        | Now                                              | Visit report, "Open", "Nobody assigned"         | Operations | API; E2E                          |
| Jobs to schedule    | Jobs in status ready (a job with a booked visit becomes scheduled)                                       | `jobs.status`                                          | Now                                              | Job report, "Ready"                             | Operations | API; E2E                          |
| Open / new requests | Requests new, contacted, qualified or quoted / requests still new                                        | `requests.status`                                      | Now                                              | Requests list, "Open" / "New"                   | Office     | API                               |
| Quote pipeline      | Count and total per currency of drafts; sent or changes requested; approved and not converted            | `quotes.status`, `total_minor`, `currency`             | Now                                              | Quote report, "Draft" / "Awaiting" / "Approved" | Sales      | API: one quote per stage; E2E     |
| Quotes sent         | Quotes whose first revision was sent in the period (the cohort)                                          | `quote_revisions.issued_at` of revision 1              | Period                                           | Quote report, the period                        | Sales      | API; E2E                          |
| Approval rate       | Quotes in the cohort approved or converted since, divided by the cohort; none when nothing was sent      | as above, `quotes.status`                              | Period                                           | Quote report, the period, "Won"                 | Sales      | API: 1 of 2 = 50 %; E2E: 0 of 1   |
| Invoices issued     | Invoices issued in the period and not voided; count and invoice totals per currency                      | `invoices.issue_date`, `lifecycle`, `total_minor`      | The issue date is already the organization's day | Invoice report, the period, "Issued"            | Finance    | API; E2E                          |
| Outstanding balance | Issued invoices not fully paid; total minus payments per currency                                        | `invoices.total_minor`, `paid_minor` (sum of payments) | Now                                              | Invoice report, "Outstanding"                   | Finance    | API: part-paid invoice; E2E       |
| Overdue balance     | Outstanding invoices due before today                                                                    | as above, `due_date`                                   | "Today" in the organization's timezone           | Invoice report, "Overdue"                       | Finance    | API: back-dated invoice           |

From Sprint 8 the order follows §12.5, which folds the PRD v1.1 visual-documentation foundation into PRD §18.1. Every requirement is mapped in the [traceability matrix](02-requirements-traceability.md).

---

## 8. Test strategy

| Layer         | Tooling                                                                               | Runs                             | Notes                                                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Unit          | Vitest                                                                                | every PR                         | `packages/domain`: money/tax rounding (property-based with `fast-check`), state machines (every allowed/forbidden transition), permission matrix |
| Integration   | Vitest + real Postgres (Compose / CI service) as `fsm_app`                            | every PR                         | **No DB mocks** for tenancy, transactions, idempotency or allocation; each test in a rolled-back transaction or a fresh schema                   |
| Contract      | OpenAPI drift check, `oasdiff`, webhook-signature tests                               | every PR                         | Provider webhooks replayed from recorded fixtures                                                                                                |
| E2E           | Playwright (desktop + mobile viewport), `--trace off` by default                      | every PR (smoke), nightly (full) | PRD §17.2 scenarios as named specs                                                                                                               |
| Security      | Generated tenant-escape suite, token leakage tests, role-escalation tests             | every PR                         | Beta-gate blocker                                                                                                                                |
| Resilience    | Fault injection: Mailpit down, duplicate webhooks, queue retries, network drop in PWA | nightly                          |                                                                                                                                                  |
| Accessibility | `@axe-core/playwright` on every page in E2E                                           | every PR                         | WCAG 2.2 AA target; manual keyboard pass per epic                                                                                                |

**Traceability:** test titles carry requirement IDs, e.g. `it('[ORG-003] rejects an expired invitation')`. `pnpm req:coverage` scans test names and updates the status column of the traceability matrix. A requirement is marked **Done** only when every acceptance clause has at least one passing test, following the PRD A.3 Definition of Done.

---

## 9. Founder / product-owner decisions

### 9.1 Blocking the first three sprints

| ID      | Decision                                                                                                                                                       | Blocks                                                 | Recommended default                                                                                                                                                                                                                                                                                         |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **D-A** | **Authentication approach:** self-hosted auth library inside the API (e.g. Better Auth on our Postgres) vs. managed identity provider (Clerk / Auth0 / WorkOS) | Sprint 2 (PLAT-007)                                    | **Self-hosted library** with email+password and magic link, plus TOTP MFA for owners/admins before public launch. User data stays in our DB, there is no per-MAU cost, and the PRD `/auth/*` endpoints map directly. A managed IdP is the better choice if enterprise SSO/SAML is expected within 12 months |
| **D-B** | **Hosting target** for staging (e.g. a managed container platform + managed Postgres + S3-compatible storage)                                                  | Sprint 1 CI deploy step only. Local dev is not blocked | Choose by Sprint 1 day 5; until then CI builds images without deploying                                                                                                                                                                                                                                     |

### 9.2 Needed later (not blocking Sprints 1–3)

| ID  | Decision (PRD §19.2)                                                          | Needed before                                               |
| --- | ----------------------------------------------------------------------------- | ----------------------------------------------------------- |
| D-1 | Launch jurisdiction → tax display, rounding rule, invoice numbering/retention | Sprint 4 (catalog tax codes); hard stop before EPIC-10      |
| D-2 | Pilot industries (2–3) → templates and checklist defaults                     | EPIC-07 checklists (~Sprint 8)                              |
| D-3 | Working product name                                                          | Public marketing only. Code uses `fsm`                      |
| D-4 | Customer payment provider                                                     | EPIC-10 (~Sprint 10); manual payments ship regardless (C-7) |
| D-5 | SaaS subscription billing provider                                            | Paid beta                                                   |
| D-6 | Email provider (transactional)                                                | EPIC-11; Mailpit locally until then                         |
| D-7 | Rulings on C-1 … C-11 above                                                   | Before the epic that each one touches                       |

---

## 10. Key risks for the build

| Risk                             | Mitigation in this plan                                                                                                                      |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Tenant leakage (Critical)        | Composite FKs + scoped repositories + RLS + generated escape suite from Sprint 2                                                             |
| Financial correctness (Critical) | `packages/domain` money with property tests; immutable revision/issue snapshots; idempotency table; allocation invariants as DB check + test |
| Scheduling model too simple      | Job / visit / assignment tables separate from the first migration; §17.2 multi-visit/multi-tech scenario tested in EPIC-07                   |
| Scope creep                      | Traceability matrix is the scope; anything not in it needs a PRD change                                                                      |
| PWA data loss                    | P0 write queue with operation IDs (C-2); real-device test matrix chosen with pilot users                                                     |
| Team-size assumption             | The 28-week plan in PRD §18.1 assumes 4–6 engineers. With fewer engineers the plan holds and the timeline stretches                          |

---

## 11. What happens after review

Once this plan and the rulings on D-A / C-1…C-11 are approved:

1. Sprint 1 tickets are implemented on feature branches, one reviewable PR per ticket.
2. Then the Sprint 2 vertical slice is built as database → API → UI → tests → docs.
3. Each epic starts with the PRD A.2 pre-coding brief (objective, IDs, journeys, migrations, endpoints, permissions, tasks, tests, files).

---

## 12. PRD v1.1 adoption — visual field documentation (Appendix C)

PRD v1.1 (10 Dec 2026) is the governing specification from Sprint 8 onward. A word-level comparison with v1.0 shows that sections 1–19 and Appendices A–B are unchanged apart from document control. The change is the new, normative **Appendix C, Visual Field Documentation & Jobsite Collaboration Suite**. This section records how Appendix C enters the plan. Appendix C's instruction is followed throughout: the visual suite is **part of the FSM record**, joined to customers, jobs, visits, quotes, invoices and customer history, and is never a separate media app. Competitor research in C.18 maps capability categories only. No third-party code, copy, branding, screenshots or visual design is used.

### 12.1 Domain rules

- **Work Project.** Every job gets exactly one primary Work Project, created in the same transaction as the job (backfilled for existing jobs). The project carries the job's customer and service location and outlives its visits, crews and phases. A project can also be created on its own (inspection, warranty, site record) and linked to a job later. Project Groups (P1) contain projects without duplicating them.
- **Media.** A media asset belongs to one project and may also name the job and the visit it was captured on. Originals are immutable (stable object key and SHA-256 checksum). Thumbnails, redactions, watermarks and exports are **derivatives** with provenance back to the source and the settings used. Annotations are revisioned vector overlays, not edits to pixels.
- **Metadata.** `captured_at` (device), `uploaded_at` (server), time-zone offset, uploader, project and visit are recorded. Coordinates are recorded only with consent and with accuracy and source, and are never invented. Device-reported values are kept separate from server-observed values.
- **External access.** Share links expose a constrained projection: token hash stored, expiry, revocation, access log, rate limit. They reuse the pattern from the quote link (§3.4). A share link never creates an authenticated session.
- **Single financial ledger (VIS-031).** Price book, proposals, invoices and payments stay in the core FSM tables. The visual suite references them and never duplicates them.

### 12.2 Entity model additions (C.7)

Every new table follows §4 conventions: an `organization_id` composite FK, RLS `tenant_access`, `set_updated_at`, no DELETE/TRUNCATE for the runtime role where history matters, and UUIDv7 keys.

| Migration (planned)        | Tables                                                                                                                                                                                                                                                                                                                                                                                 | Wave / sprint |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `0015_work_projects_media` | `work_projects` (job_id unique, customer, location, code, status, timezone, archived_at), `media_assets` (project, job, visit, kind, object_key, checksum, content type, size, captured/uploaded at, device metadata, lat/lng/accuracy/source, processing status, privacy class, caption), `media_variants` (derivative key, purpose, source asset, settings), `media_upload_sessions` | P0 / S8       |
| `0016_media_organization`  | `media_tags`, `media_asset_tags`, `project_labels`, `media_albums` + items, `media_comments`, `media_annotation_revisions`, `media_comparison_sets` + items                                                                                                                                                                                                                            | P0 / S9       |
| `0017_tasks_checklists`    | `project_tasks`, `task_assignees`, `checklist_templates`, `checklist_template_versions` (immutable once published), `checklist_runs`, `checklist_responses` (evidence links to media), `signatures`                                                                                                                                                                                    | P0 / S12      |
| `0018_documents_sharing`   | `project_documents`, `document_revisions` (PDF key, source media refs, draft/pending review/approved/shared/superseded/revoked), `share_links`, `share_link_permissions`, `share_access_events`                                                                                                                                                                                        | P0 / S14      |
| later                      | project groups/boards, guests/collaborators, mentions, watermark profiles, redactions, OCR, AI jobs/outputs/usage ledger, showcases/social/reviews, scans/measurements, integration connections/sync runs/webhooks                                                                                                                                                                     | P1–P3         |

The planned `attachments` table in migration row 0012 of §4 is dropped. Job and visit files are media assets of the job's project (C-13).

### 12.3 API contract additions (C.8)

Routes follow §5 conventions: Zod contracts, `/api/v1`, problem+json, If-Match versions, cursor pagination. P0 routes:

- **Projects:** `GET/POST /projects`, `GET/PATCH /projects/{id}`, `POST /projects/{id}/archive`, and `GET /jobs/{id}/project` (resolve).
- **Upload:** `POST /projects/{id}/media/upload-sessions` returns a presigned PUT bound to content type, length and key. Then `POST /media/{id}/complete` re-checks size, sniffs the MIME type, verifies the checksum, and queues derivative work.
- **Media:** `GET /projects/{id}/media` (filters: kind, tag, visit, category, date), `GET/PATCH /media/{id}`, and `POST /media/{id}/move` (audited project correction, VIS-001).
- **Media operations:** `POST /media/{id}/annotations`, `POST /media/{id}/tags`, `POST /media/comparisons`, `POST /media/bulk-actions`.
- **Comments:** `GET/POST /media/{id}/comments`, `GET/POST /projects/{id}/comments`.
- **Tasks and checklists:** `POST /projects/{id}/tasks`, `POST /checklist-templates` (+ `/publish`), `POST /projects/{id}/checklist-runs`, `POST /checklist-runs/{id}/submit`.
- **Documents:** `POST /projects/{id}/documents`, `POST /documents/{id}/generate` (asynchronous, through the worker), `POST /documents/{id}/approve`.
- **Sharing:** `POST /projects/{id}/share-links`, `POST /share-links/{id}/revoke`, and public `POST /public/share/media` (token in body).

AI, insights, marketing and integration routes arrive with their waves.

### 12.4 Permissions (C.9)

New keys in `@fsm/domain/permissions`, seeded into role templates. A data migration adds them to existing organizations' system roles.

| Key                                                                     | Owner/Admin | Dispatcher | Technician       | Finance | Read-only |
| ----------------------------------------------------------------------- | ----------- | ---------- | ---------------- | ------- | --------- |
| `project.read`                                                          | ✓           | ✓          | —                | ✓       | ✓         |
| `project.read_assigned` (projects of jobs with an active assignment)    | ✓           | ✓          | ✓                | ✓       | ✓         |
| `project.manage` (create, edit, archive, move media)                    | ✓           | ✓          | —                | —       | —         |
| `media.upload` (also caption, tag, annotate and comment on own uploads) | ✓           | ✓          | ✓ (assigned)     | ✓       | —         |
| `media.manage` (edit others' media, bulk actions, comparisons)          | ✓           | ✓          | —                | —       | —         |
| `media.delete` (archive originals; retention, legal hold)               | ✓           | —          | —                | —       | —         |
| `share.manage` (customer share links, revoke)                           | ✓           | ✓          | —                | ✓       | —         |
| `task.manage` / `checklist.template.manage`                             | ✓ / ✓       | ✓ / —      | — / —            | — / —   | — / —     |
| `report.create` / `report.approve`                                      | ✓ / ✓       | ✓ / —      | ✓ (assigned) / — | ✓ / ✓   | — / —     |

Appendix C's **Manager** role maps to the Admin template until branches (ORG-005) allow branch-scoped roles. Technicians never see other technicians' location history.

### 12.5 Re-sequenced delivery (C.3, C.15)

C.3 is non-negotiable: the P0 visual foundation ships with the core job lifecycle. Remaining sprints:

| Sprint | Scope                                                                                                                                                                                                                           | Exit gate                                                          |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| S8     | **E-VIS-01** Work Projects (auto-created for jobs, standalone), object storage upload sessions, immutable originals + checksum, worker thumbnails, project detail (overview, photos & videos, activity), job and customer links | Media uploads and downloads safely across tenants (C.16 #1)        |
| S9     | **E-VIS-03/04** media viewer, captions, categories, tags and labels, albums, feed filters, basic comments, non-destructive markup, before/after pairs                                                                           | Annotations survive reload; original checksum unchanged            |
| S10    | **EPIC-08** scheduling calendar, conflicts, working hours (SCH-001…005, TEAM-001/002)                                                                                                                                           | §17.2 scheduling scenarios                                         |
| S11    | **EPIC-09 + E-VIS-02** technician PWA, capture workspace, offline queue, resumable upload, location consent (TEC-001…006, VIS-001…004)                                                                                          | 30 photos + videos offline, no loss or duplicates                  |
| S12    | **E-VIS-05 + JOB-004/005** project tasks, reusable checklists with required evidence, completion requirements, signatures                                                                                                       | Checklist blocks completion until evidence or an audited exception |
| S13    | **EPIC-10** invoices and manual payments (FIN-001…005, CUS-002, JOB-006)                                                                                                                                                        | Allocation invariants                                              |
| S14    | **E-VIS-06 + FIN-006** photo report PDF, report states, secure customer share links; payment provider                                                                                                                           | Customer-ready completion report shared and revocable              |
| S15    | **EPIC-11/12** notifications, dashboards; VIS audit/retention basics; beta hardening                                                                                                                                            | Release gates §17 + C.17                                           |

This adds about one sprint to PRD §18.1. That is recorded as a risk, not absorbed by cutting tests. P1–P3 items (C.3) stay in the traceability matrix for the next releases.

### 12.6 Ambiguities raised by Appendix C (proposed resolutions applied unless overruled)

| #    | Issue                                                                | Proposed resolution                                                                                                                                                                                    |
| ---- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| C-12 | C.3 puts media comments in P0, C.15 puts comments in E-VIS-07 (P1)   | Plain project and media comments in P0; @mentions, notifications and external participants in P1                                                                                                       |
| C-13 | TEC-003 "photos" and the planned `attachments` table overlap VIS-001 | One media domain; TEC-003 photos are media assets of the job's project                                                                                                                                 |
| C-14 | VIS-001…034 carry no priority column                                 | Priority derived from the C.3 waves and C.15 epics (traceability matrix)                                                                                                                               |
| C-15 | Video "where the browser permits" but no transcoding target          | P0 stores and plays the original (MP4/WebM/QuickTime) through a signed URL, with a configurable size limit (default 250 MB) [ASSUMPTION]; transcoding and poster frames need an ffmpeg worker ADR (P1) |
| C-16 | C.10 malware scanning for documents                                  | P0 accepts images, video and PDF only, by sniffed type; a scanner interface is added before arbitrary document upload (P1) [DECISION NEEDED: scanner vendor]                                           |
| C-17 | Location capture default                                             | On when the device grants permission, with an organization policy to disable it; customer-facing exports strip GPS by default                                                                          |

### 12.7 QA and definition of done

- Each C.16 scenario becomes a tagged test in the sprint that delivers it. Tenant and project isolation of media (including object keys and derivatives) joins the §3.6 tenant-escape suite.
- C.17 adds these checks to the definition of done for every VIS requirement:
  - original/derivative separation and provenance
  - project authorization
  - upload/offline recovery
  - metadata privacy
  - accessible viewer controls: keyboard navigation, captions as alt text, a side-by-side alternative to any comparison slider
  - share permission rules and audit
  - usage accounting
  - capability fallbacks

### 12.8 Design-system additions

New components, built on the existing tokens:

- media grid and tile with upload-state chip (pending / uploading / synced / failed)
- media viewer with keyboard navigation
- annotation toolbar
- before/after comparison with a side-by-side fallback
- tag and label chips
- category picker
- share-link panel with expiry and revocation

Styling stays in the house design language; no competitor visual design is reproduced.
