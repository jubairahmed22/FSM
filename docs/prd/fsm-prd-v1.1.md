**PRODUCT REQUIREMENTS DOCUMENT**

**Field Service  
Management Platform**

Engineering-ready product blueprint for a global, web-first,
multi-industry SaaS product

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th><p><strong>PRODUCT THESIS</strong></p>
<p>Make complex field-service operations feel effortless. Connect the
full customer-to-cash lifecycle in one adaptable platform, with a fast
office experience and a genuinely useful mobile web experience for
technicians.</p></th>
</tr>
</thead>
<tbody>
</tbody>
</table>

Version: 1.1

**Document date:** 10 December 2026

**Product scope:** Global-ready architecture; focused initial commercial
launch

**Target customer:** Small and midsize field-service businesses

**Initial platform:** Responsive web application + technician PWA

Status: Expanded product and engineering baseline; discovery and
implementation planning

*This document is a product and engineering baseline. It is not a
substitute for customer discovery, legal review, payment-provider
approval or production security review.*

# **Document control and how to use this specification**

| **Field**          | **Value**                                                                                                                                            |
|--------------------|------------------------------------------------------------------------------------------------------------------------------------------------------|
| Document owner     | Product owner / founder                                                                                                                              |
| Primary audience   | Product design, engineering, QA, implementation and customer discovery teams                                                                         |
| Version            | 1.1 - visual documentation suite expanded baseline                                                                                                   |
| Status             | Proposed; validate market assumptions before committing to launch scope                                                                              |
| Change control     | Update requirements, acceptance criteria, API contracts and data model together. Record material decisions in an Architecture Decision Record (ADR). |
| Normative language | MUST = launch requirement; SHOULD = recommended; MAY = optional; OUT OF SCOPE = explicitly excluded from MVP.                                        |

# **Contents**

- 1\. Executive product definition

- 2\. Strategy, target customers and positioning

- 3\. Product goals, non-goals and assumptions

- 4\. Product architecture and information architecture

- 5\. Personas, roles and permissions

- 6\. Functional requirements and acceptance criteria

- 7\. Core workflows and state models

- 8\. Conceptual data model

- 9\. API and integration contract

- 10\. Recommended technical architecture

- 11\. Security, privacy and tenant isolation

- 12\. Non-functional requirements

- 13\. UX, interaction and design-system specification

- 14\. Technician PWA and offline behavior

- 15\. Notifications, events and automation

- 16\. Reporting, analytics and product metrics

- 17\. Quality assurance and release gates

- 18\. Roadmap and engineering backlog

- 19\. Risks, open decisions and launch checklist

- Appendix A. AI coding-agent execution brief

- Appendix B. Reference sources

- Appendix C. Visual Field Documentation & Jobsite Collaboration Suite

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th><p><strong>IMPORTANT SCOPE DECISION</strong></p>
<p>Global-ready does not mean launching in every country on day one. The
product should support localization, currency, time zones and
configurable tax behavior from the foundation, while the first paid
launch uses one validated jurisdiction and one supported
payment-provider setup.</p></th>
</tr>
</thead>
<tbody>
</tbody>
</table>

# **1. Executive product definition**

Build a multi-tenant Field Service Management (FSM) SaaS platform for
service businesses that perform work at customer properties or job
sites. The platform connects customer requests, customer records,
estimates, scheduling, technician assignments, field execution,
invoices, payment records and operational reporting.

The product is horizontal by architecture and configurable by industry.
The same core system should support HVAC, plumbing, electrical,
cleaning, landscaping, pest control, appliance repair and property
maintenance, while industry templates provide the right vocabulary,
forms, checklists and defaults.

## **1.1 Product promise**

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th><p><strong>CUSTOMER-FACING PROMISE</strong></p>
<p>Run your service business with less admin, clearer schedules, better
customer communication and a reliable path from request to completed
work and payment.</p></th>
</tr>
</thead>
<tbody>
</tbody>
</table>

## **1.2 Product principles**

- Workflow before feature count: optimize complete operational journeys,
  not isolated modules.

- Progressive complexity: make the default path obvious; expose advanced
  controls when needed.

- One source of truth: customer, quote, job, visit, invoice and payment
  records must remain connected.

- Field-first execution: desktop is optimized for office operations;
  mobile web is optimized for technicians.

- Configurable, not bespoke: allow business-specific workflows without
  creating customer-specific code branches.

- Human control: automate routine actions but require authorization and
  approval for consequential changes.

- Global by design: localize formatting and business rules without
  hardcoding a single country.

- Secure by default: tenant isolation and server-side authorization are
  foundational, not later add-ons.

## **1.3 Definition of product success**

A new business can configure its organization, add a customer, create a
request, prepare and send a quote, capture approval, create and schedule
a job, assign a technician, complete and document the work, issue an
invoice, record a payment and see the result in reports — without
re-entering the same information or requiring support intervention.

## **1.4 Competitive baseline**

The expected category baseline already includes quoting, scheduling, job
management, invoicing, payments, customer communication, mobile access
and reporting. Official Jobber materials describe these connected
workflows, while Housecall Pro describes scheduling, estimates,
invoicing and payments; ServiceTitan highlights more advanced service
operations such as agreements, work orders, equipment and dispatch. The
new product must meet these expectations before claiming
differentiation. \[R1\]\[R2\]\[R3\]

The intended differentiation is a cleaner everyday experience,
configurable horizontal workflows, a strong technician PWA, transparent
automation and lower-friction onboarding. These are hypotheses to
validate with real users, not assumed competitor weaknesses.

# **2. Strategy, target customers and positioning**

## **2.1 Initial ideal customer profile (ICP)**

| **Dimension**        | **Initial target**                                                                           |
|----------------------|----------------------------------------------------------------------------------------------|
| Company size         | Owner-operated or manager-led business with approximately 2–30 field employees.              |
| Operational shape    | At least one office/admin/dispatcher function, even if performed by the owner.               |
| Work volume          | Multiple appointments or jobs each week; recurring or repeat work is common.                 |
| Current tools        | Spreadsheets, calendars, messaging apps, paper work orders or disconnected software.         |
| Buying trigger       | Missed follow-ups, schedule confusion, slow invoicing, poor job visibility or growth strain. |
| Initial buyer        | Owner, general manager or operations manager.                                                |
| Daily users          | Dispatcher/admin, technician/field employee, owner/manager.                                  |
| Initial sales motion | Founder-led demos and guided onboarding; self-serve trial after workflow stability.          |

## **2.2 Industry sequencing**

| **Wave**     | **Industries**                                                                     | **Template emphasis**                                                                                 |
|--------------|------------------------------------------------------------------------------------|-------------------------------------------------------------------------------------------------------|
| Pilot cohort | HVAC, plumbing, cleaning, electrical, landscaping (select 2–3 for design partners) | Service request intake, job forms, checklists, visits, technician assignment, quote/invoice patterns. |
| Expansion 1  | Pest control, appliance repair, property maintenance, painting                     | Recurring service, equipment history, multi-location work, inspection documentation.                  |
| Expansion 2  | Roofing, commercial maintenance, larger contractors                                | Projects, subcontractors, advanced costing, contracts, multi-party billing and approvals.             |

The product remains horizontal, but pilot recruitment should be focused.
Recruit a small set of design partners from no more than three priority
industries initially, then add templates based on repeated evidence.

## **2.3 Personas and jobs to be done**

| **Persona**               | **Primary job to be done**                                           | **Pain to remove**                                                       |
|---------------------------|----------------------------------------------------------------------|--------------------------------------------------------------------------|
| Owner / GM                | Understand business health and keep work profitable.                 | Scattered data, unknown cash position, weak job visibility.              |
| Dispatcher / office admin | Turn incoming work into a feasible, communicated schedule.           | Double booking, unclear availability, repeated data entry, late changes. |
| Technician / field worker | Know where to go, what to do, what to record and what is next.       | Hard-to-use mobile tools, missing details, repeated calls to office.     |
| Customer                  | Request service, understand the quote, know the appointment and pay. | Slow responses, unclear pricing, uncertainty and payment friction.       |
| Bookkeeper / finance user | Issue accurate invoices and reconcile payment status.                | Inconsistent source data, manual corrections, unclear balances.          |

## **2.4 Positioning and differentiation hypotheses**

- Adaptive workflow templates: configurable fields, checklists, statuses
  and required completion data by service type.

- Unified lifecycle: a single source of truth across request, quote,
  job, visit, invoice and payment.

- Dispatch clarity: a dedicated schedule workspace that highlights skill
  fit, availability, workload and conflicts.

- Technician simplicity: task-first mobile screens with offline-tolerant
  drafts and low-tap completion.

- Guided onboarding: import customer/service data, seed industry
  templates and get to first scheduled job quickly.

- Transparent automation: preview rules, execution history, error
  handling and approval gates.

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th><p><strong>VALIDATION REQUIREMENT</strong></p>
<p>Conduct 15–20 discovery interviews and at least 5 observed workflow
sessions before locking the first vertical templates. Ask users to show
their current workflow; do not rely only on feature wish lists.</p></th>
</tr>
</thead>
<tbody>
</tbody>
</table>

# **3. Product goals, non-goals and assumptions**

## **3.1 MVP goals**

- Enable an organization to manage customers, locations, requests,
  quotes, jobs, visits, technicians, invoices and payment records.

- Enable a dispatcher to create and assign a scheduled visit with clear
  conflict visibility.

- Enable a technician to view assigned work and update job execution
  from a smartphone browser/PWA.

- Enable customers to access secure quote and invoice links and approve
  or pay where supported.

- Enforce organization isolation and role-based permissions on every
  protected operation.

- Provide accurate, traceable lifecycle data and a small set of
  trustworthy operational reports.

## **3.2 Non-goals for MVP**

- Full accounting ledger, tax filing, payroll or HR management.

- Enterprise procurement, warehouse management or truck replenishment.

- Autonomous AI agent that changes schedules, sends quotes or charges
  cards without approval.

- Advanced route optimization with live traffic and multi-stop
  optimization.

- Native Android/iOS applications; the MVP uses responsive web and a
  technician PWA.

- Universal payment acceptance in every country at launch.

- Full marketplace, complex workflow visual builder or customer-specific
  custom code.

## **3.3 Planning assumptions**

| **ID** | **Assumption**                                                                                              | **Impact if false**                                                                             |
|--------|-------------------------------------------------------------------------------------------------------------|-------------------------------------------------------------------------------------------------|
| A-01   | Initial ICP is small/midsize field-service businesses, approximately 2–30 field employees.                  | Onboarding, pricing, permissions and reporting may need a different baseline.                   |
| A-02   | One commercial launch jurisdiction will be selected after customer and payment-provider validation.         | Tax, payments, privacy, invoice rules and support may change.                                   |
| A-03   | Web-first means responsive desktop administration plus mobile technician PWA.                               | Native capability requirements may pull mobile app work forward.                                |
| A-04   | Initial engineering architecture is a modular monolith with separately deployable web, API and worker apps. | Very high scale or team topology may eventually justify service extraction.                     |
| A-05   | Online payment is enabled only through an approved provider in the launch jurisdiction.                     | MVP can launch with recorded/manual payments if gateway approval is delayed.                    |
| A-06   | Customers can have multiple service locations; jobs can have multiple visits and technicians.               | Core data model must change if this is excluded, so it is treated as a firm design requirement. |

# **4. Product architecture and information architecture**

## **4.1 Product domains**

| **Domain**     | **Scope**                                                                                  |
|----------------|--------------------------------------------------------------------------------------------|
| Workspace      | Organization, branch, users, roles, permissions, preferences.                              |
| CRM            | Customers, contacts, service locations, assets/equipment (later), history.                 |
| Sales intake   | Requests, lead sources, assignments, follow-ups and conversion.                            |
| Catalog        | Service categories, services, products/materials, labor rates and templates.               |
| Quoting        | Quotes, revisions, line items, optional items, taxes, approval and deposit intent.         |
| Operations     | Jobs, work orders, visits, assignments, checklists, notes, attachments and signatures.     |
| Scheduling     | Calendar, availability, working hours, schedule blocks and conflict detection.             |
| Financials     | Invoices, invoice lines, payments, refunds, payment allocation and receivables.            |
| Communications | Email/SMS provider adapters, notifications, templates and conversation timeline.           |
| Insights       | Operational dashboard, reports and exports.                                                |
| Platform       | Multi-tenancy, audit logs, subscription entitlements, API keys, webhooks and integrations. |

## **4.2 Primary navigation and sitemap**

| **Navigation group** | **Pages / routes**                                                              | **MVP status**                                |
|----------------------|---------------------------------------------------------------------------------|-----------------------------------------------|
| Overview             | /app/overview                                                                   | P0                                            |
| Work                 | /app/requests; /app/jobs; /app/schedule                                         | P0                                            |
| Customers            | /app/customers; /app/customers/:id; /app/locations/:id                          | P0                                            |
| Sales                | /app/quotes; /app/quotes/:id; /app/invoices; /app/invoices/:id; /app/payments   | P0                                            |
| Team                 | /app/team; /app/team/:id; /app/availability                                     | P0                                            |
| Services             | /app/services; /app/service-categories; /app/templates                          | P0 basic; templates P1 advanced               |
| Reports              | /app/reports; /app/reports/:report                                              | P0 basic                                      |
| Settings             | /app/settings/business; /users; /roles; /notifications; /integrations; /billing | P0 core settings                              |
| Customer access      | /portal/quote/:token; /portal/invoice/:token; /portal/request/:token            | P0 secure quote/invoice links; full portal P1 |
| Technician           | /field/today; /field/jobs/:id; /field/profile                                   | P0 mobile-first                               |

## **4.3 Global application shell**

- Left navigation: collapsible, grouped by workflow, remembers user
  preference.

- Top bar: organization/branch switcher, global search, quick create,
  notifications, help and user menu.

- Page header: title, breadcrumb where needed, primary action and
  contextual secondary actions.

- Content region: responsive grid with sensible max widths; dense
  operational pages may use full width.

- Quick-create menu: request, customer, quote, job and invoice,
  permission-aware.

- Global search: customer, location, request, quote, job and invoice;
  results scoped to current organization and permitted records.

- Activity timeline: shared, chronological history on customer, quote,
  job and invoice records.

# **5. Personas, roles and permissions**

## **5.1 Roles**

| **Role**            | **Intended user**                        | **Default access summary**                                                                                    |
|---------------------|------------------------------------------|---------------------------------------------------------------------------------------------------------------|
| Owner               | Business owner / account holder          | Full organization access, billing, roles, exports and all business records.                                   |
| Admin               | Office manager / system administrator    | Operational and configuration access; subscription ownership may remain owner-only.                           |
| Dispatcher          | Scheduling / office staff                | Customer, request, quote and job operations; schedule and assignment management; limited financial settings.  |
| Technician          | Field employee                           | Assigned jobs/visits, limited customer contact details, checklists, notes, time and completion updates.       |
| Finance             | Bookkeeper / finance staff               | Quotes view, invoices, payments, refunds subject to explicit permission; no technician management by default. |
| Read-only manager   | Supervisor / auditor                     | View permitted reports and records; no create/update/delete unless granted.                                   |
| Customer (external) | Customer using secure public link/portal | Only their own explicitly shared quote, appointment, invoice and payment information.                         |

## **5.2 Permission model**

Implement permissions as actions on resources, not scattered role-name
checks. Example permissions: customer.read, customer.create,
customer.update, customer.archive, quote.create, quote.send,
quote.approve_internal, job.assign, job.complete, schedule.manage,
invoice.issue, payment.record, payment.refund, reports.view,
users.invite, roles.manage, organization.settings.manage and
subscription.manage.

| **Resource / action**     | **Owner** | **Admin**     | **Dispatcher**         | **Technician**            | **Finance** | **Read-only** |
|---------------------------|-----------|---------------|------------------------|---------------------------|-------------|---------------|
| Customers: read           | Yes       | Yes           | Yes                    | Assigned jobs only        | Yes         | Yes           |
| Customers: create/update  | Yes       | Yes           | Yes                    | Limited notes only        | No          | No            |
| Quotes: create/send       | Yes       | Yes           | Yes                    | No                        | View only   | No            |
| Jobs: create/update       | Yes       | Yes           | Yes                    | Assigned execution fields | No          | No            |
| Schedule: assign/reassign | Yes       | Yes           | Yes                    | No                        | No          | View only     |
| Job completion            | Yes       | Yes           | Override only          | Assigned visits           | No          | No            |
| Invoices: issue           | Yes       | Yes           | Permission-based       | No                        | Yes         | No            |
| Payments/refunds          | Yes       | Yes           | Record only if granted | No                        | Yes         | No            |
| Users/roles               | Yes       | Yes\*         | No                     | No                        | No          | No            |
| Subscription/billing      | Yes       | No by default | No                     | No                        | No          | No            |

\*Admin access to roles is a configurable organization policy.
Subscription ownership remains restricted to the owner or explicitly
delegated billing administrator.

## **5.3 Authorization rules**

- Every API request MUST resolve an authenticated user and authorized
  organization context.

- Every protected query MUST scope to organization_id and, where
  relevant, branch_id and record-level assignment policy.

- Technicians MUST only access assigned jobs/visits unless an explicit
  permission grants broader team visibility.

- Public quote/invoice tokens MUST be high entropy, revocable,
  purpose-limited, rate-limited and never expose internal notes.

- Frontend visibility is convenience only; the backend is the
  authorization authority.

- Privileged actions MUST be audited with actor, target, action,
  timestamp and request context.

# **6. Functional requirements and acceptance criteria**

Priority definitions: P0 = required for paid MVP launch; P1 = next
release after core workflow stability; P2 = competitive expansion. Each
requirement below is testable and should be converted into engineering
tickets with design and API dependencies.

## **6.1 Organization onboarding and workspace**

| **ID**      | **Priority** | **Requirement**                                                                                                                               | **Acceptance criteria**                                                                                                                           |
|-------------|--------------|-----------------------------------------------------------------------------------------------------------------------------------------------|---------------------------------------------------------------------------------------------------------------------------------------------------|
| **ORG-001** | P0           | A user can create an organization with legal/display name, primary country, default currency, time zone, locale and business contact details. | Given a valid signup, when onboarding is completed, then an organization and owner membership are created with explicit defaults and audit event. |
| **ORG-002** | P0           | The owner can configure business hours, working week, service address, invoice contact details and default preferences.                       | Saved settings persist and are reflected by scheduling, formatting and generated customer documents.                                              |
| **ORG-003** | P0           | The owner/admin can invite a user by email and assign a role.                                                                                 | Invitee receives a time-limited invite; expired/revoked invitations cannot be accepted; accepted users join only the intended organization.       |
| **ORG-004** | P0           | The workspace supports organization-level branding basics: logo, business name, contact details and document footer.                          | Quote and invoice previews show the current saved organization branding; old issued documents retain snapshots.                                   |
| **ORG-005** | P1           | The organization can create branches with address, time zone, working hours and staff assignment rules.                                       | A user with branch scope sees only permitted branches; jobs retain the branch context at creation.                                                |

## **6.2 Customer CRM and service locations**

| **ID**      | **Priority** | **Requirement**                                                                                                    | **Acceptance criteria**                                                                                                                                 |
|-------------|--------------|--------------------------------------------------------------------------------------------------------------------|---------------------------------------------------------------------------------------------------------------------------------------------------------|
| **CRM-001** | P0           | Create individual and business customer records with names, email, phone, tags and internal notes.                 | Required fields validate; duplicate warnings appear for likely matching email/phone; user can deliberately create a distinct record with audit context. |
| **CRM-002** | P0           | A customer can have multiple contacts and multiple service locations.                                              | Each location has address, geo coordinates where available, access instructions and active/inactive state; jobs reference a specific location.          |
| **CRM-003** | P0           | A customer profile displays related requests, quotes, jobs, invoices, payments and communication/activity history. | Related records are correctly scoped and navigable; no history is visible across tenants.                                                               |
| **CRM-004** | P0           | Users can search, filter, sort, paginate and export customers within their permission scope.                       | Filters combine predictably; exports include only authorized records and are logged.                                                                    |
| **CRM-005** | P1           | Store customer preferences and service communication preferences.                                                  | Opt-out state is respected by all applicable message workflows and recorded with source/time.                                                           |
| **CRM-006** | P1           | Support custom fields by entity, with typed values and configured visibility.                                      | Field definitions validate type and requiredness; deleted fields do not destroy historical values without explicit migration.                           |

## **6.3 Requests and lead intake**

| **ID**      | **Priority** | **Requirement**                                                                                               | **Acceptance criteria**                                                                                                       |
|-------------|--------------|---------------------------------------------------------------------------------------------------------------|-------------------------------------------------------------------------------------------------------------------------------|
| **REQ-001** | P0           | Create requests manually with customer, location, service category, description, source and preferred timing. | Request receives unique human-readable number; required data validates; creator and creation time are recorded.               |
| **REQ-002** | P0           | Track request status and owner/assignee.                                                                      | Allowed status transitions are validated; list and dashboard counts reflect committed state.                                  |
| **REQ-003** | P0           | Convert a request into a quote or directly into a job.                                                        | Conversion links original request and copies relevant customer/location/service context without duplicating customer records. |
| **REQ-004** | P0           | Capture requests from a public web form using an organization-specific secure endpoint/token.                 | Public form is rate-limited, spam-protected and creates a request in the correct organization only.                           |
| **REQ-005** | P1           | Track lead source and follow-up due date.                                                                     | Reports can group requests by source and show overdue follow-ups.                                                             |
| **REQ-006** | P1           | Automated acknowledgement email to customer after a public request.                                           | Notification is queued once, delivery status is visible, and retry does not create duplicate messages.                        |

## **6.4 Service catalog and pricing**

| **ID**      | **Priority** | **Requirement**                                                                                                  | **Acceptance criteria**                                                                                                              |
|-------------|--------------|------------------------------------------------------------------------------------------------------------------|--------------------------------------------------------------------------------------------------------------------------------------|
| **CAT-001** | P0           | Manage service categories and reusable service items with name, description, default duration and default price. | Service can be added to a quote/job; archived services remain available on historical documents.                                     |
| **CAT-002** | P0           | Support line item types: service/labor, product/material, fee, discount and tax.                                 | Each type has explicit calculation behavior and appears correctly on quote/invoice preview.                                          |
| **CAT-003** | P0           | Support unit, quantity, unit price, tax treatment and optional internal cost.                                    | Totals use decimal-safe arithmetic; internal cost/margin is never exposed to customers unless explicitly configured.                 |
| **CAT-004** | P1           | Create industry templates containing default categories, forms and checklists.                                   | Template application creates editable organization-level copies; template updates do not silently overwrite customer customizations. |
| **CAT-005** | P1           | Support price books by branch, customer segment or effective date.                                               | Price selection is deterministic and quote line item stores the price snapshot used at creation/issue.                               |

## **6.5 Quotes and approvals**

| **ID**      | **Priority** | **Requirement**                                                                     | **Acceptance criteria**                                                                                                                       |
|-------------|--------------|-------------------------------------------------------------------------------------|-----------------------------------------------------------------------------------------------------------------------------------------------|
| **QUO-001** | P0           | Create a quote linked to a customer, service location and optionally a request/job. | Quote receives unique number, issue date, expiry date, currency and draft status.                                                             |
| **QUO-002** | P0           | Add, edit, reorder and remove line items with quantities, discounts and tax rules.  | Subtotal, tax and total recalculate consistently on server and client; server total is authoritative.                                         |
| **QUO-003** | P0           | Preview and send a branded PDF/email with a secure customer-facing link.            | Preview matches issued snapshot; link can be revoked/expired; internal notes and costs are never exposed.                                     |
| **QUO-004** | P0           | Customer can approve or request changes to a quote through a secure public page.    | Approval records timestamp, token context and quote revision; customer cannot approve a superseded revision.                                  |
| **QUO-005** | P0           | Convert an approved quote into a job.                                               | Job references quote and copies accepted line items and terms; duplicate conversion is blocked or produces an explicit additional job action. |
| **QUO-006** | P1           | Support quote revisions and optional/add-on items.                                  | Each issued revision is immutable; customer approval is tied to one revision; optional items are clearly included/excluded in totals.         |
| **QUO-007** | P1           | Support deposit requirement and deposit due state.                                  | Deposit amount and payment status are visible; job creation rules respect configured deposit policy without assuming payment capture.         |

## **6.6 Jobs and work orders**

| **ID**      | **Priority** | **Requirement**                                                                                           | **Acceptance criteria**                                                                                                                      |
|-------------|--------------|-----------------------------------------------------------------------------------------------------------|----------------------------------------------------------------------------------------------------------------------------------------------|
| **JOB-001** | P0           | Create a job from a request, approved quote or directly.                                                  | Job always links to organization and customer; source links are optional and explicit.                                                       |
| **JOB-002** | P0           | A job has a service location, description, priority, status, expected duration and internal instructions. | Required fields validate; internal instructions are not shown to customer-facing views unless marked shareable.                              |
| **JOB-003** | P0           | A job supports one or more visits and one or more technician assignments per visit.                       | Multiple visits and multiple technicians are supported without duplicating the job header.                                                   |
| **JOB-004** | P0           | A job supports activity timeline, notes, attachments and configurable checklist items.                    | Every mutation is timestamped; attachment access is tenant- and permission-scoped.                                                           |
| **JOB-005** | P0           | Authorized users can complete a visit and/or close a job based on configured completion requirements.     | Completion blocked when required checklist/signature/fields are incomplete unless a permitted override is used and audited.                  |
| **JOB-006** | P0           | A job can be invoiced directly or by visit, depending on organization billing preference.                 | Invoice line items reference source job/visit and preserve pricing snapshots.                                                                |
| **JOB-007** | P1           | Support change orders/additional work requests.                                                           | Additional work is separately described and approved before it changes the billable scope, unless emergency override is explicitly recorded. |
| **JOB-008** | P1           | Support service assets/equipment linked to customer locations.                                            | Asset history shows prior jobs, warranties and maintenance events without duplicating customer or location data.                             |

## **6.7 Scheduling and dispatch**

| **ID**      | **Priority** | **Requirement**                                                                                          | **Acceptance criteria**                                                                                                                    |
|-------------|--------------|----------------------------------------------------------------------------------------------------------|--------------------------------------------------------------------------------------------------------------------------------------------|
| **SCH-001** | P0           | Display jobs/visits in day and week calendar views with technician/team filters.                         | Calendar uses organization/branch time zone and displays unscheduled jobs separately.                                                      |
| **SCH-002** | P0           | Create, edit, reschedule and cancel a visit with assigned technician(s), start/end, location and status. | Changes persist atomically and create activity/audit events; affected users are notified according to preferences.                         |
| **SCH-003** | P0           | Detect overlapping assignments and show availability conflicts before confirming.                        | Conflict is visible and explainable; configurable override permission allows deliberate double-booking with reason/audit.                  |
| **SCH-004** | P0           | Support unassigned visits and dispatcher assignment from a job queue.                                    | A visit cannot be hidden because it is unscheduled; dashboard/list shows unassigned and overdue work.                                      |
| **SCH-005** | P0           | Support working hours, time off and manual schedule blocks.                                              | Availability calculation respects working hours, approved time off, existing assignments and branch time zone.                             |
| **SCH-006** | P1           | Map view shows job locations and technician/crew assignments.                                            | Map access obeys user permissions and location privacy settings; map failure does not block list/calendar use.                             |
| **SCH-007** | P1           | Suggest technicians based on availability, skills, workload and optional travel distance.                | Suggestions are advisory with visible reasons; dispatcher confirms assignment; no opaque autonomous scheduling.                            |
| **SCH-008** | P1           | Support recurring visits and schedule generation.                                                        | Recurrence rules use local time zone and daylight-saving behavior; generated visits are idempotent and editable individually or by series. |

## **6.8 Technician mobile workspace / PWA**

| **ID**      | **Priority** | **Requirement**                                                                                            | **Acceptance criteria**                                                                                                                            |
|-------------|--------------|------------------------------------------------------------------------------------------------------------|----------------------------------------------------------------------------------------------------------------------------------------------------|
| **TEC-001** | P0           | Technician sees today/upcoming assigned visits in a mobile-first list.                                     | Only authorized assignments appear; schedule changes refresh without requiring full sign-out.                                                      |
| **TEC-002** | P0           | Technician opens a visit to see customer, address, contact, job instructions, service items and checklist. | Sensitive information is limited to job need; internal-only fields are labelled and hidden from external views.                                    |
| **TEC-003** | P0           | Technician can update visit status, add notes, upload photos and complete checklist items.                 | Changes are persisted and reflected in office view; duplicate submissions are safely handled.                                                      |
| **TEC-004** | P0           | Technician can record start/stop time and mark travel/on-site states where enabled.                        | Time entries retain actor, timestamp and related visit; edits require permission and audit history.                                                |
| **TEC-005** | P0           | Capture customer acknowledgement/signature where required.                                                 | Signature is stored securely with signer name, timestamp and explicit purpose; never represented as a legal guarantee without jurisdiction review. |
| **TEC-006** | P0           | Provide installable PWA experience and clear online/offline/sync state.                                    | User can distinguish saved, pending sync and failed changes; no silent data loss.                                                                  |
| **TEC-007** | P1           | Support offline access to assigned work and draft updates.                                                 | Only minimum required data is cached; queued writes are reconciled and conflicts surfaced; logout clears protected local cache.                    |

## **6.9 Invoicing and payment records**

| **ID**      | **Priority** | **Requirement**                                                               | **Acceptance criteria**                                                                                      |
|-------------|--------------|-------------------------------------------------------------------------------|--------------------------------------------------------------------------------------------------------------|
| **FIN-001** | P0           | Create an invoice from a job/visit or manually.                               | Invoice receives unique number, currency, customer/location snapshot, line items and due date.               |
| **FIN-002** | P0           | Issue and send invoice PDF/email with secure public view link.                | Issued invoice is immutable except through documented credit note/void/reissue process; link can be revoked. |
| **FIN-003** | P0           | Record manual/offline payment with method, amount, date, reference and notes. | Payment allocation reduces outstanding balance accurately and creates audit event.                           |
| **FIN-004** | P0           | Track invoice states: draft, issued, partially paid, paid, overdue, void.     | State derives from issue/due/payment data; no contradictory state can be set manually.                       |
| **FIN-005** | P0           | Support partial payment and multiple payment allocations.                     | Total allocations cannot exceed collectible balance unless an explicit overpayment/credit workflow exists.   |
| **FIN-006** | P0           | Provide one payment-provider integration for the chosen launch jurisdiction.  | Provider webhook is signature-verified, idempotent and reconciled with local transaction state.              |
| **FIN-007** | P1           | Support credit notes, refunds and payment reversals.                          | Original financial records remain traceable; refund does not erase original payment.                         |
| **FIN-008** | P1           | Support deposits and invoice schedules by job/visit.                          | Deposit and progress invoice states reconcile against total agreed job value without double billing.         |

## **6.10 Customer-facing secure pages**

| **ID**      | **Priority** | **Requirement**                                                                 | **Acceptance criteria**                                                                                                                      |
|-------------|--------------|---------------------------------------------------------------------------------|----------------------------------------------------------------------------------------------------------------------------------------------|
| **CUS-001** | P0           | Customer can view a quote through a tokenized link and approve/request changes. | Only the intended quote revision is exposed; token is revocable and expires according to policy.                                             |
| **CUS-002** | P0           | Customer can view an invoice and its balance through a tokenized link.          | Only customer-facing invoice fields and documents are exposed; internal notes and cost data are excluded.                                    |
| **CUS-003** | P0           | Customer can follow a payment link through the configured provider.             | Payment status returns from verified provider event or reconciled provider query; browser redirect alone is not treated as proof of payment. |
| **CUS-004** | P1           | Customer can submit a service request using an organization-branded form.       | Submission creates a request, respects consent and displays clear confirmation/error states.                                                 |
| **CUS-005** | P1           | Customer portal supports appointment overview and service history.              | Authenticated customer can access only linked profile records, with account recovery and identity verification.                              |

## **6.11 Team, settings, notifications and reporting**

| **ID**       | **Priority** | **Requirement**                                                                                                      | **Acceptance criteria**                                                                                                            |
|--------------|--------------|----------------------------------------------------------------------------------------------------------------------|------------------------------------------------------------------------------------------------------------------------------------|
| **TEAM-001** | P0           | Manage employee profiles, roles, skills and active/inactive status.                                                  | Inactive users cannot receive new assignments; historical records remain attributable.                                             |
| **TEAM-002** | P0           | Configure working hours and availability.                                                                            | Scheduling engine uses saved settings and time zone; temporary overrides are auditable.                                            |
| **NOT-001**  | P0           | Send essential email notifications for invitation, quote, approval, schedule and invoice events.                     | Messages use templates, are queued, have delivery status and do not block the user-facing transaction.                             |
| **NOT-002**  | P0           | Allow user/organization notification preferences and customer communication consent.                                 | Opt-outs are enforced before sending; mandatory transactional communication is handled according to lawful basis and local review. |
| **REP-001**  | P0           | Dashboard shows scheduled jobs, unassigned jobs, requests, quote pipeline, issued invoices and outstanding balances. | Each metric has a documented definition, date range and drill-down; totals reconcile to source records.                            |
| **REP-002**  | P0           | Provide basic date-filtered job, quote and invoice reports.                                                          | Filters are timezone-aware; exports match on-screen filtering and are permission-scoped.                                           |
| **CFG-001**  | P0           | Configure currency, locale, time zone, date format, invoice prefix and business details.                             | New records use current settings; historical issued records retain snapshots.                                                      |
| **CFG-002**  | P1           | Configure custom statuses, fields, checklists and industry templates.                                                | Changes are validated and versioned; existing records retain historical meaning.                                                   |

# **7. Core workflows and state models**

## **7.1 Request lifecycle**

| **State**         | **Meaning**                                              | **Allowed next states**                           |
|-------------------|----------------------------------------------------------|---------------------------------------------------|
| New               | Received, not yet triaged.                               | Contacted, qualified, declined, converted, closed |
| Contacted         | Customer contacted; details being confirmed.             | Qualified, declined, converted, closed            |
| Qualified         | Work appears suitable and is ready for quote/job.        | Quoted, converted, declined, closed               |
| Quoted            | Quote has been created/linked.                           | Converted, declined, closed                       |
| Converted         | Request linked to a job or accepted commercial workflow. | Terminal for request                              |
| Declined / Closed | Not proceeding.                                          | Reopen only with explicit permission and audit    |

## **7.2 Quote lifecycle**

| **State**         | **Rule**                                                                      |
|-------------------|-------------------------------------------------------------------------------|
| Draft             | Editable; not customer-visible by default.                                    |
| Sent              | Issued snapshot exists; customer-facing link is active.                       |
| Viewed            | Optional engagement signal; not an approval.                                  |
| Changes requested | Customer has requested a revision; current issued revision remains immutable. |
| Approved          | Approval applies to a specific revision, actor and timestamp.                 |
| Declined          | Customer declined; retain history.                                            |
| Expired           | Validity period elapsed; reissue/revision required.                           |
| Converted         | Linked to job; conversion idempotency enforced.                               |
| Voided            | Explicitly invalidated with reason; historical version retained.              |

## **7.3 Job and visit lifecycle**

| **Object** | **Suggested states**                                                                             | **Rules**                                                                                          |
|------------|--------------------------------------------------------------------------------------------------|----------------------------------------------------------------------------------------------------|
| Job        | Draft, ready, scheduled, in progress, on hold, completed, cancelled                              | Job lifecycle summarizes overall work; it is not the calendar slot.                                |
| Visit      | Unscheduled, scheduled, dispatched, en route, on site, in progress, completed, cancelled, missed | A job may contain multiple visits; each visit has its own schedule and execution state.            |
| Assignment | Assigned, accepted (optional), started, completed, removed                                       | A visit can have multiple technician assignments; assignment status is separate from visit status. |

Do not allow arbitrary status writes from the client. Implement explicit
transition commands, validate permissions and prerequisites on the
server, and publish corresponding domain events after commit.

## **7.4 Invoice and payment lifecycle**

| **Object** | **States / calculations**                                           | **Rules**                                                                                           |
|------------|---------------------------------------------------------------------|-----------------------------------------------------------------------------------------------------|
| Invoice    | Draft, issued, partially paid, paid, overdue, void                  | Overdue is derived from due date and open balance. Issued documents are immutable.                  |
| Payment    | Pending, succeeded, failed, cancelled, refunded, partially refunded | Provider state is updated from verified webhook/reconciliation; never trust browser redirect alone. |
| Allocation | Unallocated / partially allocated / allocated                       | An invoice balance equals issued collectible total less valid allocations and credits.              |

## **7.5 Key end-to-end workflow**

1.  Intake: customer request is received, deduplicated or linked,
    assigned and triaged.

2.  Quote: user selects service items, adjusts scope, previews the
    customer document and sends a versioned quote.

3.  Approval: customer approves a specific revision through a secure
    tokenized page; approval event is recorded.

4.  Job creation: system creates a linked job and preserves accepted
    quote lines and terms as snapshots.

5.  Scheduling: dispatcher creates one or more visits, checks resource
    availability and assigns technicians.

6.  Execution: technician sees assigned work, records time, notes,
    checklist results, attachments and acknowledgement.

7.  Closeout: authorized user checks required completion fields and
    closes the job/visit.

8.  Billing: invoice is generated from approved/billable scope and
    issued; payment records/provider events update balance.

9.  History: customer and job timelines reflect all key events;
    dashboard/reporting metrics update.

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th><p><strong>REQUIRED EXCEPTION PATHS</strong></p>
<p>MVP must also handle direct jobs without quotes, rescheduling,
cancelled visits, partial completion, additional work notes, failed
notifications, failed payment attempts, partial payment, invoice voiding
and technician reassignment.</p></th>
</tr>
</thead>
<tbody>
</tbody>
</table>

# **8. Conceptual data model**

## **8.1 Core entities and ownership**

| **Entity**                       | **Key fields (illustrative)**                                                               | **Relationship / notes**                                                                |
|----------------------------------|---------------------------------------------------------------------------------------------|-----------------------------------------------------------------------------------------|
| Organization                     | id, name, slug, country_code, default_currency, timezone, locale, status                    | Tenant root. All business records belong to an organization.                            |
| Branch                           | id, organization_id, name, address, timezone, working_hours                                 | Optional branch scope; organizations without branches use a default workspace location. |
| User                             | id, email, name, auth_subject, status                                                       | Global identity; organization access through membership.                                |
| Membership                       | id, organization_id, user_id, role_id, branch_scope                                         | Join table with unique organization/user membership.                                    |
| Role / Permission                | id, organization_id, name; permission_key                                                   | Roles map to granular permission keys.                                                  |
| Customer                         | id, organization_id, customer_type, display_name, status                                    | Customer can have many contacts and locations.                                          |
| CustomerContact                  | id, organization_id, customer_id, name, email, phone                                        | Contact person; primary contact flag is constrained per customer as appropriate.        |
| ServiceLocation                  | id, organization_id, customer_id, address fields, timezone, geo_point                       | Customer property/site; jobs reference a specific location.                             |
| Request                          | id, organization_id, customer_id, location_id, source, status, assignee_id                  | Optional customer linkage for new leads; support unconverted inquiries.                 |
| ServiceItem                      | id, organization_id, category_id, code, name, duration, active                              | Catalog definition; historical document lines snapshot values.                          |
| Quote                            | id, organization_id, customer_id, location_id, request_id, status, currency, revision       | Quote header; revision/issued snapshot is immutable.                                    |
| QuoteLine                        | id, organization_id, quote_id, item_type, description, qty, unit_price, tax_code            | Line details and pricing snapshot.                                                      |
| Job                              | id, organization_id, customer_id, location_id, quote_id, request_id, status, priority       | Operational record; can be created without request/quote.                               |
| JobVisit                         | id, organization_id, job_id, start_at_utc, end_at_utc, timezone, status                     | One job may have multiple visits.                                                       |
| VisitAssignment                  | id, organization_id, visit_id, user_id, assignment_status                                   | Supports multiple technicians per visit.                                                |
| ChecklistTemplate / ChecklistRun | template_id; run_id, job_id/visit_id, responses                                             | Template is configurable; run stores historical result snapshot.                        |
| TimeEntry                        | id, organization_id, user_id, job_id, visit_id, started_at, ended_at                        | Immutable or adjustment-audited time records.                                           |
| Attachment                       | id, organization_id, storage_key, entity_type, entity_id, mime_type, size                   | Private object storage; access through authorized signed URLs.                          |
| Invoice                          | id, organization_id, customer_id, job_id, currency, status, issued_at, due_at               | Issued invoice stores legal/customer/pricing snapshots.                                 |
| InvoiceLine                      | id, organization_id, invoice_id, source_line_id, description, qty, unit_price, tax_snapshot | Historical billing line.                                                                |
| Payment                          | id, organization_id, provider, provider_reference, amount_minor, currency, status           | Provider transaction or manual payment record.                                          |
| PaymentAllocation                | id, organization_id, payment_id, invoice_id, amount_minor                                   | Supports partial and split allocations.                                                 |
| AuditEvent                       | id, organization_id, actor_id, action, entity_type, entity_id, occurred_at, metadata        | Append-only security/business audit trail.                                              |
| Notification                     | id, organization_id, recipient, channel, template, status, provider_id                      | Delivery lifecycle and retry metadata.                                                  |
| Subscription / Entitlement       | id, organization_id, plan_id, status, features, limits                                      | SaaS billing and feature gating; not part of customer invoice ledger.                   |

## **8.2 Data integrity rules**

- Use UUIDs or equivalent opaque identifiers for internal IDs; use
  separate human-readable numbers for quote, job and invoice references.

- Use organization_id on tenant-owned tables and composite constraints
  where needed to prevent cross-tenant foreign-key relationships.

- Use database transactions for quote conversion, invoice issuance,
  payment allocation and other multi-record operations.

- Store money as integer minor units with ISO 4217 currency code, or use
  exact decimal types with explicit currency scale. Never use binary
  floating point for money.

- Snapshot customer address, legal/display name, currency, terms, tax
  treatment and line descriptions on issued financial documents.

- Store timestamps in UTC and retain the relevant IANA time-zone
  identifier for appointments, recurrence and display.

- Support soft archive for operational records where appropriate; do not
  hard-delete issued financial records or audit events.

- Enforce unique constraints for organization-scoped human-readable
  numbers and idempotency keys.

- Use optimistic concurrency/version fields on frequently edited
  schedule and financial entities to prevent silent overwrites.

## **8.3 Important product modeling decisions**

Customer and service location are distinct. A property manager may have
one customer account with many sites. A customer can have multiple
contacts. A job may have multiple visits; visits may have multiple
technicians. Quotes and invoices require immutable issued snapshots.
Payments are transactions; allocations determine which invoice balances
they settle. Subscription billing for the SaaS company is separate from
payments that the SaaS customer collects from their own customers.

# **9. API and integration contract**

## **9.1 API principles**

- Expose a versioned REST API under /api/v1 for web, PWA, integrations
  and future native apps.

- Publish an OpenAPI contract and generate typed clients where
  practical. Use the current supported OpenAPI specification version
  accepted by the chosen toolchain.

- Use consistent response envelopes, pagination, filtering and error
  codes.

- Use idempotency keys for create/issue/pay/convert operations that may
  be retried.

- Use cursor pagination for high-volume event/list endpoints; offset
  pagination is acceptable for small administrative lists.

- Use ETags or version numbers for concurrency-sensitive updates.

- Never expose database table structure as the public API contract.

- All writes validate permissions, tenant scope, state transitions and
  business invariants on the server.

## **9.2 Endpoint inventory**

| **Domain**            | **Representative endpoints**                                                                                                                                              |
|-----------------------|---------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Auth / workspace      | POST /auth/signup; POST /auth/login; POST /organizations; GET /organizations/current; POST /organizations/:id/invitations                                                 |
| Users / access        | GET /users; PATCH /users/:id; GET /roles; POST /roles; PUT /roles/:id/permissions                                                                                         |
| Customers             | GET /customers; POST /customers; GET /customers/:id; PATCH /customers/:id; GET /customers/:id/timeline                                                                    |
| Locations             | POST /customers/:id/locations; GET /locations/:id; PATCH /locations/:id                                                                                                   |
| Requests              | GET /requests; POST /requests; PATCH /requests/:id; POST /requests/:id/convert-to-quote; POST /requests/:id/convert-to-job                                                |
| Catalog               | GET /services; POST /services; PATCH /services/:id; GET /service-categories                                                                                               |
| Quotes                | GET /quotes; POST /quotes; GET /quotes/:id; POST /quotes/:id/revisions; POST /quotes/:id/send; POST /quotes/:id/convert-to-job                                            |
| Jobs / visits         | GET /jobs; POST /jobs; GET /jobs/:id; PATCH /jobs/:id; POST /jobs/:id/visits; PATCH /visits/:id; POST /visits/:id/assignments                                             |
| Scheduling            | GET /schedule?from=&to=&branch_id=; GET /availability; POST /schedule/conflict-check; POST /visits/:id/reschedule                                                         |
| Technician            | GET /field/today; GET /field/visits/:id; POST /field/visits/:id/status; POST /field/visits/:id/checklist-responses; POST /field/visits/:id/time-entries                   |
| Invoices / payments   | GET /invoices; POST /invoices; POST /invoices/:id/issue; POST /invoices/:id/void; POST /payments/manual; POST /payments/:id/allocate; POST /payments/provider-intent      |
| Files / notifications | POST /attachments/presign; POST /notifications/test; GET /notifications; POST /webhooks/provider/:name                                                                    |
| Reports               | GET /reports/operations; GET /reports/quote-conversion; GET /reports/receivables; POST /reports/exports                                                                   |
| Public customer pages | GET /public/quotes/:token; POST /public/quotes/:token/approve; POST /public/quotes/:token/request-changes; GET /public/invoices/:token; POST /public/requests/:form_token |

## **9.3 Example API conventions**

Successful resource creation: HTTP 201 with resource id, canonical URL
and representation. Validation failure: HTTP 422 with field-level
errors. Missing/invalid authentication: HTTP 401. Authenticated but
unauthorized: HTTP 403 (or carefully scoped 404 where disclosure would
reveal record existence). Conflict/state mismatch: HTTP 409. Rate limit:
HTTP 429. Unexpected error: HTTP 500 with opaque correlation ID; never
leak stack traces or secrets.

Example idempotent request headers: Authorization: Bearer \<token\>;
Idempotency-Key: \<unique-operation-key\>; If-Match: \<version\> for
concurrency-sensitive updates.

## **9.4 Webhooks and integration contracts**

- Outbound webhook events include event_id, event_type, occurred_at,
  organization_id, schema_version and minimal resource
  reference/payload.

- Sign webhook requests using rotating secrets; include timestamp and
  signature; consumers can verify and reject replayed requests.

- Retry with exponential backoff and jitter; retain delivery attempts
  and response status; provide manual replay for authorized admins.

- Inbound provider webhooks must verify provider signatures and
  deduplicate on provider event ID.

- Use provider adapters for payment, email, SMS, maps/geocoding and
  accounting integrations.

- Integration credentials are encrypted at rest, scoped to organization
  and never returned to the frontend after save.

# **10. Recommended technical architecture**

## **10.1 Recommended stack**

| **Layer**     | **Recommendation**                                                  | **Reason / implementation note**                                                                                     |
|---------------|---------------------------------------------------------------------|----------------------------------------------------------------------------------------------------------------------|
| Web           | Next.js App Router, React, TypeScript                               | Responsive web app, server-rendered pages where useful, interactive client components for calendar/forms. \[R4\]     |
| UI system     | Tailwind CSS + accessible headless primitives + owned design tokens | Build a distinctive product design system; do not ship an uncustomized admin template.                               |
| Data fetching | TanStack Query or equivalent                                        | Consistent caching, mutation states, retries and invalidation for API-driven views.                                  |
| Forms         | React Hook Form + Zod or equivalent                                 | Reusable validation; share schemas where practical without coupling frontend to database schema.                     |
| Backend       | NestJS modular monolith                                             | Structured modules, dependency injection, TypeScript and clear domain boundaries. \[R5\]                             |
| Database      | PostgreSQL, managed and provider-supported                          | Transactional relational source of truth; evaluate current stable major version and extension support at deployment. |
| ORM / SQL     | Drizzle ORM with reviewed SQL migrations                            | Type-safe access with SQL visibility; critical queries can use explicit SQL.                                         |
| Geospatial    | PostGIS when map/nearby queries become active                       | Location indexing and geographic calculations; defer extension if MVP does not yet need map features.                |
| Queues        | BullMQ on Redis/Valkey, or managed equivalent                       | Background email, reminders, exports and webhook delivery; workers must be idempotent. \[R6\]                        |
| Files         | S3-compatible object storage                                        | Private attachments and generated documents using short-lived signed access.                                         |
| Realtime      | WebSocket/SSE selectively                                           | Live schedule/assignment updates where polling is insufficient; keep reliable API refresh fallback.                  |
| Testing       | Vitest/Jest, API integration tests, Playwright                      | Unit, integration, browser workflow and regression coverage.                                                         |
| Operations    | Docker, CI/CD, Sentry, OpenTelemetry                                | Reproducible deployments, error tracing, metrics and logs.                                                           |

## **10.2 Deployment topology**

| **Component**  | **Responsibility**                                    | **Deployment notes**                                                     |
|----------------|-------------------------------------------------------|--------------------------------------------------------------------------|
| apps/web       | Next.js frontend and server-side presentation         | Deploy independently from API; keep secrets server-side.                 |
| apps/api       | NestJS HTTP API and domain services                   | Stateless container/service; horizontally scalable.                      |
| apps/worker    | Queue consumers, scheduled tasks, document generation | Separate worker process; concurrency and retry policy per job class.     |
| PostgreSQL     | Primary transactional data                            | Managed DB, automated backups, PITR where available, private networking. |
| Redis/Valkey   | Queue coordination/cache                              | Do not treat as source of truth for payments or job state.               |
| Object storage | Photos, PDFs, signatures and exports                  | Private buckets, encryption, lifecycle/retention policies.               |
| CDN / edge     | Static assets and safe public assets                  | No private record files without signed/authorized access.                |

## **10.3 Repository layout**

> field-service-platform/  
> apps/  
> web/ \# Next.js application  
> api/ \# NestJS API  
> worker/ \# background jobs and scheduled tasks  
> packages/  
> contracts/ \# API schemas and generated types  
> database/ \# Drizzle schema and migrations  
> design-system/ \# shared UI primitives and tokens  
> config/ \# lint, TS and build configuration  
> utils/ \# shared pure utilities  
> infrastructure/ \# Docker, deployment, monitoring  
> docs/ \# PRD, ADRs, API and runbooks  
> tests/ \# cross-app e2e and fixtures

## **10.4 Architecture constraints**

- Start with a modular monolith, not microservices. Domain boundaries
  must be explicit so extraction remains possible later.

- Web UI must call the API for business writes. Do not let the browser
  write directly to PostgreSQL.

- Keep domain calculations in the backend. Client previews may calculate
  optimistically, but backend totals are authoritative.

- Use an outbox pattern for events that must be published reliably after
  a database transaction.

- Use database migrations with review and rollback strategy; never rely
  on automatic schema sync in production.

- Pin and update dependency versions through a controlled maintenance
  process; select current supported versions at implementation kickoff.

# **11. Security, privacy and tenant isolation**

## **11.1 Minimum security baseline**

- Use a reputable identity provider or a reviewed authentication
  implementation; enforce MFA for owners/admins before public launch
  where practical.

- Use secure, HttpOnly, SameSite cookies for browser sessions where
  applicable; rotate sessions after privilege changes.

- Validate and authorize on the server for every read/write. Never trust
  organization_id or role claims supplied by the client without
  verification.

- Use TLS for all network traffic and encrypt storage and backups at
  rest through managed infrastructure.

- Keep secrets in a secrets manager; rotate credentials and separate
  production/staging environments.

- Rate-limit login, invitation, public forms, tokenized links, file
  upload and payment-related endpoints.

- Validate upload size, MIME type and content; quarantine/scan uploads
  where feasible; serve files through authorized short-lived URLs.

- Protect against common web risks including injection, XSS, CSRF, SSRF,
  IDOR, broken access control and unsafe deserialization.

- Log security events and privileged operations without logging
  passwords, tokens, payment card data or sensitive personal data.

- Run dependency scanning, static analysis, secrets scanning and
  periodic penetration/security review.

## **11.2 Multi-tenant isolation design**

Every tenant-owned record contains organization_id. The API establishes
tenant context from the authenticated membership and requested
organization, checks membership and permitted branch scope, then applies
that scope to every query. Row-Level Security (RLS) may provide an
additional database enforcement layer, but it must be tested with the
actual pooled connection model and application database role. RLS is not
a substitute for correct application authorization. \[R7\]

- Never accept a tenant ID from request body as the authority for data
  access.

- Use composite foreign keys or equivalent checks to ensure child and
  parent records belong to the same organization.

- Ensure background jobs carry organization context and re-check it
  before processing.

- Use separate database roles for migrations/admin tasks and runtime
  application access.

- Test tenant escape attempts for list, detail, search, export,
  attachment, webhook and public token endpoints.

- Ensure cache keys, object-storage paths, search indexes and analytics
  queries include tenant scope.

## **11.3 Privacy and compliance readiness**

The product must be designed to support applicable privacy requirements
in the launch and expansion jurisdictions. Obtain legal review for
GDPR/UK GDPR, local privacy laws, consumer messaging, electronic
signatures, retention and tax-document requirements as applicable. Do
not claim certification or compliance until controls, contracts,
processes and independent assessments justify that claim.

- Collect only data required for the service workflow.

- Provide organization-level export and deletion workflows, subject to
  lawful retention requirements.

- Define retention periods for audit logs, messages, photos, signatures
  and deleted accounts.

- Capture customer communication consent and opt-out events with
  evidence.

- Use location tracking only with transparent purpose, role controls and
  employee/customer notices where required.

- Provide subprocessor inventory, privacy notice, data-processing terms
  and incident response process before commercial launch.

# **12. Non-functional requirements**

| **Area**            | **Initial target**                                                                                                       | **Acceptance / notes**                                                                              |
|---------------------|--------------------------------------------------------------------------------------------------------------------------|-----------------------------------------------------------------------------------------------------|
| Availability        | Target 99.5% during early paid beta; set 99.9% only when operational coverage supports it.                               | Measure monthly, exclude planned maintenance only under published policy; define incident response. |
| API latency         | Target p95 under 500 ms for common read endpoints and under 800 ms for common writes, excluding external provider calls. | Test with representative tenant datasets; publish slow-query thresholds.                            |
| Page performance    | Core workspace routes should achieve acceptable Core Web Vitals on representative mid-range devices and networks.        | Set concrete LCP/INP/CLS budgets during design-system and pilot testing.                            |
| Scale baseline      | Support first 100–500 organizations and several thousand total users without architectural rewrite.                      | Load test realistic tenants, concurrent calendar views and queue bursts; refine from actual usage.  |
| Accessibility       | Target WCAG 2.2 AA for core user journeys.                                                                               | Keyboard navigation, focus management, labels, status text and contrast must be tested.             |
| Responsive behavior | Desktop, tablet and mobile browser support for defined core flows.                                                       | Technician flows must be mobile-first; admin tables may use adaptive layouts.                       |
| Recovery            | Automated backups and tested restore process.                                                                            | Choose RPO/RTO with provider and business owner; perform restore drills before GA.                  |
| Observability       | Structured logs, traces, metrics and alerting.                                                                           | Every request has correlation ID; sensitive data is redacted.                                       |
| Localization        | Time zones, currency, locale and translation-ready UI.                                                                   | No hardcoded date, number or currency display rules.                                                |
| Data export         | CSV export for customers, jobs, quotes and invoices subject to permissions.                                              | Export is auditable and respects tenant/branch scope.                                               |
| Reliability         | Idempotent state-changing operations and background tasks.                                                               | Duplicate events, retry and timeout scenarios covered by tests.                                     |

# **13. UX, interaction and design-system specification**

## **13.1 Visual direction**

Design a premium, calm, modern B2B SaaS interface. Use a neutral surface
system, strong typography, restrained brand accent, consistent spacing,
subtle borders, restrained shadows and semantic status colors. Reference
the usability quality of mature modern SaaS products, but create
original navigation, component styling and brand identity.

## **13.2 Design tokens**

| **Token**  | **Recommendation**                                                                                                                                                              |
|------------|---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Color      | Define semantic tokens: background, surface, surface-muted, text-primary, text-secondary, border, brand, success, warning, danger and info. Never encode status by color alone. |
| Typography | Use a highly readable sans-serif family; define title/body/label/caption scales and font weights.                                                                               |
| Spacing    | Use a consistent 4px or 8px-based scale; define component density variants.                                                                                                     |
| Shape      | Use restrained radius scale for controls, cards and dialogs; avoid excessive pill shapes.                                                                                       |
| Elevation  | Prefer borders and surface contrast over heavy shadows.                                                                                                                         |
| Motion     | Use short, purposeful transitions; respect reduced-motion preferences.                                                                                                          |
| Icons      | Use one consistent icon family with predictable stroke weight; label ambiguous actions.                                                                                         |
| Density    | Support comfortable default density; optional compact mode for dispatchers and finance users.                                                                                   |

## **13.3 Page-level UX specifications**

| **Screen**            | **Primary purpose**                                         | **Required content and interaction**                                                                                                                                             |
|-----------------------|-------------------------------------------------------------|----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Overview              | Show what needs attention now.                              | Today jobs, unassigned jobs, requests awaiting action, quotes awaiting response, invoices overdue, team availability, revenue summary; each metric drills into filtered records. |
| Request list/detail   | Triage and convert incoming work.                           | Filter by status/source/assignee/date; detail timeline; customer/location; quick actions to create quote/job; clear follow-up state.                                             |
| Customer list/profile | Know the customer and history.                              | Search/filter; profile header; contacts/locations; tabs for requests, quotes, jobs, invoices and activity; quick create contextual action.                                       |
| Quote editor          | Build a clear, accurate customer proposal.                  | Customer/location, service items, editable line items, tax/discount, expiry, terms, preview, send; autosave draft and show calculation breakdown.                                |
| Schedule / dispatch   | Assign the right resource to the right work.                | Calendar day/week, team/technician filters, unassigned queue, availability, conflict indicators, drag-and-drop with confirmation, details side panel.                            |
| Job detail            | Coordinate the entire job.                                  | Status, customer/location, quote, visit timeline, assignments, checklist, attachments, notes, time and invoice actions.                                                          |
| Technician today      | Help field staff execute work.                              | Large touch targets, ordered visit cards, start navigation, call customer, update status, open job, offline/sync indicator.                                                      |
| Invoice detail        | Issue and track money owed.                                 | Customer snapshot, line items, tax, due date, issue/send, payments, balance, credit/void controls based on permission.                                                           |
| Team profile          | Manage resource capacity.                                   | Role, skills, working hours, leave, assigned jobs, time entries and status.                                                                                                      |
| Settings              | Configure the workspace without cluttering daily workflows. | Grouped settings, clear save state, inline help, validation, permission gating and audit for critical changes.                                                                   |

## **13.4 Interaction patterns**

- Use a side panel for quick view/edit when the user should preserve
  list or calendar context.

- Use dedicated pages for complex workflows such as quote building, job
  closeout and invoice issuance.

- Use inline validation near fields and a concise summary at the top for
  long forms.

- Use autosave only when the save state is explicit; do not silently
  lose form changes.

- Provide undo for reversible operations such as archive or accidental
  assignment removal.

- Use confirmation dialogs for destructive, irreversible or financial
  actions; explain consequences.

- Provide command palette/keyboard shortcuts for frequent office actions
  as a later enhancement.

- Every blank state should explain why it is empty and provide one
  primary next action.

## **13.5 Design QA criteria**

- All main flows can be completed with keyboard only.

- Focus state is visible and never trapped outside modal/dialog
  behavior.

- Tables have responsive fallback and never force important actions
  off-screen without an alternative.

- Forms preserve entered data on recoverable validation or network
  errors.

- Status is expressed through text and icon/shape, not color alone.

- Loading, empty, error, permission-denied and success states are
  designed for every major page.

- User testing covers owner, dispatcher and technician personas before
  beta.

# **14. Technician PWA and offline behavior**

## **14.1 Mobile-first navigation**

The technician PWA should open to Today, not the desktop dashboard. Use
a bottom navigation or compact top-level navigation with Today, Jobs,
Notifications and Profile. Keep high-frequency actions near the bottom
of the screen and design touch targets for field use.

## **14.2 Offline scope for MVP**

| **Capability**    | **MVP behavior**                                                                                             |
|-------------------|--------------------------------------------------------------------------------------------------------------|
| Assigned work     | Cache a limited window of assigned visits and essential job/customer data after authorized access.           |
| Checklist         | Allow draft checklist completion offline; display pending-sync state.                                        |
| Notes             | Allow local draft notes with clear last-saved/sync status.                                                   |
| Photos            | Queue upload metadata and files where browser/device constraints allow; display pending upload and retry.    |
| Time entries      | Capture local start/stop events with device timestamp and server reconciliation metadata.                    |
| Conflict handling | Never silently overwrite; show both server and local versions and ask for resolution where needed.           |
| Logout/security   | Clear sensitive local data on logout, account revocation or configured expiry; do not cache unnecessary PII. |

## **14.3 Offline technical rules**

- Use a service worker for application shell and static assets; do not
  assume all API responses are safe to cache.

- Use a local durable queue for allowed draft mutations with unique
  operation IDs.

- Each queued operation is idempotent and has a server reconciliation
  outcome.

- Surface last sync time, queued operation count and failed items.

- On conflict, preserve local draft and show the current server version;
  require explicit resolution for material conflicts.

- Test on real devices and browsers selected for the pilot. PWA/offline
  capabilities vary by platform and browser.

## **14.4 Native mobile transition**

Keep business logic in the API and shared contracts. When native apps
are justified by customer demand, reuse API contracts and product
workflows. Do not assume a PWA can fully replace native background
location, advanced camera, push, Bluetooth or device integrations.
Prioritize native development based on evidence from technician usage
and offline reliability.

# **15. Notifications, events and automation**

## **15.1 Domain event catalog**

| **Event**                          | **Trigger**                              | **Potential consumers**                            |
|------------------------------------|------------------------------------------|----------------------------------------------------|
| request.created                    | New request committed                    | Acknowledgement email, dispatcher queue, analytics |
| quote.sent                         | Quote issued and message queued          | Customer notification, activity timeline           |
| quote.approved                     | Customer approves a revision             | Job conversion suggestion, dispatcher notification |
| visit.scheduled                    | Visit scheduled/changed                  | Technician notification, customer confirmation     |
| visit.assignment_changed           | Technician assigned/reassigned           | Technician notification, audit history             |
| visit.started / visit.completed    | Field state transition                   | Timeline, dashboard, invoice readiness             |
| job.completed                      | Job closeout accepted                    | Invoice suggestion, follow-up task                 |
| invoice.issued                     | Invoice issued                           | Customer notification, receivables dashboard       |
| payment.succeeded / payment.failed | Verified provider event or manual record | Invoice balance, receipt, reporting                |
| user.invited                       | Invitation created                       | Invitation email                                   |

## **15.2 Notification requirements**

- Use templates with variables validated against a schema; prevent raw
  untrusted HTML injection.

- Keep transactional and marketing communications separate.

- Apply customer consent and opt-out rules before sending non-essential
  messages.

- Queue messages after the primary transaction commits; notification
  failure must not roll back a saved job or quote.

- Track queued, sent, delivered, bounced, failed and suppressed states
  where provider supports them.

- Provide organization-level sender identity configuration and test-send
  capability.

## **15.3 Automation MVP vs later**

MVP automation is fixed, understandable rules: invite email, quote sent,
appointment confirmation/reminder, invoice issued and payment receipt. A
later visual workflow builder can expose trigger-condition-action rules,
but must include versioning, test/preview mode, execution history,
retries, rate limits and permission-aware actions.

# **16. Reporting, analytics and product metrics**

## **16.1 Operational metrics**

| **Metric**             | **Definition**                                                               | **Notes**                                                                               |
|------------------------|------------------------------------------------------------------------------|-----------------------------------------------------------------------------------------|
| Scheduled visits       | Count of visits in selected date window with scheduled state/time.           | Exclude cancelled visits; report by branch/team.                                        |
| Unassigned work        | Open visits or jobs requiring assignment with no active assignment.          | Define whether partially assigned crews count.                                          |
| Completion rate        | Completed visits / eligible scheduled visits in the selected period.         | Document treatment of cancellations and reschedules.                                    |
| Quote approval rate    | Approved quotes / quotes sent in a defined cohort/window.                    | Use cohort logic; avoid mixing unsent drafts.                                           |
| Time to schedule       | Time from qualified request/ready job to first confirmed visit.              | Use percentiles, not only average.                                                      |
| Time to invoice        | Time from job/visit completion to invoice issue.                             | Segment by billing policy.                                                              |
| Outstanding balance    | Issued invoice collectible total less valid payment allocations and credits. | Currency-aware; do not sum currencies without conversion policy.                        |
| Technician utilization | Billable/working time according to explicit definition.                      | Do not label as productivity without context; account for travel and non-billable time. |

## **16.2 Product activation and retention**

- Activation milestone: an organization completes customer → quote →
  approved quote → job → scheduled visit → technician completion →
  invoice.

- Time to first scheduled job: account creation to first committed
  visit.

- Weekly active organizations: organizations with a meaningful
  operational action, not just login.

- Workflow completion rate: percentage of started lifecycle journeys
  that reach the next intended stage.

- Feature adoption: quote sending, schedule assignment, technician job
  updates, invoice issuance and payment tracking.

- Customer health: support volume, failed syncs, user inactivity and
  unresolved operational errors.

## **16.3 Reporting governance**

Every metric must have an owner, formula, source tables, time-zone rule,
filter behavior and test fixture. Dashboard values must be derived from
persisted data and reconciled to detail pages. Do not launch dashboards
with hardcoded or approximate numbers presented as actual business
facts.

# **17. Quality assurance and release gates**

## **17.1 Testing pyramid**

| **Test layer** | **What to test**                                | **Required examples**                                                                          |
|----------------|-------------------------------------------------|------------------------------------------------------------------------------------------------|
| Unit           | Domain calculations and state transition rules. | Quote totals, tax rounding, invoice balance, status transitions, permission decisions.         |
| Integration    | Database and API behavior.                      | Tenant scoping, quote conversion transaction, payment allocations, file authorization.         |
| Contract       | API schemas and provider callbacks.             | OpenAPI validation, webhook signatures, idempotency, error shapes.                             |
| End-to-end     | Full user workflows in browser.                 | Owner setup, dispatcher quote/job workflow, technician completion, invoice/payment.            |
| Security       | Authorization and tenant isolation.             | Cross-tenant IDOR, branch scope, public token leakage, role escalation.                        |
| Usability      | Observed task completion.                       | New user creates customer, quote and schedule; technician completes visit on phone.            |
| Resilience     | Failure/retry and offline behavior.             | Email provider outage, duplicate webhook, network drop, queue retry, browser refresh mid-form. |

## **17.2 Critical end-to-end test scenarios**

- Organization A cannot read or update any record belonging to
  Organization B, even when a valid record UUID is supplied.

- Dispatcher creates a request, sends a quote, customer approves
  revision 2, and job is created exactly once from that revision.

- A job with two visits and three technicians retains separate
  assignment and execution histories.

- Technician marks checklist complete offline; reconnect syncs once and
  does not duplicate checklist results or time entries.

- Invoice payment webhook is delivered twice; invoice balance is updated
  once.

- Failed email delivery does not undo quote issuance and is visible for
  retry/support.

- Issued quote/invoice retains original customer/address/price/tax
  snapshot after source customer or catalog changes.

- Cancelled or rescheduled visit updates calendar, notifications and
  audit history consistently.

## **17.3 Release gates**

| **Gate**    | **Must be true before passing**                                                                                                                                        |
|-------------|------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Design gate | Core prototype tested with target users; critical flows and responsive behavior approved.                                                                              |
| Alpha gate  | Core modules integrated; unit and integration suite passing; seeded test data and internal workflows functional.                                                       |
| Beta gate   | E2E core journeys passing; no unresolved critical/high security defects; tenant isolation tested; support and monitoring ready.                                        |
| GA gate     | Backup restore tested; billing/payment provider approval completed; legal documents reviewed; onboarding/import and incident runbooks ready; pilot feedback addressed. |

# **18. Roadmap and engineering backlog**

## **18.1 Delivery plan**

| **Phase**               | **Indicative weeks** | **Deliverables / exit gate**                                                                   |
|-------------------------|----------------------|------------------------------------------------------------------------------------------------|
| Discovery               | 1–2                  | 15–20 interviews, workflow observations, pilot ICP and initial templates.                      |
| Design and architecture | 3–5                  | Sitemap, wireframes, high-fidelity prototype, design system, ERD, API contract, ADRs.          |
| Foundation and CRM      | 6–9                  | Auth, organizations, tenant isolation, roles, CRM, locations, requests, service catalog.       |
| Quote workflow          | 10–13                | Quote editor, revision, PDF, secure link, approval, quote-to-job conversion.                   |
| Operations and field    | 14–18                | Jobs, visits, assignments, schedule, conflict checks, technician PWA, checklists, attachments. |
| Finance and reports     | 19–21                | Invoices, payment records/provider, receipts, dashboard and basic reports.                     |
| QA and pilot            | 22–24                | Security, e2e, load/resilience, onboarding, pilot deployment.                                  |
| Stabilize and launch    | 25–28                | Feedback fixes, imports, support, pricing and controlled commercial rollout.                   |

Planning estimate assumes a dedicated cross-functional team of roughly
4–6 engineers, product/UX design and QA support. A solo build, major
custom integrations, payment onboarding or significant scope changes
will extend the schedule.

## **18.2 Recommended engineering epics**

| **Epic**                          | **Dependencies**        | **Definition of done**                                                                        |
|-----------------------------------|-------------------------|-----------------------------------------------------------------------------------------------|
| EPIC-01 Identity and organization | None                    | Signup/login, memberships, invitations, organization settings, auth tests.                    |
| EPIC-02 Tenant authorization      | EPIC-01                 | Organization/branch scope enforced for API, files, jobs and exports; cross-tenant tests pass. |
| EPIC-03 Design system and shell   | None                    | Reusable components, responsive navigation, accessibility and page states.                    |
| EPIC-04 CRM and locations         | EPIC-01/02/03           | Customer CRUD, locations, timeline, search and import-ready schema.                           |
| EPIC-05 Requests and catalog      | EPIC-04                 | Lead intake, status, service catalog and request conversion.                                  |
| EPIC-06 Quotes                    | EPIC-04/05              | Quote editor, math, immutable revisions, PDFs, secure link and approvals.                     |
| EPIC-07 Jobs and visits           | EPIC-04/05/06           | Job creation, multiple visits, assignments, activity and attachments.                         |
| EPIC-08 Scheduling                | EPIC-07                 | Calendar, availability, conflict detection, reschedule and audit.                             |
| EPIC-09 Technician PWA            | EPIC-07/08              | Assigned work, checklist, notes, time, photos, signatures and sync states.                    |
| EPIC-10 Invoicing/payments        | EPIC-07/09              | Invoice snapshots, manual payments, provider integration, idempotent webhooks.                |
| EPIC-11 Notifications             | EPIC-06/08/10           | Template engine, provider adapter, retry, delivery log and preferences.                       |
| EPIC-12 Reports                   | EPIC-04 through EPIC-10 | Metric definitions, filters, drill-down and export.                                           |
| EPIC-13 Production readiness      | All                     | Monitoring, backup restore, security review, load tests, runbooks and release gates.          |

## **18.3 First sprint backlog**

| **Ticket** | **Description**                              | **Acceptance outcome**                                                    |
|------------|----------------------------------------------|---------------------------------------------------------------------------|
| PLAT-001   | Create monorepo and baseline CI              | Web/API/worker build and lint/test pipelines run on pull request.         |
| PLAT-002   | Write ADR: modular monolith and API boundary | Decision explains alternatives, constraints and migration triggers.       |
| PLAT-003   | Bootstrap Next.js app and design tokens      | App shell, typography, colors, spacing and responsive layout compile.     |
| PLAT-004   | Bootstrap NestJS modules and OpenAPI         | Health endpoint, versioned API prefix, validation and API docs available. |
| PLAT-005   | Set up PostgreSQL and migration workflow     | Local/test DB and first reviewed migration run reproducibly.              |
| PLAT-006   | Implement organization/membership schema     | Tenant root and memberships have constraints and integration tests.       |
| PLAT-007   | Implement auth/session integration           | Protected route and API identity work; unauthorized access is rejected.   |
| PLAT-008   | Add audit-event infrastructure               | Privileged test action creates append-only audit event.                   |
| PLAT-009   | Add test fixtures and seed data              | Repeatable organizations, users, customers and sample jobs for testing.   |
| PLAT-010   | Document local setup and deployment path     | A new engineer can run web, API, DB and worker from written instructions. |

# **19. Risks, open decisions and launch checklist**

## **19.1 Risk register**

| **Risk**                                            | **Severity** | **Mitigation / trigger**                                                                               |
|-----------------------------------------------------|--------------|--------------------------------------------------------------------------------------------------------|
| Trying to serve every industry at launch            | High         | Limit first design partners to 2–3 industries; generalize only repeated patterns.                      |
| Scheduling model too simple                         | High         | Model job/visit/assignment separately; test multi-visit, multi-technician and rescheduling early.      |
| Tenant data leakage                                 | Critical     | Tenant-aware repositories, database constraints/RLS where appropriate, cross-tenant security suite.    |
| Financial math or document history wrong            | Critical     | Exact arithmetic, immutable issued snapshots, idempotency and reconciliation tests.                    |
| PWA offline behavior causes data loss               | High         | Explicit sync queue, operation IDs, conflict UI and real-device testing; scope offline conservatively. |
| Payment provider unavailable in target jurisdiction | High         | Select launch country/provider early; retain manual payment records as fallback.                       |
| Feature sprawl delays launch                        | High         | P0/P1/P2 scope and product-owner approval for changes.                                                 |
| Low technician adoption                             | High         | Co-design with field users; minimize taps and text entry; validate on real devices.                    |
| Global tax/compliance requirements expand scope     | High         | One launch jurisdiction; configurable tax adapter; legal review before country expansion.              |
| AI creates unsafe or incorrect actions              | Medium/High  | Defer autonomous actions; permission-aware retrieval, confirmations and traceable outputs.             |

## **19.2 Founder decisions required before implementation lock**

| **Decision**              | **Default recommendation**                                                                     | **Must be finalized by**                                 |
|---------------------------|------------------------------------------------------------------------------------------------|----------------------------------------------------------|
| Launch jurisdiction       | Choose one country based on interview demand, entity/payment eligibility and support capacity. | Before payment design and legal launch scope.            |
| Initial pilot industries  | Select 2–3 from HVAC, plumbing, cleaning, electrical or landscaping.                           | Before industry templates and prototype validation.      |
| Brand/product name        | Use working name in code/design; separate legal company and product naming.                    | Before public marketing; not a blocker for architecture. |
| Payment provider          | Choose provider available to the launch entity and pilot businesses.                           | Before payment gateway implementation.                   |
| SaaS subscription billing | Select provider for the platform’s own subscription collection.                                | Before paid beta.                                        |
| Tax/invoice requirements  | Obtain local accounting/legal guidance for numbering, tax display and retention.               | Before first paid invoice workflow.                      |
| Mobile roadmap            | Keep PWA first; revisit native when technician usage proves need.                              | After pilot feedback.                                    |
| Initial pricing           | Test willingness-to-pay with design partners; do not finalize by competitor copying.           | Before commercial launch.                                |

## **19.3 Commercial launch checklist**

- Product onboarding and guided sample workspace are ready.

- Customer import supports a clean CSV template with field mapping and
  duplicate preview.

- Pricing, trial terms, cancellation and refund policy are published and
  reviewed.

- Terms of service, privacy notice, data processing terms and acceptable
  use policy are reviewed for launch jurisdiction.

- Payment-provider merchant approval and webhook tests are complete.

- Support channels, escalation policy, service status communication and
  incident owner are assigned.

- Production backup and restore drill is complete.

- Critical workflows have browser, API and tenant-isolation regression
  coverage.

- Error monitoring, queue alerts, database alerts and audit visibility
  are active.

- Customer onboarding materials and technician quick-start guide are
  published.

- Pilot feedback has no unresolved blocker affecting data safety,
  scheduling or financial correctness.

# **Appendix A. AI coding-agent execution brief**

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th><p><strong>INSTRUCTION TO THE DEVELOPMENT AGENT</strong></p>
<p>Treat this PRD as the current source of truth. Do not generate the
entire product in one code dump. Work epic-by-epic, keep decisions
documented, and do not mark a requirement complete until implementation,
tests, responsive behavior and acceptance criteria pass.</p></th>
</tr>
</thead>
<tbody>
</tbody>
</table>

## **A.1 Agent operating rules**

- Inspect the repository before changing it. Preserve existing working
  code and conventions unless an approved architecture decision requires
  change.

- Before each epic, identify impacted requirements, data model, API
  endpoints, UI routes, permissions and tests.

- Write an implementation plan with small reviewable tasks. Do not
  silently skip requirements.

- Build one complete vertical slice at a time: database → API/domain
  logic → UI → tests → documentation.

- Use strict TypeScript, input validation, domain service boundaries and
  reviewed migrations.

- Do not hardcode dashboard figures or use mock data in production
  paths.

- Every action button must be functional or clearly disabled with an
  explanation.

- Every record access must be tenant-scoped and permission-checked
  server-side.

- For financial and scheduling operations, use transactions, idempotency
  and audit events.

- After each epic, run unit, integration and relevant end-to-end tests;
  report remaining gaps honestly.

- Never introduce microservices, complex state engines or dependencies
  without a documented need.

- Use realistic demo fixtures only in development/demo environments and
  label them clearly.

## **A.2 Required response format before coding an epic**

1\. Epic objective and user outcome.

2\. Requirement IDs in scope and out of scope.

3\. User journeys and affected screens.

4\. Database changes and migration plan.

5\. API endpoints, request/response contracts and error states.

6\. Permissions and tenant isolation considerations.

7\. Implementation task list in dependency order.

8\. Test plan, acceptance criteria and known risks.

9\. Files expected to change and any architecture decision needed.

## **A.3 Definition of done**

A requirement is done only when its UI, API, persistence, authorization,
validation, error/loading/empty states, audit/event behavior,
accessibility basics, tests and documentation are complete. A screenshot
or static component is not evidence of a working feature.

# **A.4 Ready-to-use kickoff prompt**

Paste the following instruction into the selected AI coding agent and
attach this PRD. Use it as the project kickoff prompt, not as permission
to generate the whole application in one pass.

> You are the principal engineer and product-minded technical lead for
> this Field Service Management SaaS. Read the complete attached PRD
> before acting. Treat its P0 requirements, data integrity rules, tenant
> isolation requirements, acceptance criteria and Appendix C visual
> documentation suite as the baseline source of truth.  
>   
> FIRST: inspect the existing repository, package manifests, framework
> versions, environment configuration, database state, tests and current
> implementation. Do not overwrite or recreate working code.  
>   
> THEN produce a repository assessment and an implementation plan that
> maps: (1) PRD requirements to epics and tickets; (2) screens/routes to
> personas and permissions; (3) API endpoints to domain modules; (4)
> entities and relationships to migrations; (5) workflows to explicit
> state transitions; and (6) acceptance criteria to automated tests.
> Identify contradictions, missing decisions and risks.  
>   
> Use the recommended baseline unless the repository or a verified
> compatibility issue requires a change: Next.js App Router + TypeScript
> for web, NestJS for the versioned API, PostgreSQL + Drizzle for
> persistence, a separate worker process for idempotent background
> tasks, private object storage for files, and an API-first modular
> monolith. Document any deviation in an ADR. Do not introduce
> microservices without evidence.  
>   
> Do not start broad feature coding yet. First deliver: repository
> findings, proposed architecture, tenant-security plan, proposed
> schema/migration sequence, API contract strategy, first 3 development
> sprints, test strategy and a list of founder decisions that genuinely
> block implementation. Make reasonable reversible assumptions for
> non-blocking gaps and label them.  
>   
> After that planning output is reviewed, implement only the first
> approved vertical slice: organization creation, membership,
> authentication integration, server-side tenant context, permission
> checks, audit-event foundation and tests. Build database, API and UI
> together. Never use frontend-only authorization, hardcoded production
> metrics or mock persistence. Keep every change reviewable, run tests,
> report failures honestly and do not mark a PRD requirement complete
> until its acceptance criteria pass.

# **Appendix B. Reference sources**

The references below support the external product and technology context
in this document. Product feature pages change; re-check them during
formal competitive research and before commercial positioning. Accessed
10 December 2026.

**\[R1\]** [<u>Jobber - Explore all software
features</u>](https://www.getjobber.com/features/)

> Competitive baseline: quotes, invoicing, scheduling, work orders,
> client portal, communications, reporting and other features.

**\[R2\]** [<u>Housecall Pro -
Features</u>](https://www.housecallpro.com/features/)

> Competitive baseline: scheduling, dispatching, estimates, invoicing,
> payments and pipeline.

**\[R3\]** [<u>ServiceTitan -
Features</u>](https://www.servicetitan.com/features)

> Competitive baseline: service agreements, scheduling/dispatch, work
> orders, equipment, multi-party billing and technician workflows.

**\[R4\]** [<u>Next.js Documentation - App
Router</u>](https://nextjs.org/docs/app)

> Framework reference for App Router, server/client components and web
> application structure.

**\[R5\]** [<u>NestJS Documentation</u>](https://docs.nestjs.com/)

> Framework reference for scalable TypeScript server-side application
> architecture.

**\[R6\]** [<u>BullMQ Documentation - Idempotent
jobs</u>](https://docs.bullmq.io/patterns/idempotent-jobs)

> Background job retry and idempotency guidance.

**\[R7\]** [<u>PostgreSQL Documentation - Row Security
Policies</u>](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)

> Database row-level security behavior and policy considerations.

**\[R8\]** [<u>OpenAPI
Specification</u>](https://spec.openapis.org/oas/latest.html)

> API description and contract standard.

**\[R9\]** [<u>PostgreSQL Press
FAQ</u>](https://www.postgresql.org/about/press/faq/)

> Current PostgreSQL major-version release context; use
> provider-supported versions at implementation time.

**\[R10\]** [<u>Stripe Global
Availability</u>](https://stripe.com/global)

> Payment-provider country availability; confirm eligibility for the
> actual business entity and merchant countries.

**APPENDIX C**

**VISUAL FIELD DOCUMENTATION & JOBSITE COLLABORATION SUITE**

*CompanyCam-informed capability expansion for the FSM platform*

Version 1.1 Addendum \| Research snapshot: 10 December 2026

| **Scope decision:** The product will include a first-class visual documentation and jobsite collaboration suite alongside CRM, scheduling, jobs, finance and customer management. The target is functional coverage of the public capability categories identified in CompanyCam research, implemented with original workflows, data models, code and interface design. Do not copy CompanyCam source code, brand assets, protected copy, screenshots or proprietary visual design. |
|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|

# C.1 Executive decision and competitive interpretation

CompanyCam is not simply a camera upload feature. Its public feature
catalogue spans capture, GPS/time metadata, project feeds, photo/video
organization, markup, galleries, communication, tasks, checklists,
documents, reports, AI-generated field updates, guest collaboration,
signatures, payments, reviews, portfolios, marketing, dashboards,
integrations and enterprise controls. The product must therefore treat
visual jobsite documentation as a product domain of its own, not as an
attachment tab inside Jobs. \[CC1\]\[CC2\]\[CC3\]

The strategic move is to bring CompanyCam-style visual operations into
the same source of truth as the FSM workflow. A technician should not
need one system to schedule and complete work, another to capture proof,
another to create reports, and a fourth to collect customer approval.
The same job record should connect the schedule, visits, team, media,
checklist evidence, signed documents, customer updates, quote, invoice
and payment.

Default domain rule: one customer job has one primary Work Project for
its full lifecycle. The Work Project persists across multiple visits,
crews and job phases. Larger contracts may be grouped under a Project
Group. A Project can also exist independently for inspections, warranty
documentation or a site record that is not yet a booked job.

| **Product principle:** Capture once, organize automatically, find instantly, explain clearly, share safely, and reuse the evidence in reports, approvals, invoices and marketing. |
|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|

# C.2 Research coverage: CompanyCam capability inventory

The following inventory consolidates CompanyCam public feature pages,
its current plan comparison, Help Center articles and product education
resources. Plan availability, regional availability and names can
change; treat this as a feature-discovery snapshot, not a promise about
CompanyCam contracts or a permanent competitor feature matrix.
\[CC1\]\[CC2\]\[CC3\]\[CC4\]

| **Capability area**          | **Publicly documented product coverage**                                                                                                                                                                                            | **Our treatment**              |
|------------------------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|--------------------------------|
| Capture                      | In-app photo capture; video capture; dual/front-and-rear video where device-supported; timestamp and GPS metadata; offline capture and sync; file uploads; scan/upload documents; camera-to-project association.                    | Required foundation            |
| Photo intelligence           | Photo annotations; arrows, shapes, drawings, text and measurements; captions/descriptions; logo stickers/watermarks; before-and-after capture and comparison; text scanning/OCR; AI descriptions.                                   | Required foundation + advanced |
| Project organization         | One project per job pattern; project feed; timelines; galleries; project groups; boards; folders; photo tags; project labels; starring; map/location context; search and filters; archive; project QR codes.                        | Required foundation + advanced |
| Communication                | Project conversations; comments on photos/videos; @mentions; team/crew groups; notifications; guest access; external project collaborators; customer/subcontractor participation.                                                   | Required foundation            |
| Work execution               | Project tasks; photo/video-pinned tasks; assigned tasks; checklists; required questions and evidence; reusable checklist templates; progress visibility; PDF checklist export.                                                      | Required foundation            |
| Documents and reporting      | Project pages/notebook; file repository; report builder; reusable document templates; daily logs; progress recaps; photo summaries; walkthrough reports; PDF output; signature capture.                                             | Required foundation + AI       |
| AI assistance                | Photo captions/descriptions; voice-to-structured walkthrough; AI summary; daily log; progress recap; AI checklist creation; content/report generation; automated photo organization suggestions.                                    | Advanced                       |
| Measurement                  | LiDAR/AR-supported measurement or room/site capture where compatible hardware and OS APIs exist; measurement data attached to evidence.                                                                                             | Advanced native capability     |
| Customer and marketing       | Shareable galleries/timelines; client-facing showcases; portfolio website/gallery/map; review requests and review management; Google Business Profile synchronization; social content drafts and scheduling; performance dashboard. | Advanced growth suite          |
| Sales and payments           | Price book; proposals; invoices; payments; on-site/tap-to-pay where provider and device support it; signatures.                                                                                                                     | Overlap with core FSM finance  |
| Analytics and administration | Company dashboard; project, media, checklist and report metrics; individual/team/organization drill-down; multi-location/corporate portal; SSO and organization-level controls.                                                     | Advanced / enterprise          |
| Integrations                 | Native integrations, Google Calendar, CRM/FSM/accounting connections, Zapier-style automation, browser extension and APIs/webhooks.                                                                                                 | Phased integration platform    |

Sources and coverage notes: CompanyCam’s feature catalogue lists photo
capture, dual video, GPS/timestamps, projects, messaging, tags/folders,
guest access, galleries, before/after, dashboards, reviews, LiDAR,
portfolios, showcases, signatures, payments, checklists, templates,
reports, marketing, AI reporting and integrations. Its current plan page
also lists offline mode, annotations, timelines, documents, tasks,
project groups, guest access, AI credits, invoices, price book,
proposals and enterprise controls. \[CC1\]\[CC2\]

# C.3 Product scope: what “everything” means

The product roadmap commits to functional equivalents for the capability
families in C.2, not a pixel-for-pixel clone. Some capabilities are
device-, country-, provider- or partner-dependent. They must be designed
into the domain model, but may be released in later waves after the core
FSM product is stable.

| **Wave**                       | **Capabilities included**                                                                                                                                                                                                                                                                                                                                                                                      | **Release condition**                                                                            |
|--------------------------------|----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|--------------------------------------------------------------------------------------------------|
| P0 – MVP visual foundation     | Project linked to job; mobile photo capture; video upload/capture where browser permits; timestamp/GPS metadata with consent; cloud media library; project feed/timeline; albums/galleries; tags and labels; descriptions; basic markup; before/after pairs; media comments; project tasks; reusable checklists; file attachments; PDF photo report; secure share links; offline capture queue; audit history. | Must ship with core job lifecycle; used by pilot technicians every day.                          |
| P1 – Workflow parity expansion | Advanced annotation tools; logo watermark derivatives; folder/tag automation; project groups and boards; project map; project QR codes; external guest upload; scoped collaborators; team mentions/groups; checklist builder with required photos and conditional fields; report/document templates; signature workflows; advanced company dashboard; text scanning/OCR.                                       | Release after usage validates capture, retrieval and sharing reliability.                        |
| P2 – AI and commercial growth  | AI photo descriptions; voice walkthrough; AI summary; daily log; progress recap; AI-generated checklists; AI-assisted report writing; price book/proposals/invoice enhancements; on-site payment integrations; reviews; portfolio/showcases; social content drafts and scheduling.                                                                                                                             | Requires usage quotas, human approvals, external provider validation and privacy controls.       |
| P3 – Advanced / enterprise     | Native dual-camera recording; LiDAR/AR measurement; deeper media search; multi-location corporate portal; SSO; advanced role policies; more native integrations; public API/webhooks marketplace; advanced portfolio/marketing analytics.                                                                                                                                                                      | Ship only after platform capability, supported device coverage and enterprise demand are proven. |

| **Non-negotiable:** P0 includes enough of the visual suite to make job documentation part of the everyday FSM workflow. P1–P3 are still part of the product vision; staging them protects launch quality, media reliability and delivery focus. |
|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|

# C.4 Information architecture additions

Add the following areas to the existing application sitemap. They must
integrate into existing Jobs, Customers, Team and Reports rather than
create a separate disconnected media application.

| **Navigation / workspace** | **Pages and sub-areas**                                                                                               | **Primary purpose**                                                                        |
|----------------------------|-----------------------------------------------------------------------------------------------------------------------|--------------------------------------------------------------------------------------------|
| Work Projects              | Project directory; project groups; project boards; project map; archived projects                                     | Find and manage the durable documentation space for each job or site.                      |
| Project detail             | Overview; activity feed; photos & videos; tasks; checklists; documents; conversation; people; reports; share settings | Single jobsite source of truth shared by office, field and approved external participants. |
| Media library              | Company photo feed; media search; albums/galleries; tags; folders; starred media; bulk actions                        | Find, compare, annotate, export and share evidence across projects.                        |
| Capture workspace (mobile) | Camera; video; active job picker; offline queue; upload status; quick caption; before/after mode; scan mode           | Capture evidence in as few taps as possible without losing project context.                |
| Tasks & checklists         | My tasks; project task list; checklist templates; checklist runs; team completion dashboard                           | Manage one-off work and repeatable documented procedures.                                  |
| Documents & reports        | Document library; report builder; templates; generated reports; signatures; export history                            | Turn project evidence and structured job data into professional outputs.                   |
| Sharing & collaboration    | Guest links; client gallery; collaborator invitations; permissions; link expiry; access history                       | Securely share only the content each outside party is allowed to see.                      |
| Insights                   | Company dashboard; field activity; checklist completion; documentation coverage; team and project drill-down          | Understand operational progress, quality and documentation health.                         |
| Marketing (advanced)       | Portfolio; showcases; review requests; connected channels; social calendar; campaign analytics                        | Reuse approved completed-job media for customer trust and acquisition.                     |
| Integrations               | App marketplace; connected accounts; mapping rules; sync logs; webhook/API keys                                       | Keep job and documentation records connected to external tools.                            |

# C.5 Page-level UX and interaction requirements

## C.5.1 Project overview

- Header: project name, project number, customer, service address, job
  status, visit date range, assigned team and project labels.

- Primary actions: Capture, Add task, Start checklist, Create report,
  Share, Add document and Open linked job. On mobile, Capture is the
  dominant action.

- Project activity: chronological, filterable feed of media, status
  changes, tasks, comments, checklist completions, documents, signatures
  and external shares.

- Quick context: next visit, outstanding tasks, incomplete checklists,
  latest media, report status and customer-visible update status.

- Support job-linked projects and standalone site projects. Clearly show
  when the project is not linked to an FSM job.

## C.5.2 Capture experience (mobile-first)

- Open directly from a job/visit and preselect that project; allow
  project switching only with a visible confirmation to prevent
  misfiling.

- Camera screen exposes photo, video, before/after, scan, flash, camera
  switch, caption/voice note and upload state without crowded controls.

- Capture should work with poor connectivity. Save locally with an
  explicit Pending upload state and retry automatically when
  connectivity returns.

- After capture, allow fast tags, caption, media category (before,
  during, after, issue, completed work, serial/label, safety, other) and
  task link.

- Ask for location permission contextually; never silently collect
  continuous technician location just because a photo needs a location
  stamp.

- Show which media is local, uploading, synced, failed or requires user
  attention. Never imply a media item is safely stored until server
  acknowledgement.

## C.5.3 Photo/video viewer and annotation editor

- Full-screen viewer with zoom, rotate, next/previous, original download
  permission, caption, timestamp, capture location, uploader and linked
  job/visit.

- Non-destructive annotation tools: pen, highlighter, arrow, line,
  rectangle, circle, text label, numbered marker, measurement note and
  blur/redaction tool.

- Annotations are stored as revisioned vector overlays. Preserve the
  immutable original; export a flattened derivative only when sharing or
  printing.

- Comments and tasks may be anchored to the whole media item or a
  specific coordinate/region. Each anchored comment retains the media
  revision it refers to.

- Allow a company logo overlay on an export derivative. Never overwrite
  the original media with the watermark.

## C.5.4 Before-and-after comparison

- Capture or select a Before image and a corresponding After image for
  the same location, asset, room or work item.

- Support side-by-side and slider comparison; retain labels and
  timestamps; allow a short explanatory caption.

- Permit more than one before/after pair per job and connect each pair
  to a checklist, service item or report section.

- Customer-facing exports must not expose private annotations,
  employee-only notes or exact GPS coordinates unless expressly enabled.

## C.5.5 Feed, library and search

- Provide a live-ish organization feed of new jobsite photos/videos with
  filters for date, project, customer, technician, team, branch, tag,
  media type and status.

- Project timeline must include both media events and operational
  events. Avoid presenting a separate media timeline that contradicts
  the job activity history.

- Provide bulk select, tag, move-to-album, add-to-report, download,
  share and archive actions subject to permissions.

- Search caption, filename, customer, project, tags and supported
  OCR-extracted text. Show search result context and permission-aware
  snippets.

- Gallery links must support selected media, live-updating gallery mode,
  branding, expiry, optional passcode and revocation.

## C.5.6 Tasks and checklist builder

- Distinguish quick project tasks (one-off punch list) from reusable
  checklists (standardized process). Both can be linked to job, visit,
  media and assignee.

- Quick tasks support title, details, priority, assignee, due date,
  status, creator, completion time and optional photo/video anchor.

- Checklist template fields support required/optional photo, yes/no,
  single/multi-select, short/long text, number, date/time, rating,
  signature, attachment and instruction.

- Checklist rules support conditional visibility, required answer
  validation, required evidence, per-section progress, assigned
  team/user and revisioned template versions.

- Checklist run records the template version used, responses, uploaded
  evidence, actor and timestamps. Export a completed checklist to PDF.

## C.5.7 Documents and report builder

- Provide a block-based document editor with title, cover, headings,
  text, photo grids, before/after blocks, tables, checklists,
  signatures, job facts, customer facts and attachments.

- Allow reusable report templates by industry and purpose: inspection,
  daily log, completion report, damage report, maintenance report,
  handover, warranty record and customer progress update.

- Pull selected project media and metadata into a report while retaining
  provenance to source media. Support captions and annotations in the
  generated output.

- Create versioned PDFs and secure web links. Track draft, pending
  review, approved, shared, superseded and revoked states.

- Allow e-signature capture with signer name, role, intent, timestamp,
  document version and audit evidence. Route final signed documents to
  the project and customer record.

## C.5.8 Guest access and project collaborators

- Guest links are scoped to one project and use explicit capabilities:
  view selected photos, upload photos, comment, or view a customer
  gallery. Default access is least privilege.

- Project collaborators are authenticated external users invited to work
  on a specific project with restricted project-level permissions.

- Invitations include recipient, expiry, project scope, permissions,
  inviter, acceptance time, revocation and access audit events.

- External access must not reveal internal notes, pricing, employee
  data, other customers, full project file stores or private location
  metadata unless specifically granted.

- Support link revocation, expiry, optional passcode, upload size/type
  limits, abuse throttling and a clear external upload consent notice.

## C.5.9 Marketing and portfolio workspace

- Create a curated Showcase from approved completed-job media. Support
  project description, service category, location privacy, before/after
  pairs and customer consent status.

- Generate draft social captions and media variants for connected
  channels. Require an authorized human to review, edit and approve
  every publication.

- Support scheduling and publishing only where the target platform API
  and account permissions permit; provide a manual export fallback.

- Review requests should be sent to actual customers without review
  gating, review manipulation or incentives that violate platform
  policies.

- Portfolio pages and embeddable galleries must be brandable,
  accessible, mobile-responsive and indexed only when the business
  intentionally publishes them.

# C.6 Detailed functional requirements and acceptance checks

| **ID**  | **Requirement**                                                  | **Acceptance check**                                                                                                                                                 |
|---------|------------------------------------------------------------------|----------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| VIS-001 | Capture photos against a selected project and current job visit. | Every upload has project, uploader, captured-at and upload state; project association can be corrected with an audit event.                                          |
| VIS-002 | Capture or upload video with configurable maximum duration/size. | Supported files play in web/mobile; unsupported browser capture falls back to file upload; processing errors are visible.                                            |
| VIS-003 | Store capture timestamp and optional device location.            | Permission is explicit; location accuracy and source are stored; no location is fabricated when unavailable.                                                         |
| VIS-004 | Offline media queue and resumable upload.                        | Airplane-mode capture persists locally; reconnect resumes without duplicate assets; failed items can retry.                                                          |
| VIS-005 | Preserve original media and generate derivatives.                | Original checksum is stable; thumbnails/optimized versions are traceable; public exports are separate derivatives.                                                   |
| VIS-006 | Support descriptions, voice notes and photo captions.            | Captions are searchable and editable; transcription is marked as generated until confirmed.                                                                          |
| VIS-007 | Before/after pairing and comparison view.                        | Each pair links to a project and optional asset/location; exports preserve ordering and labels.                                                                      |
| VIS-008 | OCR/text scanning for labels and documents.                      | Recognized values are editable; user confirms extracted serial/model/ID before using it in business records.                                                         |
| VIS-009 | Photo annotation and markup.                                     | Tools save as a new annotation revision; original remains intact; permissions control edit and export.                                                               |
| VIS-010 | Logo watermark derivative.                                       | Watermark can be positioned/scaled; original is untouched; watermark can be toggled off for internal use.                                                            |
| VIS-011 | Project feed and chronological timeline.                         | New media and relevant job events appear in order with filters and permission-aware visibility.                                                                      |
| VIS-012 | Photo tags, project labels, folders and saved filters.           | Tags apply to media; labels apply to projects; filter combinations can be saved per user or organization.                                                            |
| VIS-013 | Albums, galleries and bulk media actions.                        | Bulk operations are auditable and respect per-item authorization; sharing supports revocation.                                                                       |
| VIS-014 | Project groups, boards and project map.                          | Projects can be grouped and viewed by status/team/location without duplicating the underlying job.                                                                   |
| VIS-015 | Project tasks with assignments and media anchors.                | Task has owner, due date, status, timestamps and optional media coordinate reference.                                                                                |
| VIS-016 | Reusable checklist templates and checklist runs.                 | Published template versions cannot silently change existing runs; required evidence blocks completion.                                                               |
| VIS-017 | Checklist PDF output.                                            | Export includes all responses, required evidence, signer details when applicable and source job/project identifiers.                                                 |
| VIS-018 | Project comments, media comments and @mentions.                  | Mention recipients receive notifications subject to preferences; thread history is retained and searchable.                                                          |
| VIS-019 | Guest link with limited project permissions.                     | Link can expire/revoke; attempts are logged; only granted media/actions are accessible.                                                                              |
| VIS-020 | Authenticated external collaborator.                             | Collaborator can only access invited project and explicitly granted actions; removal revokes access promptly.                                                        |
| VIS-021 | Document/report builder and templates.                           | Reports support reusable blocks, draft/review/approved states, PDF export and source-media provenance.                                                               |
| VIS-022 | AI summary, daily log and progress recap.                        | Output cites selected source media/notes, is labelled AI-generated, editable and requires user approval before sharing.                                              |
| VIS-023 | Voice walkthrough to structured report.                          | Audio/transcript processing shows source text, lets user edit, and does not auto-assert unverified facts.                                                            |
| VIS-024 | AI-assisted checklist generation.                                | AI creates a draft template from instructions/files; admin reviews fields, logic and required evidence before publishing.                                            |
| VIS-025 | Signature collection on field documents.                         | Signed version is immutable; signer identity, intent, timestamp, document hash/version and consent evidence are recorded.                                            |
| VIS-026 | Project QR code.                                                 | QR resolves to an authenticated project route or constrained guest flow; revoked/project-closed policy is respected.                                                 |
| VIS-027 | Company documentation dashboard.                                 | Metrics filter by date, branch, project, user/team and status; every aggregate drills down to source records.                                                        |
| VIS-028 | LiDAR/AR measurements where hardware supports it.                | Device capability is detected; unsupported devices get a graceful fallback; measurement is labelled with method/device and not represented as certified survey data. |
| VIS-029 | Client portfolio and showcase.                                   | Only approved, consented media is publishable; customer privacy and location redaction defaults are enforced.                                                        |
| VIS-030 | Social content and review management integrations.               | Connected-channel scopes are transparent; human approval is mandatory; API failures and publishing status are recorded.                                              |
| VIS-031 | Price book, proposals, invoices and payments.                    | Use shared FSM financial records; no duplicate financial ledgers or unlinked visual-suite transactions.                                                              |
| VIS-032 | Integration sync and webhooks.                                   | Events are idempotent; sync failures appear in an admin log; external record IDs prevent duplicates.                                                                 |
| VIS-033 | Search across project media and documents.                       | Search respects permissions, includes searchable metadata/OCR where enabled and logs sensitive exports.                                                              |
| VIS-034 | Retention, download and deletion controls.                       | Retention policy, legal hold, export and deletion are organization-configurable and auditable.                                                                       |

# C.7 Data model additions and relationship rules

Extend the existing conceptual data model with these entities. Use
UUID/ULID identifiers, organization ownership, created/updated
timestamps, actor attribution and soft-delete/archive semantics as
appropriate. Media originals are immutable; editable state is versioned
separately.

| **Entity group**  | **Entities**                                                                                                                             | **Key attributes / rules**                                                                                                                                             |
|-------------------|------------------------------------------------------------------------------------------------------------------------------------------|------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Project core      | work_projects, project_groups, project_group_members, project_boards, project_board_columns, project_labels                              | organization_id; customer_id; service_location_id; optional job_id; project_code; status; project_timezone; assigned team; visibility; archived_at.                    |
| Media             | media_assets, media_variants, media_upload_sessions, media_tags, media_asset_tags, media_folders                                         | project_id; job_id; job_visit_id; type; object_key; checksum; captured_at; uploaded_at; device metadata; optional lat/long/accuracy; processing status; privacy class. |
| Annotations       | media_annotation_revisions, media_annotation_objects, media_redactions, media_watermark_profiles                                         | Asset revision; vector object type/coordinates; author; version; export derivative; redaction must be applied to derivative and never delete original evidence.        |
| Before/after      | media_comparison_sets, media_comparison_items                                                                                            | Project/location/asset context; pair role; sequence; captions; approved-for-customer flag.                                                                             |
| Organization      | project_tasks, task_assignees, project_comments, comment_mentions, project_conversations                                                 | Task can link to project, visit, media asset and annotation anchor; comments retain thread and access scope.                                                           |
| Checklists        | checklist_templates, checklist_template_versions, checklist_sections, checklist_fields, checklist_runs, checklist_responses              | Published versions immutable; fields define type, required/evidence rules and conditions; run stores template version and completion state.                            |
| Documents         | document_templates, project_documents, document_revisions, document_blocks, report_runs, signatures                                      | Template and document revision IDs; source media references; approval/sharing state; PDF object key; immutable signed revision hash.                                   |
| External access   | project_guests, project_collaborators, share_links, share_link_permissions, share_access_events                                          | Scope, capabilities, expiry, revocation, passcode hash, recipient identity, inviter, audit and abuse signals.                                                          |
| AI and automation | ai_jobs, ai_outputs, ai_source_references, ai_usage_ledger, approval_requests                                                            | Provider/model, job type, credits/cost, source records, generated draft, reviewer, approval status, redaction/retention metadata.                                      |
| Marketing         | showcases, showcase_media, connected_social_accounts, social_posts, review_requests, review_sync_events                                  | Consent evidence, channel scopes, draft/approved/scheduled/published/failed state, external post IDs and engagement metrics.                                           |
| Measurement       | site_scans, scan_measurements, measurement_attachments                                                                                   | Device capability, scan type, capture method, units, precision/confidence, source media and explicit disclaimer.                                                       |
| Integrations      | integration_connections, integration_field_mappings, integration_sync_runs, external_record_links, webhook_endpoints, webhook_deliveries | OAuth secrets encrypted; scoped connection; external IDs; retries; idempotency; delivery status and replay controls.                                                   |

Relationship rules: a work project belongs to exactly one organization;
it may link to one primary job and one service location; it may contain
many media assets, visits, tasks, checklist runs, documents and
participants. A project group contains projects but does not duplicate
them. A media asset may be reused in multiple report revisions through
references, not binary copies. A share link exposes a constrained
projection, never a general authenticated session.

# C.8 API surface additions

Add versioned endpoints to the existing API contract. All endpoints
require organization context and server-side permission checks unless
explicitly documented as a constrained public/guest route.

| **Domain**         | **Representative endpoints**                                                                                                                              | **Notes**                                                                           |
|--------------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------|-------------------------------------------------------------------------------------|
| Projects           | GET/POST /api/v1/projects; GET/PATCH /api/v1/projects/{id}; POST /api/v1/projects/{id}/groups; POST /api/v1/projects/{id}/archive                         | Project lifecycle, job linking, grouping and access settings.                       |
| Media capture      | POST /api/v1/projects/{id}/media/upload-sessions; POST /api/v1/media/{id}/complete; GET /api/v1/projects/{id}/media; GET /api/v1/media/{id}               | Use signed upload URLs, checksum, resumable multipart upload and processing status. |
| Media operations   | POST /api/v1/media/{id}/annotations; POST /api/v1/media/{id}/tags; POST /api/v1/media/comparisons; POST /api/v1/media/bulk-actions                        | Version annotation changes; audit export and destructive actions.                   |
| Tasks/checklists   | POST /api/v1/projects/{id}/tasks; POST /api/v1/checklist-templates; POST /api/v1/projects/{id}/checklist-runs; POST /api/v1/checklist-runs/{id}/submit    | Template versioning, field validation and evidence links.                           |
| Documents          | POST /api/v1/projects/{id}/documents; POST /api/v1/documents/{id}/generate; POST /api/v1/documents/{id}/approve; POST /api/v1/documents/{id}/sign         | Generation is asynchronous; outputs have explicit draft/review/approved state.      |
| Collaboration      | POST /api/v1/projects/{id}/guests; POST /api/v1/projects/{id}/collaborators; POST /api/v1/projects/{id}/share-links; POST /api/v1/share-links/{id}/revoke | Separate guest, collaborator and customer portal authorization models.              |
| AI                 | POST /api/v1/ai/project-summary; POST /api/v1/ai/daily-log; POST /api/v1/ai/walkthrough; POST /api/v1/ai/checklist-draft                                  | AI outputs are drafts, with source references and approval status.                  |
| Insights/marketing | GET /api/v1/insights/documentation; POST /api/v1/showcases; POST /api/v1/social-posts; POST /api/v1/review-requests                                       | External platform scopes, consent and provider-specific availability apply.         |
| Integrations       | GET /api/v1/integrations; POST /api/v1/integrations/{provider}/connect; GET /api/v1/integration-sync-runs; POST /api/v1/webhooks                          | OAuth, signed webhooks, retries, deduplication and audit.                           |

# C.9 Expanded roles and permissions

Reuse the existing role model and add project/media scopes. Permissions
must be enforced by the API and data access layer; hiding a button is
not authorization.

| **Role**              | **Project/media access**                                                                                          | **Sensitive actions**                                                                                             |
|-----------------------|-------------------------------------------------------------------------------------------------------------------|-------------------------------------------------------------------------------------------------------------------|
| Owner / Admin         | All projects in the organization and branches allowed by policy; configure templates, sharing and media settings. | Manage retention, integrations, external sharing policy, marketing channels, export, delete/archive and AI usage. |
| Manager               | Assigned branch/team or all projects per organization policy; view dashboards and manage documentation standards. | Create templates, approve reports, manage collaborators, create showcases, export and archive within scope.       |
| Dispatcher            | Project/job details, visits, team assignments and customer-facing media as permitted.                             | Create tasks and share approved customer updates; no default permission to delete originals or alter signed docs. |
| Technician            | Assigned projects/visits; capture, annotate, caption, comment and complete assigned tasks/checklists.             | Cannot change organization-wide templates, retention, financial records or external sharing defaults.             |
| Office / Finance      | Project media/documents as needed for estimates, disputes and invoices; access according to branch.               | Approve/share reports and invoice evidence; no technician-location history unless separately authorized.          |
| External collaborator | Only the invited project and specific actions.                                                                    | No organization directory, unrelated project, customer database or billing access.                                |
| Guest / customer      | Only the exact shared gallery or project capability.                                                              | May view/upload/comment only when granted; no internal notes, crew details, broad search or full project access.  |

# C.10 Media pipeline, privacy and reliability architecture

- Upload path: client requests an upload session → API authorizes
  project access and creates an asset row → storage issues a short-lived
  signed upload URL → client uploads chunks/parts → client confirms
  completion with checksum → worker validates file type, size, malware
  scan and checksum → generate thumbnails/transcodes/OCR → mark ready
  and emit project activity event.

- Use object storage for originals and derivatives, CDN for authorized
  delivery, signed download URLs, metadata database records and
  background workers. Do not proxy large video binaries through
  application servers unless required by a specific constraint.

- Keep original media immutable. Use derivative objects for resizing,
  redaction, watermarking, rotation correction and public exports.
  Retain provenance from derivative to source asset and transformation
  settings.

- Capture metadata carefully: captured_at, uploaded_at, timezone offset,
  optional coordinates, location accuracy, device/platform, uploader,
  project and visit. Clearly distinguish device metadata from
  server-observed metadata.

- Location privacy: ask permission; allow organization policies to
  disable coordinate collection; support customer-facing GPS stripping;
  never show employee trails to customers; limit access to technician
  location data.

- Offline PWA: persist capture queue and local metadata with bounded
  storage; use an upload state machine; resume uploads where supported;
  detect storage pressure; explain that browser storage can be evicted
  and recommend sync before closing the app.

- Security: sniff MIME type rather than trusting extension; validate
  file size and duration; malware scan documents; rate-limit public
  links; encrypt secrets; enforce tenant and project scopes; log exports
  and share-link access.

- Reliability: maintain upload retry policies, dead-letter queues,
  checksum mismatch handling, orphaned upload cleanup, storage lifecycle
  policies, backup policy for metadata and a media restore strategy.

- Cost controls: calculate storage, transcoding, AI processing, CDN
  egress and backup costs per organization; expose usage transparently;
  provide quotas and alerts rather than surprise bills.

# C.11 AI experience and safeguards

The AI feature family should match the practical use cases identified in
CompanyCam’s current public AI materials: project summary, daily log,
progress recap, walkthrough, photo descriptions and checklist
generation. CompanyCam describes these as AI outputs created from
photos, captions, voice input and project context; equivalent
functionality should be built as reviewable drafts, not unverified
facts. \[CC5\]\[CC6\]

| **AI capability**     | **Inputs**                                                                         | **Output and mandatory controls**                                                                                             |
|-----------------------|------------------------------------------------------------------------------------|-------------------------------------------------------------------------------------------------------------------------------|
| Photo description     | Selected photo, optional technician voice note, job/service context.               | Draft caption, scene summary and suggested tags; user can edit; avoid asserting hidden conditions or safety compliance.       |
| Walkthrough assistant | Voice recording/transcript, photos, project/visit, optional checklist context.     | Structured observations, issues, work completed, materials/questions and next steps; show transcript/source photo references. |
| Daily log             | Today’s project media, tasks, checklist state, notes and visit details.            | Completed work, blockers, unresolved tasks and next-day plan; technician/manager reviews before sharing.                      |
| Progress recap        | Selected date range and media, completed milestones, comments and report template. | Customer-ready timeline and report draft with linked evidence; user chooses which media is safe to publish.                   |
| Checklist generator   | Prompt, approved SOP/PDF, industry template and service type.                      | Draft checklist sections, field types and evidence rules; admin must validate before publishing.                              |
| Marketing content     | Only consented showcase media, service details and approved brand voice.           | Channel-specific caption/image selection; all posts remain pending until human approval.                                      |

- Every AI output must show that it is generated, identify source
  records and allow review/edit/reject.

- Never infer a diagnosis, code compliance, structural safety, insurance
  liability or completion status from an image alone.

- Never publish, send, sign, collect payment, change schedule or alter a
  financial record without explicit authorized user approval.

- Use tenant-scoped retrieval; prevent one customer’s records from
  entering another customer’s context; define provider retention and
  training settings.

- Log model/provider, prompt version, source asset IDs, generated result
  version, token/credit usage, reviewer and approval event.

- Provide non-AI manual workflows with equal functionality. AI outages
  must not prevent capturing photos, completing jobs or generating
  standard reports.

# C.12 Integrations and ecosystem strategy

CompanyCam publicly lists direct integrations across CRM/FSM,
estimating, accounting and calendar categories and points customers to
an automation ecosystem. Its Jobber integration demonstrates an
important pattern: business records create or link to projects, and
jobsite photos then sync back to the corresponding operational record.
\[CC7\]\[CC8\]

Our architecture should make the FSM platform the system of record for
customers, jobs, visits, quotes, invoices and payments. Visual evidence
remains native to our platform; integration adapters synchronize
selected records and media references with external systems.

- Native integration candidates: accounting, calendar, email, SMS, maps,
  payment providers, e-signature and cloud file storage.

- FSM/CRM import and sync: support customer/job/project mapping,
  external IDs, duplicate detection and conflict resolution.

- Public API and webhooks: expose documented event subscriptions and
  rate limits; sign webhook payloads; retry with idempotency; provide
  delivery logs and replay.

- Automation connector: design provider-neutral trigger/action contracts
  so a Zapier-like marketplace can be added without embedding
  vendor-specific logic in core modules.

- Browser extension: later-stage capability for saving approved
  external-page references/files to a project, with explicit user action
  and strict origin/permission rules.

- Integration health page: connection status, last sync, failed events,
  field mappings, reconnect, pause and remove controls.

# C.13 Dashboard and success metrics for visual operations

| **Metric**                | **Definition**                                                                          | **Guardrail**                                                                         |
|---------------------------|-----------------------------------------------------------------------------------------|---------------------------------------------------------------------------------------|
| Documentation coverage    | Share of completed visits with required photo/checklist/report evidence.                | Per-service requirements must be configurable; do not reward irrelevant photo volume. |
| Media sync reliability    | Successful media syncs divided by attempted uploads, with queue age and failure reason. | Segment by OS/browser/network; show unresolved client-side queue items.               |
| Evidence retrieval time   | Time to find a specified job photo/report in usability tests.                           | Track task-based tests, not only search clicks.                                       |
| Checklist completion      | Required checklist runs completed by due time.                                          | Show overdue/incomplete evidence; preserve exception and waiver reason.               |
| Report turnaround         | Time from work completion to approved customer report.                                  | Separate AI draft time from human review/approval time.                               |
| Customer share engagement | Secure gallery/report opens and customer actions where consented.                       | Do not expose recipient tracking beyond the published privacy notice.                 |
| Team collaboration health | Task response time, unresolved mentions and project blockers.                           | Avoid simplistic employee ranking based on photo count alone.                         |
| Storage and AI cost       | Storage, egress, transcoding and AI cost per organization.                              | Provide usage transparency and alerts; avoid unexpected overages.                     |

# C.14 Commercial packaging recommendation

CompanyCam’s current public plans demonstrate tiered packaging across
core capture/storage, collaboration/workflow tools, AI usage,
customer-facing/portfolio features and enterprise controls; features and
prices should be rechecked because the published plan matrix can change.
\[CC2\] Use the packaging logic, not a copied price table.

| **Plan concept** | **Include**                                                                                                                                                                               | **Meter or gate carefully**                                         |
|------------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|---------------------------------------------------------------------|
| Starter          | Core FSM workflow; customer/jobs; essential photo/video capture; timestamps; project feed; basic markup; basic galleries; limited checklist/report templates; standard storage allowance. | Seats, storage, video processing and external share-link volume.    |
| Growth           | More teams; reusable checklists; advanced templates; guest upload; collaborators; project groups; more automation and report capabilities.                                                | Active users, AI credits, advanced automation and integrations.     |
| Professional     | Advanced AI docs; OCR; dashboards; branded reports; customer portal; portfolio/showcases; review and social capabilities as add-ons.                                                      | AI consumption, connected marketing channels and premium analytics. |
| Enterprise       | Multi-branch/corporate portal; SSO; advanced roles; retention policies; audit exports; enterprise integration support and onboarding.                                                     | Organization count, storage commitments, support SLA and API usage. |

Recommendation: do not make basic evidence capture artificially painful.
Photo capture, job timeline, customer history and core job documentation
should be in the base product because they are central to the
operational value proposition. Monetize advanced collaboration, AI
consumption, enterprise controls, marketing, storage-intensive usage and
premium integrations transparently.

# C.15 Delivery plan and engineering backlog additions

| **Epic**                                        | **Priority** | **Implementation order / exit gate**                                                                                                                                             |
|-------------------------------------------------|--------------|----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| E-VIS-01 Project and media foundations          | P0           | Project/job relationship, object storage, upload sessions, media metadata, thumbnail pipeline, security and activity events. Gate: upload/retrieve media safely across tenants.  |
| E-VIS-02 Technician capture and offline sync    | P0           | Mobile capture, video upload, local queue, retry/resume, location permission, sync state. Gate: field pilot can capture through poor connectivity without lost/duplicated media. |
| E-VIS-03 Library, feed, search and tags         | P0           | Project feed, media viewer, captions, tags, labels, filters, galleries and customer-safe share links. Gate: office can find evidence quickly.                                    |
| E-VIS-04 Annotation and before/after            | P0           | Non-destructive markup, comparison pair, export derivative and watermark basics. Gate: annotations survive reload and original proof remains intact.                             |
| E-VIS-05 Tasks and checklists                   | P0/P1        | Quick tasks first; template builder, required fields/evidence, assignment and PDF export next. Gate: a technician completes a repeatable workflow on mobile.                     |
| E-VIS-06 Documents and reports                  | P0/P1        | Template-based photo report and PDF first; block editor, signatures, approvals and advanced exports next. Gate: customer-ready completion report can be created and shared.      |
| E-VIS-07 Comments, mentions and external access | P1           | Project/media comments, notifications, guest links and collaborators with least-privilege access. Gate: external users cannot access unrelated/private data.                     |
| E-VIS-08 AI documentation suite                 | P2           | Summary, daily log, progress recap, walkthrough, AI checklist and source references. Gate: AI draft/review/approval audit trail is in place.                                     |
| E-VIS-09 Dashboard and analytics                | P1/P2        | Documentation coverage, media activity, checklist and report status with drill-down. Gate: metrics reconcile to source records.                                                  |
| E-VIS-10 Measurement and capture hardware       | P3           | LiDAR/AR and dual-camera native capture when mobile applications and supported device APIs are available. Gate: compatibility and measurement limitations clearly tested.        |
| E-VIS-11 Marketing suite                        | P2/P3        | Showcases, portfolio, review requests, social drafts/scheduler and performance. Gate: consent, platform API permissions and human approval confirmed.                            |
| E-VIS-12 Integration ecosystem                  | P1/P2/P3     | Native integration adapters, webhooks, sync dashboard and automation connector. Gate: idempotency and replay testing pass.                                                       |

# C.16 QA scenarios specific to the visual suite

- Tenant A cannot fetch, guess, search, download or share Tenant B media
  by URL, ID, metadata, thumbnail or derived object key.

- A technician captures 30 photos and several short videos offline,
  closes/reopens the PWA, reconnects and completes sync with no
  duplicate records or silent loss.

- A user annotates a photo, creates a watermarked customer derivative
  and downloads the original; the original checksum must remain
  unchanged.

- A job has three visits and two crews; all visit media appears in the
  same job project while each asset retains visit, uploader and
  timestamp context.

- A guest can upload to one project but cannot browse the customer
  directory, see internal notes, view invoices or access another
  project.

- A checklist requires three photos and one signature; submission is
  blocked until valid evidence is attached or an authorized exception is
  recorded.

- A generated AI daily log is edited, rejected and regenerated; all
  versions and source references remain traceable and no draft is sent
  without approval.

- A signed completion report is superseded by a corrected report; the
  signed historical version remains preserved and marked superseded, not
  overwritten.

- A media export strips GPS and internal annotation layers for customer
  sharing when configured; the internal original remains unchanged.

- A failed social post or integration webhook is visible in an
  operations log and can be retried without duplicate publication or
  duplicate external records.

- A storage limit is reached during offline upload; the user receives a
  clear explanation and recovery path, not a false success state.

- LiDAR is unavailable on the current device; UI hides/disables capture
  with a useful explanation and does not produce invented measurements.

# C.17 Updated definition of done

The original Appendix A definition of done continues to apply. For every
visual-suite requirement, also verify: original/derivative separation;
media provenance; tenant/project authorization; upload and offline
recovery behavior; metadata privacy; accessible viewer controls;
export/share permission rules; audit history; storage/AI usage
accounting where applicable; and device/browser capability fallbacks.

# C.18 CompanyCam research references

The following public sources were reviewed on 10 December 2026. They are
used to map capability categories and workflows. They do not authorize
copying protected code, text, interface design, branding, screenshots or
other proprietary material. Re-verify the pages during formal
competitive analysis because feature names, plan availability and
regional eligibility can change.

| **Reference**                                                       | **URL**                                                                             | **Research use**                                                                                                                                                                            |
|---------------------------------------------------------------------|-------------------------------------------------------------------------------------|---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| \[CC1\] CompanyCam - Features & Solutions                           | https://companycam.com/resources/features-solutions                                 | Official catalogue across core tools, advanced solutions, AI reporting and integrations.                                                                                                    |
| \[CC2\] CompanyCam Help Center - CompanyCam Plans Explained         | https://help.companycam.com/en/articles/14477655-companycam-plans-explained         | Current public plan comparison, feature categories, plan gates and enterprise/add-on positioning.                                                                                           |
| \[CC3\] CompanyCam - Advanced Features                              | https://companycam.com/advanced-features/                                           | Public descriptions of dual video, AI, uploads, guest access, QR, LiDAR, dashboard, tasks, checklists, logo stickers, before/after, portfolio, templates, signatures, payments and reviews. |
| \[CC4\] CompanyCam - Documents & Reports                            | https://companycam.com/features/documents-reports                                   | Photo reports, reusable templates, flexible document formatting and AI reporting use cases.                                                                                                 |
| \[CC5\] CompanyCam Help Center - Using AI Features for Documents    | https://help.companycam.com/en/articles/8991633-using-ai-features-for-documents     | AI Summary, Daily Log, Progress Recap and Walkthrough workflows.                                                                                                                            |
| \[CC6\] CompanyCam Help Center - Tasks and Checklists Explained     | https://help.companycam.com/en/articles/16879311-tasks-and-checklists-explained     | Difference between one-off project tasks and reusable checklist processes.                                                                                                                  |
| \[CC7\] CompanyCam Help Center - Projects Explained                 | https://help.companycam.com/en/articles/16416068-projects-explained                 | Project as jobsite home for photos, videos, tasks, documents, tags, comments and external participants.                                                                                     |
| \[CC8\] CompanyCam Integrations                                     | https://companycam.com/integrations                                                 | Public integration directory and Jobber/CRM/FSM/accounting/calendar categories.                                                                                                             |
| \[CC9\] CompanyCam Help Center - Guests and Collaborators Explained | https://help.companycam.com/en/articles/15525961-guests-and-collaborators-explained | Distinct guest and authenticated collaborator access models.                                                                                                                                |
| \[CC10\] CompanyCam Help Center - Marketing Suite Explained         | https://help.companycam.com/en/articles/16995529-marketing-suite-explained          | Social posting, Google review management, showcases and performance dashboard.                                                                                                              |
| \[CC11\] CompanyCam - Project Feed                                  | https://companycam.com/features/project-feed                                        | Organization-level live jobsite photo/video activity feed.                                                                                                                                  |
| \[CC12\] CompanyCam - Annotations                                   | https://companycam.com/features/annotations                                         | Photo markup, descriptions, tags and branded watermark context.                                                                                                                             |
| \[CC13\] CompanyCam Help Center - Jobber Integration                | https://help.companycam.com/en/articles/6828454-connecting-companycam-to-jobber     | Example of mapping FSM requests/quotes/jobs to projects and syncing jobsite media.                                                                                                          |

| **Implementation instruction:** Treat this Appendix C as part of the normative product scope. Update the master backlog, sitemap, entity model, API contracts, permission matrix, QA plan and design system to include these visual-documentation requirements. Do not build the CompanyCam-style module as an isolated product disconnected from CRM, jobs, visits, estimates, invoices and customer history. |
|----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
