# Local development setup (PLAT-010)

## Prerequisites

| Tool    | Version                                                   |
| ------- | --------------------------------------------------------- |
| Node.js | 22.12 or newer (`.nvmrc` pins 22)                         |
| pnpm    | 10.28 (`corepack enable` picks it up from `package.json`) |
| Docker  | Any recent Docker Engine with Compose v2                  |

## First run

```bash
pnpm install
```

```bash
pnpm db:up
```

`db:up` starts PostgreSQL 18 and Valkey from `infrastructure/docker-compose.yml`. On its first start, Postgres creates the `fsm` database and three development roles:

| Role           | Used by           | Can                                                |
| -------------- | ----------------- | -------------------------------------------------- |
| `fsm_migrator` | `pnpm db:migrate` | Own and change the schema                          |
| `fsm_app`      | API               | Read and write rows only; cannot change the schema |
| `fsm_worker`   | Worker            | Read and write rows only; cannot change the schema |

Passwords in `infrastructure/postgres/roles.sql` are for local development and CI only.

```bash
pnpm build
```

```bash
pnpm db:migrate
```

```bash
pnpm db:seed
```

The seed creates two organizations labelled `DEMO` with one user per role (addresses on the reserved `.test` domain). It is idempotent and refuses to run when `NODE_ENV=production`.

## Run everything

```bash
pnpm dev
```

| Service  | URL                                                     |
| -------- | ------------------------------------------------------- |
| Web      | http://localhost:3000 (office: `/app`, field: `/field`) |
| API      | http://localhost:4000/api/v1/health/ready               |
| API docs | http://localhost:4000/api/docs                          |
| Worker   | No HTTP port; logs to the terminal                      |

Each app reads an optional `.env` file; see the `.env.example` next to it. The defaults already point at the Compose stack.

## Checks

| Command              | What it runs                                                                               |
| -------------------- | ------------------------------------------------------------------------------------------ |
| `pnpm lint`          | ESLint in every package                                                                    |
| `pnpm typecheck`     | TypeScript in every package                                                                |
| `pnpm test`          | Unit and integration tests (needs `pnpm db:up`)                                            |
| `pnpm test:e2e`      | Playwright against the built API and web app (needs `pnpm build`, migrated `fsm` database) |
| `pnpm openapi:check` | Fails if `packages/contracts/openapi.json` is out of date                                  |
| `pnpm format:check`  | Prettier                                                                                   |

Integration tests never touch the `fsm` database. Each package creates its own throwaway database (`fsm_test_database`, `fsm_test_api`, `fsm_test_worker`) through `DATABASE_ADMIN_URL`, which defaults to the Compose superuser.

## Database changes

1. Edit the Drizzle schema in `packages/database/src/schema/`.
2. Generate a migration:

   ```bash
   pnpm db:generate --name=<short_description>
   ```

3. Read the generated SQL. Hand-write anything Drizzle cannot express (grants, triggers, RLS policies) as a custom migration with `pnpm --filter @fsm/database exec drizzle-kit generate --custom --name=<name>`.
4. Rebuild and apply: `pnpm build && pnpm db:migrate`.

Migrations are forward-only. Never use `drizzle-kit push` against a shared database.

## Reset

```bash
pnpm db:down
```

```bash
docker volume rm fsm_pgdata
```
