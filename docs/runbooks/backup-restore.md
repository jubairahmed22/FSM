# Backup and restore runbook (PRD §17.3 GA gate)

What must be backed up, how to restore it, and how to prove the restore is complete. Run the
drill below before GA and after any migration that adds tables, policies or triggers.

## What holds data

| Store          | Contents                                                                   | Backup                                                                                    |
| -------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| PostgreSQL     | Every record, audit event, outbox event, session and the migration history | Managed point-in-time recovery, plus a nightly `pg_dump -Fc` kept off the database host   |
| Object storage | Originals, derivatives, blurred copies, report PDFs, logos, signatures     | Bucket versioning with a lifecycle rule for old versions; replication to a second region  |
| Redis          | Queue jobs and "already emailed" markers                                   | None needed: the outbox in PostgreSQL is the source of truth; see "After a restore" below |

Database rows point at storage keys and never the other way round, so restore storage to the
same point in time as the database or later, never earlier. A later storage restore only
leaves unreferenced objects behind; an earlier one breaks photos and PDFs.

## Taking a logical backup

Run as a role that can read every table, such as the platform administrator. The dump keeps
owners, grants, row-level security policies and guard triggers.

```bash
pg_dump --format=custom --file=fsm-$(date +%F).dump "$ADMIN_DATABASE_URL"
```

## Restoring

1. The cluster must have the roles from `infrastructure/postgres/roles.sql`
   (`fsm_migrator`, `fsm_app`, `fsm_worker`) before the restore; roles are not in the dump.
2. Restore into a new, empty database, never over the live one:

   ```bash
   createdb fsm_restored
   pg_restore --exit-on-error --dbname=fsm_restored fsm-2026-12-11.dump
   ```

3. Check the restore against its source (or against the numbers recorded when the dump was
   taken). It compares migrations, every table's row count, row-level security, policies,
   triggers and the runtime roles' grants, and exits non-zero on any difference:

   ```bash
   pnpm --filter @fsm/database build
   pnpm --filter @fsm/database restore-check "$SOURCE_URL" "$RESTORED_URL"
   ```

4. Point the API and worker at the restored database, then check
   `GET /api/v1/health/ready` and the worker's `/health/ready`.

## After a restore

- Events written but not yet published are still in `outbox_events` and are relayed when the
  worker starts. Events written after the restore point are gone with the data they described,
  which is correct.
- Events written before the restore point but published after it come back unpublished and the worker relays them
  again. Their emails are not sent twice while Redis still holds the "already emailed" markers
  (kept for a week). If Redis was lost too, those emails go out again; tell support to expect
  this.
- Sessions issued after the restore point no longer exist; people sign in again.
- Customer links created after the restore point stop working; send them again.

## Drill record

| Date       | Source                                                    | Dump        | Restore | Result                                                                                                                                                                                           |
| ---------- | --------------------------------------------------------- | ----------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-12-11 | Local PostgreSQL 18.7 with E2E data (1,405 organizations) | 4.2 MB, 1 s | 2 s     | Matches: 27 migrations, 67 tables, 294,791 rows, 429 runtime grants. In the restore, `fsm_app` saw 0 quotes without a tenant context, and the invoice guard refused to change an issued invoice. |

A production-sized drill, with the managed provider's point-in-time recovery and a storage
restore, is still needed before GA.
