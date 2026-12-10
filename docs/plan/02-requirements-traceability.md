# Requirements traceability matrix

Maps every PRD v1.1 requirement (v1.0 sections 1–19 plus Appendix C) to its epic, target sprint, migration and required test layers. Rows enter scope only through a PRD change.

- **Sprint** = 2-week sprint in the [kickoff plan](01-kickoff-assessment-and-plan.md). S1–S7 as delivered; S8–S15 follow the re-sequenced order in plan §12.5. Sprint numbers in core rows below that predate v1.1 are re-mapped there: scheduling S10, technician PWA S11, invoicing S13, payments S14, notifications/reporting S15.
- **Tests**: U = unit, I = integration (real Postgres), C = contract, E = end-to-end, S = security/tenant, R = resilience.
- **Status**: `Planned` → `In progress` → `Done` (Done = PRD A.3 Definition of Done, every acceptance clause has a passing test tagged with the ID).
- **Note** references ambiguities C-n and decisions D-n from the kickoff plan.

## P0 — paid MVP launch

| ID           | Requirement (short)                                 | Epic          | Sprint  | Migration | Tests   | Note                                                                                                                                                               | Status      |
| ------------ | --------------------------------------------------- | ------------- | ------- | --------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- |
| PLAT-001…010 | First-sprint platform backlog                       | EPIC-01/03/13 | S1      | 0001–0003 | U I     |                                                                                                                                                                    | Done        |
| ORG-001      | Create organization with locale/currency/tz         | EPIC-01       | S2      | 0001–0004 | U I E   | Auth + RLS: ADR-0003                                                                                                                                               | Done        |
| ORG-002      | Business hours, working week, preferences           | EPIC-01       | S2      | 0006      | U I E   | Persisted S2; use in S6/S8/S10                                                                                                                                     | In progress |
| ORG-003      | Invite user by email with role                      | EPIC-01       | S2      | 0005      | U I E S | Token handling: ADR-0003                                                                                                                                           | Done        |
| ORG-004      | Branding basics + document snapshots                | EPIC-03       | S3      | 0009      | U I E   | Snapshot clause verified in S6/S10                                                                                                                                 | In progress |
| CRM-001      | Customer records + duplicate warning                | EPIC-04       | S3      | 0007      | U I E   |                                                                                                                                                                    | Done        |
| CRM-002      | Multiple contacts and service locations             | EPIC-04       | S3      | 0007      | I E     |                                                                                                                                                                    | Done        |
| CRM-003      | Customer profile with related history               | EPIC-04       | S3→S10  | 0007      | I E S   | Tabs complete as epics land                                                                                                                                        | In progress |
| CRM-004      | Search/filter/sort/paginate/export                  | EPIC-04       | S3      | 0007      | I E S   |                                                                                                                                                                    | Done        |
| REQ-001      | Manual request creation, human number               | EPIC-05       | S4      | 0010      | U I E   |                                                                                                                                                                    | Done        |
| REQ-002      | Request status + assignee, validated transitions    | EPIC-05       | S4      | 0010      | U I E   | C-5; dashboard counts with EPIC-12                                                                                                                                 | Done        |
| REQ-003      | Convert request → quote / job                       | EPIC-05       | S5/S7   | 0012      | I E     | Quote path S5; job path S7                                                                                                                                         | Done        |
| REQ-004      | Public request form endpoint                        | EPIC-05       | S4      | 0011      | I S E   | C-9; CAPTCHA deferred                                                                                                                                              | Done        |
| CAT-001      | Service categories + items                          | EPIC-05       | S4      | 0010      | I E     | Use on quotes/jobs in S5/S7                                                                                                                                        | In progress |
| CAT-002      | Line item types                                     | EPIC-05       | S4      | 0010      | U I E   | C-6; discounts subtract in quote totals                                                                                                                            | Done        |
| CAT-003      | Unit/qty/price/tax/internal cost, decimal-safe      | EPIC-05       | S4      | 0010      | U I S   | C-11; default tax rate 0012; rounding rule pending D-1                                                                                                             | In progress |
| QUO-001      | Quote linked to customer/location/request           | EPIC-06       | S5      | 0012      | I E     |                                                                                                                                                                    | Done        |
| QUO-002      | Line editing, server-authoritative totals           | EPIC-06       | S5      | 0012      | U I E   | Shared computeTotals (C-6, C-11)                                                                                                                                   | Done        |
| QUO-003      | Preview, PDF/email, secure link                     | EPIC-06       | S6      | 0013      | I E S   |                                                                                                                                                                    | Done        |
| QUO-004      | Customer approve / request changes                  | EPIC-06       | S6      | 0013      | I E S   | C-1                                                                                                                                                                | Done        |
| QUO-005      | Convert approved quote → job (idempotent)           | EPIC-06/07    | S7      | 0014      | I E R   | Idempotent via partial unique index                                                                                                                                | Done        |
| JOB-001      | Create job from request/quote/direct                | EPIC-07       | S7      | 0014      | I E     |                                                                                                                                                                    | Done        |
| JOB-002      | Job fields, internal instructions hidden externally | EPIC-07       | S7      | 0014      | I S     | Fields done; "hidden externally" proven when an external view lands (S11/S14)                                                                                      | In progress |
| JOB-003      | Multiple visits, multiple technicians               | EPIC-07       | S7      | 0014      | I E     | §17.2 scenario 3; visits tz-aware                                                                                                                                  | Done        |
| JOB-004      | Timeline, notes, attachments, checklists            | EPIC-07       | S8      | 0012      | I E S   | Timeline/attachments via Work Project media (C-13), S8–S9; checklists on jobs and visits S12 ✓                                                                     | Done        |
| JOB-005      | Completion requirements + audited override          | EPIC-07       | S9      | 0012      | U I E   | Checklist, signature and open-visit blockers; audited override with reason S12 ✓                                                                                   | Done        |
| JOB-006      | Invoice by job or visit                             | EPIC-10       | S13     | 0022      | I E     | Whole job or one visit; no double billing (S13)                                                                                                                    | Done        |
| SCH-001      | Day/week calendar, tz-aware, unscheduled lane       | EPIC-08       | S10     | 0019      | I E     | Resource-by-day board, day and week views in the organization time zone, technician and unassigned filters S10 ✓                                                   | Done        |
| SCH-002      | Create/edit/reschedule/cancel visit atomically      | EPIC-08       | S10     | 0019      | I E R   | Book, move, staff and cancel through the visit routes, one transaction each with audit S10 ✓; schedule-change notifications with NOT-001 (S15)                     | Done        |
| SCH-003      | Conflict detection + audited override               | EPIC-08       | S10     | 0019      | U I E   | Overlap, time-off and block conflicts refused (409) with explanations; working hours warn; override needs permission and a reason, audited; per-person locks S10 ✓ | Done        |
| SCH-004      | Unassigned queue; nothing hidden                    | EPIC-08       | S10     | 0019      | I E     | Queue: unscheduled, booked-unassigned, overdue and jobs with no visit, with counts S10 ✓                                                                           | Done        |
| SCH-005      | Working hours, time off, blocks                     | EPIC-08       | S10     | 0019      | U I     | DST-safe working intervals; time off and blocks (cancel-only) S10 ✓; time-off request/approval P1                                                                  | Done        |
| TEC-001      | Technician today list, assigned only                | EPIC-09       | S11     | 0020      | I E S   | Assigned visits for today and the next week, plus visits still under way, in the org time zone S11 ✓                                                               | Done        |
| TEC-002      | Visit detail, limited sensitive data                | EPIC-09       | S11     | 0020      | I S     | Field contract without prices; contacts, directions, access, internal instructions labelled S11 ✓                                                                  | Done        |
| TEC-003      | Status, notes, photos, checklist; dedup             | EPIC-09       | S11/S12 | 0020      | I E R   | Status actions, notes and photos with replay-safe operation ids S11 ✓; checklists and evidence S12 ✓                                                               | Done        |
| TEC-004      | Time entries with audit                             | EPIC-09       | S11     | 0020      | U I     | Travel/on-site entries from device time; office corrections audited S11 ✓                                                                                          | Done        |
| TEC-005      | Customer signature                                  | EPIC-09       | S12     | 0012      | I E     | Signature pad, immutable PNG + checksum S12 ✓; legal review of wording open                                                                                        | Done        |
| TEC-006      | Installable PWA, sync state, no silent loss         | EPIC-09       | S11     | —         | E R     | Manifest, service worker, IndexedDB queue, visible pending and failed state, /field/sync S11 ✓; C-2                                                                | Done        |
| FIN-001      | Create invoice from job/visit/manual                | EPIC-10       | S13     | 0022      | I E     | Manual or from job; payment terms setting (S13)                                                                                                                    | Done        |
| FIN-002      | Issue (immutable) + secure link                     | EPIC-10       | S13     | 0022      | I E S   | DB-enforced immutability; hashed fragment link (S13)                                                                                                               | Done        |
| FIN-003      | Record manual payment                               | EPIC-10       | S13     | 0022      | U I E   | Idempotent, append-only (S13)                                                                                                                                      | Done        |
| FIN-004      | Derived invoice states                              | EPIC-10       | S13     | 0022      | U I     | C-3; derived in org time zone (S13)                                                                                                                                | Done        |
| FIN-005      | Partial payments, allocation invariant              | EPIC-10       | S13     | 0022      | U I     | No overpayment (API + DB check); void only unpaid (S13)                                                                                                            | Done        |
| FIN-006      | Payment provider integration + webhooks             | EPIC-10       | S11     | 0014      | C I R   | C-7, D-4                                                                                                                                                           | Planned     |
| CUS-001      | Public quote view/approve                           | EPIC-06       | S6      | 0009/0010 | E S     |                                                                                                                                                                    | Planned     |
| CUS-002      | Public invoice view                                 | EPIC-10       | S13     | 0022      | E S     | /portal/invoice (S13)                                                                                                                                              | Done        |
| CUS-003      | Payment link; redirect ≠ proof                      | EPIC-10       | S11     | 0014      | C R S   | D-4                                                                                                                                                                | Planned     |
| TEAM-001     | Employee profiles, skills, active state             | EPIC-08       | S10     | 0019      | I E     | Job title and skills on member profiles; inactive members cannot be assigned S10 ✓                                                                                 | Done        |
| TEAM-002     | Working hours and availability                      | EPIC-08       | S10     | 0019      | U I     | Personal working week or organization hours; profile changes audited S10 ✓                                                                                         | Done        |
| NOT-001      | Essential email notifications, queued               | EPIC-11       | S11     | 0015      | I R     | D-6                                                                                                                                                                | Planned     |
| NOT-002      | Preferences and consent enforced                    | EPIC-11       | S11     | 0015      | U I     |                                                                                                                                                                    | Planned     |
| REP-001      | Dashboard metrics reconciled to records             | EPIC-12       | S12     | 0016      | I E     |                                                                                                                                                                    | Planned     |
| REP-002      | Date-filtered reports + export                      | EPIC-12       | S12     | 0016      | I E S   |                                                                                                                                                                    | Planned     |
| CFG-001      | Currency/locale/tz/format/invoice prefix            | EPIC-01/04    | S2/S3   | 0006/0008 | U I E   | Applied to documents in S5/S10                                                                                                                                     | In progress |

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

## Appendix C — visual field documentation (PRD v1.1)

Wave from PRD C.3/C.15; see [plan §12](01-kickoff-assessment-and-plan.md#12-prd-v11-adoption--visual-field-documentation-appendix-c). C.16 QA scenarios are tagged with the VIS IDs they prove; C.17 adds to the Definition of Done.

### P0 — ships with the core job lifecycle

| ID      | Requirement (short)                        | Epic        | Sprint | Tests | Note                                                                                                                                                                            | Status      |
| ------- | ------------------------------------------ | ----------- | ------ | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| VIS-001 | Capture photos against project and visit   | E-VIS-01/02 | S8/S11 | I E S | Office upload S8 ✓; field camera capture against project and visit S11 ✓                                                                                                        | Done        |
| VIS-002 | Video capture/upload with limits           | E-VIS-01/02 | S8/S11 | I E   | Upload/play S8 ✓; field capture and queue S11 ✓; C-15                                                                                                                           | Done        |
| VIS-003 | Capture timestamp + optional location      | E-VIS-02    | S11    | I E   | Stored apart S8 ✓; consented location capture S11 ✓; C-17                                                                                                                       | Done        |
| VIS-004 | Offline media queue, resumable upload      | E-VIS-02    | S11    | E R   | Idempotent client ids S8 ✓; IndexedDB queue with resumable upload, 31 captures offline, none lost or duplicated S11 ✓                                                           | Done        |
| VIS-005 | Immutable originals + derivatives          | E-VIS-01    | S8     | I S   | Immutable original + verified derivatives S8 ✓; export derivatives S14                                                                                                          | In progress |
| VIS-006 | Descriptions/captions (voice notes P1)     | E-VIS-03    | S9     | I E   |                                                                                                                                                                                 | Planned     |
| VIS-007 | Before/after pairs and comparison          | E-VIS-04    | S9     | I E   | Pairs with title, caption, order and customer approval; side-by-side and slider S9 ✓ (migration 0017); report blocks S14                                                        | Done        |
| VIS-009 | Annotation and markup (basic)              | E-VIS-04    | S9     | I E   | Append-only vector revisions (arrow, line, rectangle, circle, pen, highlighter, text, numbered marker) S9 ✓; blur/redaction and flattened export derivative S14; measurement P1 | In progress |
| VIS-011 | Project feed and timeline                  | E-VIS-01/03 | S8/S9  | I E   | Feed + library filters S8 ✓; company photo feed with filters S9 ✓                                                                                                               | Done        |
| VIS-012 | Tags and labels (folders/saved filters P1) | E-VIS-03    | S9     | I E   | Media tags and project labels S9 ✓ (migration 0016); folders and saved filters P1                                                                                               | Done        |
| VIS-013 | Albums, galleries, bulk actions            | E-VIS-03    | S9     | I E   | Albums and per-item bulk actions S9 ✓; bulk download, share links and galleries S14                                                                                             | In progress |
| VIS-015 | Project tasks with media anchors           | E-VIS-05    | S12    | I E   | S12 ✓; anchor placement in the viewer P1                                                                                                                                        | Done        |
| VIS-016 | Reusable checklist templates + runs        | E-VIS-05    | S12    | I E   | S12 ✓; conditional builder P1                                                                                                                                                   | Done        |
| VIS-018 | Project and media comments (mentions P1)   | E-VIS-03/07 | S9     | I E   | C-12: project and photo comments with optional point anchor, withdraw kept in thread S9 ✓; mentions P1                                                                          | Done        |
| VIS-019 | Secure share links (guest upload P1)       | E-VIS-06/07 | S14    | I E S |                                                                                                                                                                                 | Planned     |
| VIS-021 | Photo report PDF (builder/templates P1)    | E-VIS-06    | S14    | I E   |                                                                                                                                                                                 | Planned     |
| VIS-033 | Search media and documents (basic)         | E-VIS-03    | S9     | I E   | Word-prefix search over captions, file names and tags S9 ✓; OCR search P1                                                                                                       | Done        |
| VIS-034 | Audit history (retention/legal hold P1)    | E-VIS-01    | S8→S15 | I E   | Archive with retention S8 ✓; retention policy/legal hold P1                                                                                                                     | In progress |

### P1–P3 — later waves

| ID      | Requirement (short)                            | Epic             | Wave                        |
| ------- | ---------------------------------------------- | ---------------- | --------------------------- |
| VIS-008 | OCR/text scanning                              | E-VIS-03         | P1                          |
| VIS-010 | Logo watermark derivative                      | E-VIS-04         | P1                          |
| VIS-014 | Project groups, boards, map                    | E-VIS-03         | P1                          |
| VIS-017 | Checklist PDF output                           | E-VIS-05         | P1                          |
| VIS-020 | Authenticated external collaborator            | E-VIS-07         | P1                          |
| VIS-025 | Signatures on field documents                  | E-VIS-06         | P1 (TEC-005 basic in P0)    |
| VIS-026 | Project QR code                                | E-VIS-07         | P1                          |
| VIS-027 | Documentation dashboard                        | E-VIS-09         | P1/P2                       |
| VIS-032 | Integration sync and webhooks                  | E-VIS-12         | P1/P2                       |
| VIS-022 | AI summary, daily log, progress recap          | E-VIS-08         | P2                          |
| VIS-023 | Voice walkthrough → report                     | E-VIS-08         | P2                          |
| VIS-024 | AI-assisted checklist generation               | E-VIS-08         | P2                          |
| VIS-029 | Portfolio and showcase                         | E-VIS-11         | P2                          |
| VIS-030 | Social content + review integrations           | E-VIS-11         | P2/P3                       |
| VIS-031 | Price book/proposals/payments on shared ledger | EPIC-10/E-VIS-11 | P2 (constraint applies now) |
| VIS-028 | LiDAR/AR measurement                           | E-VIS-10         | P3                          |
