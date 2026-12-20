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

`db:up` starts PostgreSQL 18, Valkey, Mailpit and SeaweedFS (S3-compatible storage) from `infrastructure/docker-compose.yml`. On its first start, Postgres creates the `fsm` database and three development roles:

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

Sign in at http://localhost:3000/sign-in as any demo user, for example `dispatcher@northwind.demo.fsm.test` or `owner@brightside.demo.fsm.test`, with the password `demo-password-2026`. Or create your own account at `/sign-up`; you will be asked to set up a workspace.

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
| Mailpit  | http://localhost:8025 (every email the worker sends)    |
| Storage  | http://localhost:8333 (S3 API; bucket `fsm-local`)      |

Each app reads an optional `.env` file; see the `.env.example` next to it. The defaults already point at the Compose stack.

The browser only talks to the web origin: Next.js proxies `/api/*` to the API, so the session cookie (`fsm.session_token`) is first-party. Uploads go straight from the browser to storage through presigned URLs; in development the API creates the `fsm-local` bucket and its CORS rule on start (storage takes about 20 seconds to become ready on first start). In production, provision the bucket with a CORS rule allowing `GET` and `PUT` with `content-type` from the web origin, and set `STORAGE_ENDPOINT`, `STORAGE_ACCESS_KEY` and `STORAGE_SECRET_KEY` (and `STORAGE_PUBLIC_ENDPOINT` if browsers reach storage on a different host). Add a lifecycle rule expiring `organizations/*/uploads/` objects that were never confirmed.

Project photos and files (PRD v1.1 Appendix C) follow the same path, then the **worker** verifies each upload's SHA-256 and makes WebP thumbnails and previews. Run the worker (`pnpm dev` starts it) or uploads stay "Processing". The worker reads the same `STORAGE_*` variables as the API (endpoint, region, bucket, keys); in production give it read access to `organizations/*/media/*/original` and write access to the derivative keys beside them.

"Download original" asks the API for a 60-second signed link and records the download in the item's history. The link sets `response-content-disposition` so the browser saves the file under its original name. Amazon S3, Cloudflare R2 and MinIO honour that override. The local SeaweedFS image ignores it, so in development the file opens in a new tab instead of saving. The integration test checks the signed parameter rather than the response header for this reason.

The API uses Valkey (`REDIS_URL`) for shared rate limits, such as the public request form (`PUBLIC_FORM_RATE_LIMIT` submissions per client per form every 10 minutes). Behind a load balancer or the web proxy, set `TRUST_PROXY=true` so limits apply per client rather than per proxy.

The API also runs the time-based sweeps (day-before visit reminders, quote expiry, automatic review requests, and deleting the logo copies of expired watermarked gallery links) every 5 minutes. Set `SWEEP_INTERVAL_MS` to change the interval, or to `0` to turn them off; tests run with them off.

Outside development, set `AUTH_SECRET` (32+ random characters) and `PUBLIC_URL` on the API; the API will not start in production without it.

Webhook signing secrets (VIS-032) are sealed with `DATA_ENCRYPTION_KEY` (32 bytes, base64; `openssl rand -base64 32`). Set the same value on the API and the worker; both refuse to start in production without it, and changing it makes existing secrets unreadable (rotate every endpoint's secret afterwards). In development a fixed key is used, and http:// and localhost endpoints are allowed (`WEBHOOK_ALLOW_INSECURE_URLS` on the API, `WEBHOOK_ALLOW_PRIVATE_NETWORK` on the worker).

Online invoice payments (FIN-006) use `PAYMENT_PROVIDER` on the API. Outside production it defaults to `sandbox`, a simulated provider whose checkout page is `/sandbox-checkout` on the web app; no real money moves. In production it defaults to `none` and the sandbox is refused. Turn payments on per business under Settings → Business.

### Stripe (D-4)

Production takes real payments through Stripe, with each business paid into its own Stripe account (Connect). To set it up:

1. In the platform's Stripe account, enable Connect for a SaaS platform. Use a separate Stripe sandbox for development and CI.
2. Create a **restricted key** (`rk_…`) with write access to Checkout Sessions, Refunds, Accounts (v2) and Account Links, read access to Charges and Payment Intents (to show where a refund goes and whether the payment is disputed), and nothing else. Keep it in the hosting platform's secrets vault as `STRIPE_SECRET_KEY`. Never use a full-access `sk_` key, and never commit either key.
3. Add a webhook endpoint that **listens to events on connected accounts**, pointing at `https://<api host>/api/v1/webhooks/provider/stripe`, for `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `refund.created`, `refund.updated` and `refund.failed`. Store its signing secret as `STRIPE_WEBHOOK_SECRET`.
4. Set `PAYMENT_PROVIDER=stripe` on the API. It will not start without both secrets.
5. Each business then presses **Connect Stripe** under Settings → Business and completes Stripe's onboarding. The payment methods its customers see (cards, Apple Pay, Google Pay, Link, bank debits and others) are switched on in that business's own Stripe Dashboard; nothing in this app lists them.

For local testing against a Stripe sandbox, `stripe listen --forward-connect-to localhost:4000/api/v1/webhooks/provider/stripe` forwards connected-account events and prints the signing secret to use.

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
