# Runbook: incident response (PRD §17.3 GA gate)

What to do when the product is down, degraded, or data may have reached the wrong people. Monitoring signals and everyday support questions are in [operations.md](operations.md); restores are in [backup-restore.md](backup-restore.md).

## Severity

| Level     | Examples                                                                                                                                        | Respond                        | Customer update                     |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ | ----------------------------------- |
| **SEV-1** | Data of one organization visible to another; credentials or tokens exposed; whole app down; data lost                                           | Immediately, any hour          | Within 1 hour, then every hour      |
| **SEV-2** | A core flow broken for many users (sign-in, scheduling, sending quotes or invoices, field sync); emails or media stuck for more than 30 minutes | Within 1 hour in working hours | Within 4 hours, then at each change |
| **SEV-3** | One feature or one organization affected, with a workaround                                                                                     | Next working day               | In the support ticket               |

When in doubt, pick the higher level. The level can be lowered once the facts are known; it is never lowered to avoid notifying someone.

## Roles

For a SEV-1 or SEV-2, name these people in the incident channel at the start. One person may hold more than one role in a small team, but the **incident lead** never also does the hands-on fixing for long.

- **Incident lead**: decides, keeps the timeline, sets the next update time.
- **Fixer**: investigates and changes production. Says what they will run before running it.
- **Communicator**: writes the customer and status-page updates; the lead approves them.

## The first 15 minutes

1. **Open the incident.** Create a channel or thread named after the date and the symptom. Post the severity, the roles and what is known.
2. **Look at the health endpoints.** API `/api/v1/health/ready`; worker `/health/ready` (its `problems` list names the failing check). See the alert table in [operations.md](operations.md#what-to-alert-on).
3. **Find one failing request.** Get the `X-Request-Id` from the user, the browser, or the 5xx log line, and follow it through the API log.
4. **Stop the damage before finding the cause.** Roll back the last deploy, turn off a share link, deactivate a member. Write down each action with the time.
5. **Set the next update time** and keep it.

## Playbooks

### The API or the whole app is down

- API ready is 503: PostgreSQL is unreachable or out of connections. Check the managed database's status and connection count, then restart the API instances.
- The API is healthy but pages fail: check the web service and its route to the API.
- Started after a deploy: roll the application back to the previous image. No migration so far drops or renames anything, so the previous version usually runs against the newer schema; check first whether the release added a required column the old code does not fill. Never undo a migration by hand in production; fix forward.

### Emails, photos or PDFs are stuck

Writes are safe: every change stores its outbox event in the same transaction, so nothing is lost while the worker or Redis is down.

- Worker ready shows `redis` or `database` failing: restore that store; the worker picks up where it left off.
- `outbox` problem with the stores healthy: restart the worker; look for `outbox relay pass failed` in its log.
- `queue.failed` rising: the worker log line `domain event job failed` names the job and error. Fix the cause; affected users regenerate the report or upload the photo again.
- Email provider outage: messages fail with the provider's error in the delivery log. Documents stay sent and their links work. Tell affected organizations they can copy the link from the quote or invoice and send it another way.

### Data may have reached the wrong people (always SEV-1)

1. **Contain.**
   - A share link: turn it off in the project's share links panel or on the report revision. It stops working at once and its access history stays.
   - A person who should no longer have access: deactivate their membership under Team. Access is checked on every request, so it ends immediately.
   - A suspected stolen account session: delete that user's rows from the `sessions` table (as the migrator role). They must sign in again.
   - Suspected cross-organization access: put the API into maintenance (scale to zero or block traffic at the edge) until the cause is known. Every tenant table is protected by row-level security, so this would mean a bypass, and nothing should run until it is understood.
2. **Preserve evidence.** Do not delete audit events, logs or the share link. Export the relevant audit log rows (Settings → Audit, or a query on `audit_events`) and the share link's access history. Keep the API log lines for the request ids involved.
3. **Work out the scope.** Which organizations, which records, which people, from when to when. The share link access history gives each view with time and outcome; the audit log gives who did what.
4. **Notify.** The affected organizations' owners first, in writing, with what happened, what data, what has been done and what they should do. Personal data breaches may have legal notification deadlines (for example 72 hours to a regulator under UK and EU GDPR); the legal owner decides, but the clock starts when we become aware, so tell them at once.

### Data was lost or damaged

Stop writes that could make it worse, then follow [backup-restore.md](backup-restore.md). Restore into a **new** database, check it with `restore-check`, and copy back only the damaged records where possible instead of switching everyone to an older copy.

## Customer communication

- Say what users can see and what they should do. Do not guess at the cause in public.
- Name the next update time in every message, and send it even if nothing changed.
- Use plain words: "Some emails are delayed. Quotes and invoices you send are saved and their links work. We will update you by 15:00 UTC."
- Close with what happened, how long it lasted, whether any data was affected and what changes.

## After the incident

Within five working days of any SEV-1 or SEV-2, write a review with the timeline, impact, cause, what went well, and follow-up actions with owners and dates. Keep it blameless: describe how the system allowed the mistake, not who made it. Add every follow-up to the backlog, and add a test or alert for the failure where one is possible.

## Not decided yet

- Who is on call and how they are paged. This needs the hosting decision (D-B) and a team rota.
- The status page tool and the customer contact list.
- The legal owner for breach notification. This needs the legal documents in the GA gate.
