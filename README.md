# FSM — Field Service Management Platform

Multi-tenant, web-first FSM SaaS for small and midsize field-service businesses: requests → quotes → jobs and visits → technician PWA → invoices and payments → reporting.

**Status:** planning. No application code yet. The kickoff plan is awaiting product-owner review before Sprint 1 starts.

## Documents

| Document | Purpose |
|---|---|
| [PRD v1.0](docs/prd/fsm-prd-v1.0.md) ([original .docx](docs/prd/fsm-prd-v1.0.docx)) | Product source of truth |
| [Kickoff assessment and plan](docs/plan/01-kickoff-assessment-and-plan.md) | Repo findings, architecture, tenant security, schema sequence, API strategy, Sprints 1–3, test strategy, open decisions |
| [Requirements traceability](docs/plan/02-requirements-traceability.md) | Every PRD requirement → epic, sprint, migration, tests, status |
| [ADR-0001](docs/adr/0001-modular-monolith-and-api-boundary.md) | Modular monolith with API-first boundary |

## Planned stack

Next.js (App Router) · NestJS · TypeScript · PostgreSQL + Drizzle · BullMQ on Valkey · S3-compatible storage · Vitest + Playwright. See the [plan](docs/plan/01-kickoff-assessment-and-plan.md#2-proposed-architecture).
