# Operations and support runbook (PRD §17.3 beta gate)

This runbook covers what to watch in a running deployment and how to answer the support
questions that come up most. Setting up a development machine is in
[local-setup.md](local-setup.md). Backups and restores are in
[backup-restore.md](backup-restore.md). Setting up a new organization and importing its
customers is in [onboarding-import.md](onboarding-import.md). Outages and data exposure are in
[incident-response.md](incident-response.md).

## Services

| Service         | What it does                                                                                                                          | Health                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| API (`fsm-api`) | REST API under `/api/v1`, sessions, every write and its audit event, outbox rows                                                      | `GET /api/v1/health/live`, `GET /api/v1/health/ready`                                          |
| Web (`fsm-web`) | Next.js office app, field PWA and public customer pages; calls the API                                                                | Any page answers; it holds no state                                                            |
| Worker          | Relays the outbox to the `domain-events` queue; sends email, processes media, makes blurred copies and report PDFs; delivers webhooks | `GET /health/live`, `GET /health/ready` on `WORKER_HEALTH_PORT` (default 9091; 0 turns it off) |
| PostgreSQL      | All records, with row-level security per organization                                                                                 | Checked by both readiness probes                                                               |
| Redis (Valkey)  | BullMQ queue and the "already emailed" markers                                                                                        | Checked by the worker's readiness probe                                                        |
| Object storage  | Originals, derivatives, blurred copies, PDFs, logos (S3-compatible)                                                                   | Uploads and downloads fail visibly in the app                                                  |
| SMTP provider   | Outgoing email                                                                                                                        | Failures show in the delivery log                                                              |

The API's readiness checks the database only: it writes outbox rows in the same transaction
as the change, so it keeps working while Redis or the worker is down, and nothing is lost.
The worker's readiness reports:

```json
{
  "status": "ok",
  "checks": {
    "database": "ok",
    "redis": "ok",
    "outbox": { "due": 0, "oldestDueSeconds": 0, "retrying": 0 },
    "queue": { "waiting": 0, "active": 0, "delayed": 0, "failed": 0 }
  },
  "problems": []
}
```

It answers 503 when the database or Redis does not answer within two seconds, or when the
oldest due outbox event has waited longer than `OUTBOX_STALE_SECONDS` (default 300).

## What to alert on

| Signal                                             | Meaning                                                        | First step                                                               |
| -------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------ |
| API `/health/ready` 503                            | The API cannot reach PostgreSQL                                | Check the database and its connection limit                              |
| Worker `/health/ready` 503, database or Redis down | The worker cannot reach a store                                | Restore the store; the worker resumes on its own                         |
| Worker 503 with an outbox problem                  | Events are not reaching the queue: emails, media and PDFs wait | Check the worker log for `outbox relay pass failed`; restart the worker  |
| `outbox.retrying` rising                           | Publishing to Redis fails for some events                      | The relay retries with back-off; look at `last_error` in `outbox_events` |
| `queue.failed` rising                              | Jobs failed after their retries                                | Worker log `domain event job failed` gives the job id and error          |
| Many `webhook_deliveries` with status `failed`     | Customers' endpoints are down or rejecting events              | Per organization, so not a platform fault; support uses the delivery log |
| HTTP 5xx rate on the API                           | Unhandled errors                                               | Find the request by its `X-Request-Id` in the API log                    |

## Logs

The API and worker write one JSON line per event with pino (`service` is `fsm-api` or
`fsm-worker`). Every API response carries `X-Request-Id`; a caller may send its own id in the
same header and it is kept if it is a safe token. Search the API log for that id to see the
request, its status and timing. Authorization headers, cookies, passwords and tokens are
replaced with `[redacted]`. Email delivery errors in the log and in the delivery log have
addresses replaced with `[address]` (PRD 11.1).

## Support questions

**"The customer never got the email."** Settings → Notifications → Delivery log shows every
email the organization sent or held back: queued, sent, failed with the provider's error, or
suppressed with the reason (opted out, organization switch off, no consent). The document
itself is not affected by a failed email: a quote stays sent and its link works. Copy the link
from the quote or invoice and send it another way, or resend once the address is fixed.

**"A photo is stuck on Processing."** The worker processes uploads from the outbox. Check the
worker's readiness. A photo whose processing failed shows as failed in the library with the
reason in its history; upload it again.

**"I can't share or report a blurred photo."** The blurred copy for customers is still being
made, or making it failed (the viewer says which). A failed copy is remade by saving the
markup again, which makes a new revision.

**"The report PDF failed."** Generate a new revision of the report; the failed revision stays
in the history. The worker log has `report rendering failed` with the revision id.

**"Someone shared something they shouldn't have."** Find the link in the project's share links
panel or on the report revision and turn it off. The link stops working at once, and its access
history stays.

**"Who changed this?"** Settings → Audit log, filtered by kind of event. Customers have an
activity timeline, and photos and files have their own history in the viewer. Audit events cannot be changed or deleted
by the application's database role.

**"Our system did not get an event" (webhooks).** Settings → Webhooks → Delivery log shows each
event per endpoint with every attempt: the HTTP status, time taken and the first kilobyte of
the answer. Waiting deliveries retry on their own (up to 8 attempts over about a day); failed
ones can be sent again with **Send again**, which keeps the event id so the receiver can drop a
duplicate. A paused endpoint fails its deliveries at once. Signature failures on the receiver
side are usually a stale secret: after **Rotate secret**, the old secret still signs for 24
hours. Receivers should check `FSM-Signature` (`t=<unix seconds>,v1=<hex>`; HMAC-SHA256 with the
secret over `<t>.<raw body>`), accept any `v1` that matches, and reject requests whose `t` is
more than five minutes old.

**"A photo was archived by mistake."** Owners and admins see it under Archived items in the
project and can restore it; the history records both steps.

## Not ready yet (GA gate)

- A production-sized restore drill with the managed database and object storage
  ([backup-restore.md](backup-restore.md) has the procedure and the local drill).
- On-call rota, paging and a status page (see [incident-response.md](incident-response.md#not-decided-yet)).
- Payment provider approval (decision D-4) and its webhook monitoring.
