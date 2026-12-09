# ADR-0001: Modular monolith with an API-first boundary

- **Status:** Proposed (accept at PLAT-002 review)
- **Date:** 2026-12-09
- **PRD refs:** A-04, §10.1–10.4, Appendix A.1

## Context

The product is a multi-tenant FSM SaaS for small and midsize service businesses. It has one launch jurisdiction and a planned scale of 100–500 organizations (PRD §12). The domains are strongly connected (request → quote → job → visit → invoice → payment) and need transactional consistency across them: quote conversion, invoice issuance, payment allocation. The team is small (4–6 engineers). The web app, technician PWA, integrations and future native apps all need the same business rules.

## Decision

1. **One deployable API (`apps/api`, NestJS)** contains all domain modules. It is the **only writer** to PostgreSQL for business data. The browser never writes to the database.
2. **Separate deployables** for `apps/web` (Next.js) and `apps/worker` (BullMQ consumers and schedulers). They share code through workspace packages, not through network calls to each other's internals.
3. **Explicit module boundaries** inside the API. A module owns its tables and exposes a service interface. Other modules do not import its repositories. Boundaries are enforced by lint rules (dependency-cruiser / eslint-plugin-boundaries).
4. **Transactional outbox** for domain events. Events are written in the same transaction as the state change and relayed by the worker. Consumers are idempotent on `event_id`.
5. **Versioned REST API** `/api/v1` described by OpenAPI generated from Zod contracts in `packages/contracts`. Business logic that must agree between client previews and the server lives in `packages/domain` (pure TypeScript). The server result is authoritative.
6. **PostgreSQL is the single source of truth.** Valkey (Redis-compatible) is used only for queues and cache, never for payment or job state.

## Alternatives considered

| Option                                                   | Why not now                                                                                                                                             |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Microservices per domain                                 | Distributed transactions across quote/job/invoice; heavy operational cost for a small team; no scale evidence (PRD A.1 forbids without documented need) |
| Next.js full-stack (server actions writing to DB)        | Couples business rules to one client; weak fit for PWA, integrations and native apps; PRD §10.4 requires an API for writes                              |
| BaaS with client-side DB access (e.g. RLS-only security) | Authorization would rest on RLS alone; PRD §11.2 says RLS is not a substitute for application authorization                                             |

## Consequences

- One API deploy carries all domains. Bad changes are contained by module lint rules and CI, not by network isolation.
- Horizontal scaling of the stateless API and independent worker scaling cover the PRD §12 scale baseline.
- Contracts are generated, so web and API stay in step, and CI fails on spec drift.

## Triggers to revisit (extract a service)

Record a new ADR if any of these occur:

- A module needs an independent scaling profile that keeps degrading the rest of the API (e.g. reporting queries, PDF rendering).
- A team-ownership boundary forms around a module with its own release cadence.
- A regulatory or data-residency requirement needs a module deployed separately.
- Sustained p95 targets (PRD §12) cannot be met by vertical/horizontal scaling plus query work.
