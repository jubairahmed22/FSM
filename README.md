# FSM — Field Service Management Platform

Multi-tenant, web-first FSM SaaS for small and midsize field-service businesses: requests → quotes → jobs and visits → technician PWA → invoices and payments → reporting.

**Status:** Sprint 1 (platform foundation) delivered. Sprint 2 in progress: sign-up, sign-in, workspace onboarding, row-level tenant isolation, permission checks and email invitations are in; settings, role changes and the audit viewer are next. Getting started: [local setup](docs/runbooks/local-setup.md).

## Documents

| Document                                                                            | Purpose                                                                                                                 |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| [PRD v1.0](docs/prd/fsm-prd-v1.0.md) ([original .docx](docs/prd/fsm-prd-v1.0.docx)) | Product source of truth                                                                                                 |
| [Kickoff assessment and plan](docs/plan/01-kickoff-assessment-and-plan.md)          | Repo findings, architecture, tenant security, schema sequence, API strategy, Sprints 1–3, test strategy, open decisions |
| [Requirements traceability](docs/plan/02-requirements-traceability.md)              | Every PRD requirement → epic, sprint, migration, tests, status                                                          |
| [ADR-0002](docs/adr/0002-toolchain-and-contract-layer.md)                           | Toolchain versions and the route-contract layer                                                                         |
| [Local setup runbook](docs/runbooks/local-setup.md)                                 | Run, test and migrate locally                                                                                           |
| [ADR-0001](docs/adr/0001-modular-monolith-and-api-boundary.md)                      | Modular monolith with API-first boundary                                                                                |

## Stack

Next.js (App Router) · NestJS · TypeScript · PostgreSQL + Drizzle · BullMQ on Valkey · S3-compatible storage · Vitest + Playwright. See the [plan](docs/plan/01-kickoff-assessment-and-plan.md#2-proposed-architecture).

## Repository layout

```
apps/web          Next.js office app (/app), technician PWA (/field)
apps/api          NestJS API, /api/v1
apps/worker       Outbox relay and background jobs (BullMQ)
packages/contracts Route contracts → validation + OpenAPI
packages/database  Drizzle schema, reviewed SQL migrations
packages/domain    Permissions, roles, pure business rules
packages/design-system Tokens and accessible primitives
infrastructure    Docker Compose, Postgres roles
tests/e2e         Playwright
```
