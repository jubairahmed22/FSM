# Requirements traceability matrix

Maps every PRD v1.0 requirement to its epic, target sprint, migration and required test layers. Rows enter scope only through a PRD change.

- **Sprint** = 2-week sprint in the [kickoff plan](01-kickoff-assessment-and-plan.md) (S1–S14 ≈ PRD §18.1 weeks 6–28 after discovery/design).
- **Tests**: U = unit, I = integration (real Postgres), C = contract, E = end-to-end, S = security/tenant, R = resilience.
- **Status**: `Planned` → `In progress` → `Done` (Done = PRD A.3 Definition of Done, every acceptance clause has a passing test tagged with the ID).
- **Note** references ambiguities C-n and decisions D-n from the kickoff plan.

## P0 — paid MVP launch

| ID           | Requirement (short)                                 | Epic          | Sprint | Migration | Tests   | Note                                                   | Status      |
| ------------ | --------------------------------------------------- | ------------- | ------ | --------- | ------- | ------------------------------------------------------ | ----------- |
| PLAT-001…010 | First-sprint platform backlog                       | EPIC-01/03/13 | S1     | 0001–0003 | U I     |                                                        | Done        |
| ORG-001      | Create organization with locale/currency/tz         | EPIC-01       | S2     | 0001–0004 | U I E   | Auth + RLS: ADR-0003                                   | Done        |
| ORG-002      | Business hours, working week, preferences           | EPIC-01       | S2     | 0006      | U I E   | Persisted S2; use in S6/S8/S10                         | In progress |
| ORG-003      | Invite user by email with role                      | EPIC-01       | S2     | 0005      | U I E S | Token handling: ADR-0003                               | Done        |
| ORG-004      | Branding basics + document snapshots                | EPIC-03       | S3     | 0009      | U I E   | Snapshot clause verified in S6/S10                     | In progress |
| CRM-001      | Customer records + duplicate warning                | EPIC-04       | S3     | 0007      | U I E   |                                                        | Done        |
| CRM-002      | Multiple contacts and service locations             | EPIC-04       | S3     | 0007      | I E     |                                                        | Done        |
| CRM-003      | Customer profile with related history               | EPIC-04       | S3→S10 | 0007      | I E S   | Tabs complete as epics land                            | In progress |
| CRM-004      | Search/filter/sort/paginate/export                  | EPIC-04       | S3     | 0007      | I E S   |                                                        | Done        |
| REQ-001      | Manual request creation, human number               | EPIC-05       | S4     | 0010      | U I E   |                                                        | Done        |
| REQ-002      | Request status + assignee, validated transitions    | EPIC-05       | S4     | 0010      | U I E   | C-5; dashboard counts with EPIC-12                     | Done        |
| REQ-003      | Convert request → quote / job                       | EPIC-05       | S5/S7  | 0012      | I E     | Quote path done S5; job path S7                        | In progress |
| REQ-004      | Public request form endpoint                        | EPIC-05       | S4     | 0011      | I S E   | C-9; CAPTCHA deferred                                  | Done        |
| CAT-001      | Service categories + items                          | EPIC-05       | S4     | 0010      | I E     | Use on quotes/jobs in S5/S7                            | In progress |
| CAT-002      | Line item types                                     | EPIC-05       | S4     | 0010      | U I E   | C-6; discounts subtract in quote totals                | Done        |
| CAT-003      | Unit/qty/price/tax/internal cost, decimal-safe      | EPIC-05       | S4     | 0010      | U I S   | C-11; default tax rate 0012; rounding rule pending D-1 | In progress |
| QUO-001      | Quote linked to customer/location/request           | EPIC-06       | S5     | 0012      | I E     |                                                        | Done        |
| QUO-002      | Line editing, server-authoritative totals           | EPIC-06       | S5     | 0012      | U I E   | Shared computeTotals (C-6, C-11)                       | Done        |
| QUO-003      | Preview, PDF/email, secure link                     | EPIC-06       | S6     | 0013      | I E S   |                                                        | Planned     |
| QUO-004      | Customer approve / request changes                  | EPIC-06       | S6     | 0013      | I E S   | C-1                                                    | Planned     |
| QUO-005      | Convert approved quote → job (idempotent)           | EPIC-06/07    | S7     | 0014      | I E R   |                                                        | Planned     |
| JOB-001      | Create job from request/quote/direct                | EPIC-07       | S7     | 0011      | I E     |                                                        | Planned     |
| JOB-002      | Job fields, internal instructions hidden externally | EPIC-07       | S7     | 0011      | I S     |                                                        | Planned     |
| JOB-003      | Multiple visits, multiple technicians               | EPIC-07       | S7     | 0011      | I E     | §17.2 scenario 3                                       | Planned     |
| JOB-004      | Timeline, notes, attachments, checklists            | EPIC-07       | S8     | 0012      | I E S   |                                                        | Planned     |
| JOB-005      | Completion requirements + audited override          | EPIC-07       | S9     | 0012      | U I E   |                                                        | Planned     |
| JOB-006      | Invoice by job or visit                             | EPIC-10       | S10    | 0014      | I E     |                                                        | Planned     |
| SCH-001      | Day/week calendar, tz-aware, unscheduled lane       | EPIC-08       | S8     | 0013      | I E     |                                                        | Planned     |
| SCH-002      | Create/edit/reschedule/cancel visit atomically      | EPIC-08       | S8     | 0013      | I E R   |                                                        | Planned     |
| SCH-003      | Conflict detection + audited override               | EPIC-08       | S8     | 0013      | U I E   |                                                        | Planned     |
| SCH-004      | Unassigned queue; nothing hidden                    | EPIC-08       | S8     | 0013      | I E     |                                                        | Planned     |
| SCH-005      | Working hours, time off, blocks                     | EPIC-08       | S8     | 0013      | U I     | DST tests                                              | Planned     |
| TEC-001      | Technician today list, assigned only                | EPIC-09       | S9     | —         | I E S   |                                                        | Planned     |
| TEC-002      | Visit detail, limited sensitive data                | EPIC-09       | S9     | —         | I S     |                                                        | Planned     |
| TEC-003      | Status, notes, photos, checklist; dedup             | EPIC-09       | S9     | 0012      | I E R   |                                                        | Planned     |
| TEC-004      | Time entries with audit                             | EPIC-09       | S9     | 0012      | U I     |                                                        | Planned     |
| TEC-005      | Customer signature                                  | EPIC-09       | S9     | 0012      | I E     | Legal review                                           | Planned     |
| TEC-006      | Installable PWA, sync state, no silent loss         | EPIC-09       | S9     | —         | E R     | C-2                                                    | Planned     |
| FIN-001      | Create invoice from job/visit/manual                | EPIC-10       | S10    | 0014      | I E     |                                                        | Planned     |
| FIN-002      | Issue (immutable) + secure link                     | EPIC-10       | S10    | 0014      | I E S   |                                                        | Planned     |
| FIN-003      | Record manual payment                               | EPIC-10       | S10    | 0014      | U I E   |                                                        | Planned     |
| FIN-004      | Derived invoice states                              | EPIC-10       | S10    | 0014      | U I     | C-3                                                    | Planned     |
| FIN-005      | Partial payments, allocation invariant              | EPIC-10       | S10    | 0014      | U I     |                                                        | Planned     |
| FIN-006      | Payment provider integration + webhooks             | EPIC-10       | S11    | 0014      | C I R   | C-7, D-4                                               | Planned     |
| CUS-001      | Public quote view/approve                           | EPIC-06       | S6     | 0009/0010 | E S     |                                                        | Planned     |
| CUS-002      | Public invoice view                                 | EPIC-10       | S10    | 0014      | E S     |                                                        | Planned     |
| CUS-003      | Payment link; redirect ≠ proof                      | EPIC-10       | S11    | 0014      | C R S   | D-4                                                    | Planned     |
| TEAM-001     | Employee profiles, skills, active state             | EPIC-08       | S8     | 0013      | I E     |                                                        | Planned     |
| TEAM-002     | Working hours and availability                      | EPIC-08       | S8     | 0013      | U I     |                                                        | Planned     |
| NOT-001      | Essential email notifications, queued               | EPIC-11       | S11    | 0015      | I R     | D-6                                                    | Planned     |
| NOT-002      | Preferences and consent enforced                    | EPIC-11       | S11    | 0015      | U I     |                                                        | Planned     |
| REP-001      | Dashboard metrics reconciled to records             | EPIC-12       | S12    | 0016      | I E     |                                                        | Planned     |
| REP-002      | Date-filtered reports + export                      | EPIC-12       | S12    | 0016      | I E S   |                                                        | Planned     |
| CFG-001      | Currency/locale/tz/format/invoice prefix            | EPIC-01/04    | S2/S3  | 0006/0008 | U I E   | Applied to documents in S5/S10                         | In progress |

## P1 — next release

| ID      | Requirement (short)                 | Epic       | Note                           |
| ------- | ----------------------------------- | ---------- | ------------------------------ |
| ORG-005 | Branches UI and branch-scoped users | EPIC-02    | Data model in P0 (C-8)         |
| CRM-005 | Customer communication preferences  | EPIC-11    |                                |
| CRM-006 | Custom fields                       | —          | Needs ADR (typed JSONB vs EAV) |
| REQ-005 | Lead source + follow-up due         | EPIC-05    |                                |
| REQ-006 | Automated acknowledgement email     | EPIC-11    |                                |
| CAT-004 | Industry templates                  | EPIC-05    | D-2                            |
| CAT-005 | Price books                         | EPIC-05    |                                |
| QUO-006 | Revision UI + optional items        | EPIC-06    | Revision model in P0 (C-1)     |
| QUO-007 | Deposits                            | EPIC-06/10 |                                |
| JOB-007 | Change orders                       | EPIC-07    |                                |
| JOB-008 | Assets / equipment                  | EPIC-07    |                                |
| SCH-006 | Map view                            | EPIC-08    | PostGIS ADR                    |
| SCH-007 | Technician suggestions (advisory)   | EPIC-08    |                                |
| SCH-008 | Recurring visits                    | EPIC-08    | RRULE + DST                    |
| TEC-007 | Offline read cache                  | EPIC-09    | Write queue in P0 (C-2)        |
| FIN-007 | Credit notes, refunds, reversals    | EPIC-10    |                                |
| FIN-008 | Deposits and invoice schedules      | EPIC-10    |                                |
| CUS-004 | Branded request form                | EPIC-05    |                                |
| CUS-005 | Authenticated customer portal       | —          |                                |
| CFG-002 | Custom statuses, fields, checklists | —          |                                |
