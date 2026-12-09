# ADR-0002: Toolchain versions and the route-contract layer

- **Status:** Accepted (Sprint 1)
- **Date:** 2026-12-09
- **PRD refs:** §9.1, §10.1, §10.4, Appendix A.4

## Context

PRD §10.4 asks for current supported versions at kickoff. Sprint 1 found three compatibility constraints in the current ecosystem:

1. `@nestjs/swagger` 12.1 and `typescript-eslint` 8.75 support TypeScript up to 6.0. TypeScript 7.0 (the native compiler) is current, and it does emit decorator metadata correctly (checked), but those tools do not support it yet.
2. `nestjs-zod` 5.x supports NestJS 10–11 only, not NestJS 12.
3. Zod 4 can emit JSON Schema 2020-12 natively, which is what OpenAPI 3.1 uses.

## Decision

| Area                   | Choice                                                                                                                     |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| TypeScript             | **6.0.3** everywhere, pinned. Move to 7.x when typescript-eslint and the Nest tooling support it                           |
| Module format          | **ESM** in every package (`"type": "module"`, `nodenext` resolution); the web app and design system use bundler resolution |
| API platform           | NestJS 12 on Express 5 (the default adapter)                                                                               |
| Validation and OpenAPI | **Own small contract layer** in `@fsm/contracts` instead of `@nestjs/swagger` + `nestjs-zod`                               |
| Database               | PostgreSQL **18** in Compose and CI                                                                                        |
| Tests                  | Vitest 5 (SWC plugin in the API for decorator metadata); Playwright 1.63                                                   |

### The contract layer

- A route contract (`defineRoute`) holds operation id, method, path, access rule, Zod request schemas, the success response schema and documented errors.
- `@Contract(route)` in the API applies the HTTP method, path and status code, so a handler cannot drift from its contract.
- A global interceptor validates input (422 with field paths) and parses every response through its schema. Zod strips undeclared keys, so internal fields cannot leak to clients.
- A global guard is **deny-by-default**: only contracts marked `public` are reachable until session auth lands.
- At startup the API refuses to boot if any handler lacks a contract, or any registered contract lacks a handler.
- `buildOpenApiDocument` generates OpenAPI 3.1 from the registry. `openapi.json` is committed, and CI fails on drift.

## Consequences

- About 300 lines of owned code replace two framework plugins. In exchange we get a guarantee the plugins did not give: docs, validation, access rules and handlers are one artifact.
- Generated typed clients for the web app (`openapi-typescript`) can be added when the first authenticated endpoint ships.
- Revisit if `nestjs-zod` or `@nestjs/swagger` gain equivalent guarantees with NestJS 12 and TypeScript 7.
