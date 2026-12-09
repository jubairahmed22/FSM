# ADR-0003: Authentication, sessions and tenant context

- **Status:** Accepted for Sprint 2 (implements kickoff decision **D-A** with its recommended default; reversible, see below)
- **Date:** 2026-12-09
- **PRD refs:** §5.3, §9.2, §11.1, §11.2, PLAT-007, ORG-001

## Context

D-A (self-hosted auth library vs managed identity provider) had no owner ruling when Sprint 2 started. The owner asked for work to continue, so the plan's recommended default is applied. Requirements: email + password sign-up, HttpOnly cookie sessions, rate-limited sign-in, MFA for owners/admins before public launch, and user data kept in our database.

## Decision

### Authentication: Better Auth 1.7 inside the API

- Mounted at **`/api/auth/*`** (outside `/api/v1`) with its Node handler, before the JSON body parser. It is the only part of the API not described by route contracts. Its endpoints correspond to PRD §9.2: `POST /auth/signup` → `/api/auth/sign-up/email`, `POST /auth/login` → `/api/auth/sign-in/email`.
- Uses our Drizzle schema. `user` maps to the existing **`users`** table, which gains `email_verified` and `image`. New tables: `sessions`, `accounts` (holds the password hash, scrypt), `verifications`. IDs are UUIDv7 from our generator.
- Cookies are HttpOnly, SameSite=Lax, and Secure in production. The **web app proxies `/api/*` to the API**, so the browser only ever talks to its own origin: cookies are first-party and no CORS is involved.
- Built-in rate limiting is on for the auth endpoints.
- Email verification and password reset are switched on when the email pipeline lands (Sprint 2B). TOTP MFA for owner/admin is a launch gate (PRD §11.1) and is tracked in EPIC-13.

### Tenant context

- Route contracts declare one of three access kinds:
  - `public`: no session needed.
  - `authenticated`: a session is required, with no organization context (`/me`, `POST /organizations`).
  - `organization`: a session is required, the caller names the organization in the **`X-Organization-Id`** header, and an optional permission key applies.
- For organization routes the guard loads the caller's **active membership** for that organization from the database, together with its role's permission keys. If there is no membership, the response is **404 `organization_not_found`**, which does not reveal whether the organization exists. If the permission is missing, the response is **403 `forbidden`**. The header is a _selector_, never an authority: access always comes from the membership row (PRD §11.1).
- The resulting `TenantContext { organizationId, userId, membershipId, roleId, permissions }` is attached to the request and passed explicitly to services.

### Row-level security (defence in depth, PRD §11.2)

- Every tenant table has RLS enabled (not forced: the schema owner `fsm_migrator` is not a runtime role and bypasses it). The `fsm_app` policy is `organization_id = app.org_id`. `organizations` and `memberships` also let a user see their own memberships through `app.user_id`, which the organization switcher needs.
- `withTenant(db, ctx, fn)` opens a transaction and sets `app.org_id` / `app.user_id` with `set_config(..., true)` (transaction-local, safe with pooling). A query run without it sees **no tenant rows** (fail-closed).
- `fsm_worker` has its own policy on `outbox_events` (the relay reads every tenant's events). Worker consumers set tenant context before touching tenant data.
- Global tables (`users`, `sessions`, `accounts`, `verifications`) have no RLS. Only the API's identity module reads them.

### Invitations (ORG-003, Sprint 2B)

- An invitee is not a member yet, so RLS hides the invitation from them. A `SECURITY DEFINER` function, `invitation_organization_id(token_hash)`, returns only the organization id for an exact token hash; the API then reads and accepts the invitation inside that organization's tenant context. Only `fsm_app` may execute it.
- Tokens are 32 random bytes (base64url). Only the SHA-256 hash is stored. The link carries the token in the URL **fragment** (`/invite#…`), which browsers never send to servers or in `Referer`, so it stays out of access logs. While the invitee signs in, the web app keeps it in `sessionStorage`, never in a query string.
- Links expire after 7 days and work once. Re-inviting or resending replaces the token, so only the newest link works.
- The signed-in email must match the invited address. An inviter can only grant a role whose permissions they hold themselves (no privilege escalation).
- The email is sent by the worker from an outbox event (`invitation.email_requested`). Its payload holds the link, because the raw token exists nowhere else; outbox rows and queue jobs are internal and never logged. A Valkey `SET NX` key per event stops a redelivered event from emailing twice.

## Consequences

- One new runtime dependency with a security surface. It is pinned, kept behind the `identity` module, and only `getSession` is used elsewhere.
- **Reversal path:** switching to a managed identity provider (Clerk/Auth0/WorkOS) replaces the `identity` module and the `/api/auth` mount. `users.id` stays the internal identity, and the provider subject is stored as an account row. Tenant context and RLS do not change.
