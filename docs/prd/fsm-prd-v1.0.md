**PRODUCT REQUIREMENTS DOCUMENT**

**Field Service\
Management Platform**

Engineering-ready product blueprint for a global, web-first,
multi-industry SaaS product

+-----------------------------------------------------------------------+
| **PRODUCT THESIS**                                                    |
|                                                                       |
| Make complex field-service operations feel effortless. Connect the    |
| full customer-to-cash lifecycle in one adaptable platform, with a     |
| fast office experience and a genuinely useful mobile web experience   |
| for technicians.                                                      |
+=======================================================================+
+-----------------------------------------------------------------------+

**Version:** 1.0

**Document date:** 10 December 2026

**Product scope:** Global-ready architecture; focused initial commercial
launch

**Target customer:** Small and midsize field-service businesses

**Initial platform:** Responsive web application + technician PWA

**Status:** Proposed baseline for discovery and engineering planning

*This document is a product and engineering baseline. It is not a
substitute for customer discovery, legal review, payment-provider
approval or production security review.*

# **Document control and how to use this specification**

  -----------------------------------------------------------------------
  **Field**       **Value**
  --------------- -------------------------------------------------------
  Document owner  Product owner / founder

  Primary         Product design, engineering, QA, implementation and
  audience        customer discovery teams

  Version         1.0 - initial engineering baseline

  Status          Proposed; validate market assumptions before committing
                  to launch scope

  Change control  Update requirements, acceptance criteria, API contracts
                  and data model together. Record material decisions in
                  an Architecture Decision Record (ADR).

  Normative       MUST = launch requirement; SHOULD = recommended; MAY =
  language        optional; OUT OF SCOPE = explicitly excluded from MVP.
  -----------------------------------------------------------------------

# **Contents**

-   1\. Executive product definition

-   2\. Strategy, target customers and positioning

-   3\. Product goals, non-goals and assumptions

-   4\. Product architecture and information architecture

-   5\. Personas, roles and permissions

-   6\. Functional requirements and acceptance criteria

-   7\. Core workflows and state models

-   8\. Conceptual data model

-   9\. API and integration contract

-   10\. Recommended technical architecture

-   11\. Security, privacy and tenant isolation

-   12\. Non-functional requirements

-   13\. UX, interaction and design-system specification

-   14\. Technician PWA and offline behavior

-   15\. Notifications, events and automation

-   16\. Reporting, analytics and product metrics

-   17\. Quality assurance and release gates

-   18\. Roadmap and engineering backlog

-   19\. Risks, open decisions and launch checklist

-   Appendix A. AI coding-agent execution brief

-   Appendix B. Reference sources

+-----------------------------------------------------------------------+
| **IMPORTANT SCOPE DECISION**                                          |
|                                                                       |
| Global-ready does not mean launching in every country on day one. The |
| product should support localization, currency, time zones and         |
| configurable tax behavior from the foundation, while the first paid   |
| launch uses one validated jurisdiction and one supported              |
| payment-provider setup.                                               |
+=======================================================================+
+-----------------------------------------------------------------------+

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

+-----------------------------------------------------------------------+
| **CUSTOMER-FACING PROMISE**                                           |
|                                                                       |
| Run your service business with less admin, clearer schedules, better  |
| customer communication and a reliable path from request to completed  |
| work and payment.                                                     |
+=======================================================================+
+-----------------------------------------------------------------------+

## **1.2 Product principles**

-   Workflow before feature count: optimize complete operational
    journeys, not isolated modules.

-   Progressive complexity: make the default path obvious; expose
    advanced controls when needed.

-   One source of truth: customer, quote, job, visit, invoice and
    payment records must remain connected.

-   Field-first execution: desktop is optimized for office operations;
    mobile web is optimized for technicians.

-   Configurable, not bespoke: allow business-specific workflows without
    creating customer-specific code branches.

-   Human control: automate routine actions but require authorization
    and approval for consequential changes.

-   Global by design: localize formatting and business rules without
    hardcoding a single country.

-   Secure by default: tenant isolation and server-side authorization
    are foundational, not later add-ons.

## **1.3 Definition of product success**

A new business can configure its organization, add a customer, create a
request, prepare and send a quote, capture approval, create and schedule
a job, assign a technician, complete and document the work, issue an
invoice, record a payment and see the result in reports --- without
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

  -------------------------------------------------------------------------
  **Dimension**   **Initial target**
  --------------- ---------------------------------------------------------
  Company size    Owner-operated or manager-led business with approximately
                  2--30 field employees.

  Operational     At least one office/admin/dispatcher function, even if
  shape           performed by the owner.

  Work volume     Multiple appointments or jobs each week; recurring or
                  repeat work is common.

  Current tools   Spreadsheets, calendars, messaging apps, paper work
                  orders or disconnected software.

  Buying trigger  Missed follow-ups, schedule confusion, slow invoicing,
                  poor job visibility or growth strain.

  Initial buyer   Owner, general manager or operations manager.

  Daily users     Dispatcher/admin, technician/field employee,
                  owner/manager.

  Initial sales   Founder-led demos and guided onboarding; self-serve trial
  motion          after workflow stability.
  -------------------------------------------------------------------------

## **2.2 Industry sequencing**

  --------------------------------------------------------------------------
  **Wave**    **Industries**          **Template emphasis**
  ----------- ----------------------- --------------------------------------
  Pilot       HVAC, plumbing,         Service request intake, job forms,
  cohort      cleaning, electrical,   checklists, visits, technician
              landscaping (select     assignment, quote/invoice patterns.
              2--3 for design         
              partners)               

  Expansion 1 Pest control, appliance Recurring service, equipment history,
              repair, property        multi-location work, inspection
              maintenance, painting   documentation.

  Expansion 2 Roofing, commercial     Projects, subcontractors, advanced
              maintenance, larger     costing, contracts, multi-party
              contractors             billing and approvals.
  --------------------------------------------------------------------------

The product remains horizontal, but pilot recruitment should be focused.
Recruit a small set of design partners from no more than three priority
industries initially, then add templates based on repeated evidence.

## **2.3 Personas and jobs to be done**

  -------------------------------------------------------------------------
  **Persona**   **Primary job to be       **Pain to remove**
                done**                    
  ------------- ------------------------- ---------------------------------
  Owner / GM    Understand business       Scattered data, unknown cash
                health and keep work      position, weak job visibility.
                profitable.               

  Dispatcher /  Turn incoming work into a Double booking, unclear
  office admin  feasible, communicated    availability, repeated data
                schedule.                 entry, late changes.

  Technician /  Know where to go, what to Hard-to-use mobile tools, missing
  field worker  do, what to record and    details, repeated calls to
                what is next.             office.

  Customer      Request service,          Slow responses, unclear pricing,
                understand the quote,     uncertainty and payment friction.
                know the appointment and  
                pay.                      

  Bookkeeper /  Issue accurate invoices   Inconsistent source data, manual
  finance user  and reconcile payment     corrections, unclear balances.
                status.                   
  -------------------------------------------------------------------------

## **2.4 Positioning and differentiation hypotheses**

-   Adaptive workflow templates: configurable fields, checklists,
    statuses and required completion data by service type.

-   Unified lifecycle: a single source of truth across request, quote,
    job, visit, invoice and payment.

-   Dispatch clarity: a dedicated schedule workspace that highlights
    skill fit, availability, workload and conflicts.

-   Technician simplicity: task-first mobile screens with
    offline-tolerant drafts and low-tap completion.

-   Guided onboarding: import customer/service data, seed industry
    templates and get to first scheduled job quickly.

-   Transparent automation: preview rules, execution history, error
    handling and approval gates.

+-----------------------------------------------------------------------+
| **VALIDATION REQUIREMENT**                                            |
|                                                                       |
| Conduct 15--20 discovery interviews and at least 5 observed workflow  |
| sessions before locking the first vertical templates. Ask users to    |
| show their current workflow; do not rely only on feature wish lists.  |
+=======================================================================+
+-----------------------------------------------------------------------+

# **3. Product goals, non-goals and assumptions**

## **3.1 MVP goals**

-   Enable an organization to manage customers, locations, requests,
    quotes, jobs, visits, technicians, invoices and payment records.

-   Enable a dispatcher to create and assign a scheduled visit with
    clear conflict visibility.

-   Enable a technician to view assigned work and update job execution
    from a smartphone browser/PWA.

-   Enable customers to access secure quote and invoice links and
    approve or pay where supported.

-   Enforce organization isolation and role-based permissions on every
    protected operation.

-   Provide accurate, traceable lifecycle data and a small set of
    trustworthy operational reports.

## **3.2 Non-goals for MVP**

-   Full accounting ledger, tax filing, payroll or HR management.

-   Enterprise procurement, warehouse management or truck replenishment.

-   Autonomous AI agent that changes schedules, sends quotes or charges
    cards without approval.

-   Advanced route optimization with live traffic and multi-stop
    optimization.

-   Native Android/iOS applications; the MVP uses responsive web and a
    technician PWA.

-   Universal payment acceptance in every country at launch.

-   Full marketplace, complex workflow visual builder or
    customer-specific custom code.

## **3.3 Planning assumptions**

  --------------------------------------------------------------------------
  **ID**   **Assumption**                        **Impact if false**
  -------- ------------------------------------- ---------------------------
  A-01     Initial ICP is small/midsize          Onboarding, pricing,
           field-service businesses,             permissions and reporting
           approximately 2--30 field employees.  may need a different
                                                 baseline.

  A-02     One commercial launch jurisdiction    Tax, payments, privacy,
           will be selected after customer and   invoice rules and support
           payment-provider validation.          may change.

  A-03     Web-first means responsive desktop    Native capability
           administration plus mobile technician requirements may pull
           PWA.                                  mobile app work forward.

  A-04     Initial engineering architecture is a Very high scale or team
           modular monolith with separately      topology may eventually
           deployable web, API and worker apps.  justify service extraction.

  A-05     Online payment is enabled only        MVP can launch with
           through an approved provider in the   recorded/manual payments if
           launch jurisdiction.                  gateway approval is
                                                 delayed.

  A-06     Customers can have multiple service   Core data model must change
           locations; jobs can have multiple     if this is excluded, so it
           visits and technicians.               is treated as a firm design
                                                 requirement.
  --------------------------------------------------------------------------

# **4. Product architecture and information architecture**

## **4.1 Product domains**

  ---------------------------------------------------------------------------
  **Domain**       **Scope**
  ---------------- ----------------------------------------------------------
  Workspace        Organization, branch, users, roles, permissions,
                   preferences.

  CRM              Customers, contacts, service locations, assets/equipment
                   (later), history.

  Sales intake     Requests, lead sources, assignments, follow-ups and
                   conversion.

  Catalog          Service categories, services, products/materials, labor
                   rates and templates.

  Quoting          Quotes, revisions, line items, optional items, taxes,
                   approval and deposit intent.

  Operations       Jobs, work orders, visits, assignments, checklists, notes,
                   attachments and signatures.

  Scheduling       Calendar, availability, working hours, schedule blocks and
                   conflict detection.

  Financials       Invoices, invoice lines, payments, refunds, payment
                   allocation and receivables.

  Communications   Email/SMS provider adapters, notifications, templates and
                   conversation timeline.

  Insights         Operational dashboard, reports and exports.

  Platform         Multi-tenancy, audit logs, subscription entitlements, API
                   keys, webhooks and integrations.
  ---------------------------------------------------------------------------

## **4.2 Primary navigation and sitemap**

  -------------------------------------------------------------------------------
  **Navigation   **Pages / routes**                               **MVP status**
  group**                                                         
  -------------- ------------------------------------------------ ---------------
  Overview       /app/overview                                    P0

  Work           /app/requests; /app/jobs; /app/schedule          P0

  Customers      /app/customers; /app/customers/:id;              P0
                 /app/locations/:id                               

  Sales          /app/quotes; /app/quotes/:id; /app/invoices;     P0
                 /app/invoices/:id; /app/payments                 

  Team           /app/team; /app/team/:id; /app/availability      P0

  Services       /app/services; /app/service-categories;          P0 basic;
                 /app/templates                                   templates P1
                                                                  advanced

  Reports        /app/reports; /app/reports/:report               P0 basic

  Settings       /app/settings/business; /users; /roles;          P0 core
                 /notifications; /integrations; /billing          settings

  Customer       /portal/quote/:token; /portal/invoice/:token;    P0 secure
  access         /portal/request/:token                           quote/invoice
                                                                  links; full
                                                                  portal P1

  Technician     /field/today; /field/jobs/:id; /field/profile    P0 mobile-first
  -------------------------------------------------------------------------------

## **4.3 Global application shell**

-   Left navigation: collapsible, grouped by workflow, remembers user
    preference.

-   Top bar: organization/branch switcher, global search, quick create,
    notifications, help and user menu.

-   Page header: title, breadcrumb where needed, primary action and
    contextual secondary actions.

-   Content region: responsive grid with sensible max widths; dense
    operational pages may use full width.

-   Quick-create menu: request, customer, quote, job and invoice,
    permission-aware.

-   Global search: customer, location, request, quote, job and invoice;
    results scoped to current organization and permitted records.

-   Activity timeline: shared, chronological history on customer, quote,
    job and invoice records.

# **5. Personas, roles and permissions**

## **5.1 Roles**

  ------------------------------------------------------------------------
  **Role**     **Intended user**  **Default access summary**
  ------------ ------------------ ----------------------------------------
  Owner        Business owner /   Full organization access, billing,
               account holder     roles, exports and all business records.

  Admin        Office manager /   Operational and configuration access;
               system             subscription ownership may remain
               administrator      owner-only.

  Dispatcher   Scheduling /       Customer, request, quote and job
               office staff       operations; schedule and assignment
                                  management; limited financial settings.

  Technician   Field employee     Assigned jobs/visits, limited customer
                                  contact details, checklists, notes, time
                                  and completion updates.

  Finance      Bookkeeper /       Quotes view, invoices, payments, refunds
               finance staff      subject to explicit permission; no
                                  technician management by default.

  Read-only    Supervisor /       View permitted reports and records; no
  manager      auditor            create/update/delete unless granted.

  Customer     Customer using     Only their own explicitly shared quote,
  (external)   secure public      appointment, invoice and payment
               link/portal        information.
  ------------------------------------------------------------------------

## **5.2 Permission model**

Implement permissions as actions on resources, not scattered role-name
checks. Example permissions: customer.read, customer.create,
customer.update, customer.archive, quote.create, quote.send,
quote.approve_internal, job.assign, job.complete, schedule.manage,
invoice.issue, payment.record, payment.refund, reports.view,
users.invite, roles.manage, organization.settings.manage and
subscription.manage.

  ----------------------------------------------------------------------------------------------------------------
  **Resource / action**  **Owner**   **Admin**   **Dispatcher**     **Technician**   **Finance**   **Read-only**
  ---------------------- ----------- ----------- ------------------ ---------------- ------------- ---------------
  Customers: read        Yes         Yes         Yes                Assigned jobs    Yes           Yes
                                                                    only                           

  Customers:             Yes         Yes         Yes                Limited notes    No            No
  create/update                                                     only                           

  Quotes: create/send    Yes         Yes         Yes                No               View only     No

  Jobs: create/update    Yes         Yes         Yes                Assigned         No            No
                                                                    execution fields               

  Schedule:              Yes         Yes         Yes                No               No            View only
  assign/reassign                                                                                  

  Job completion         Yes         Yes         Override only      Assigned visits  No            No

  Invoices: issue        Yes         Yes         Permission-based   No               Yes           No

  Payments/refunds       Yes         Yes         Record only if     No               Yes           No
                                                 granted                                           

  Users/roles            Yes         Yes\*       No                 No               No            No

  Subscription/billing   Yes         No by       No                 No               No            No
                                     default                                                       
  ----------------------------------------------------------------------------------------------------------------

\*Admin access to roles is a configurable organization policy.
Subscription ownership remains restricted to the owner or explicitly
delegated billing administrator.

## **5.3 Authorization rules**

-   Every API request MUST resolve an authenticated user and authorized
    organization context.

-   Every protected query MUST scope to organization_id and, where
    relevant, branch_id and record-level assignment policy.

-   Technicians MUST only access assigned jobs/visits unless an explicit
    permission grants broader team visibility.

-   Public quote/invoice tokens MUST be high entropy, revocable,
    purpose-limited, rate-limited and never expose internal notes.

-   Frontend visibility is convenience only; the backend is the
    authorization authority.

-   Privileged actions MUST be audited with actor, target, action,
    timestamp and request context.

# **6. Functional requirements and acceptance criteria**

Priority definitions: P0 = required for paid MVP launch; P1 = next
release after core workflow stability; P2 = competitive expansion. Each
requirement below is testable and should be converted into engineering
tickets with design and API dependencies.

## **6.1 Organization onboarding and workspace**

  ---------------------------------------------------------------------------------------
  **ID**        **Priority**   **Requirement**           **Acceptance criteria**
  ------------- -------------- ------------------------- --------------------------------
  **ORG-001**   P0             A user can create an      Given a valid signup, when
                               organization with         onboarding is completed, then an
                               legal/display name,       organization and owner
                               primary country, default  membership are created with
                               currency, time zone,      explicit defaults and audit
                               locale and business       event.
                               contact details.          

  **ORG-002**   P0             The owner can configure   Saved settings persist and are
                               business hours, working   reflected by scheduling,
                               week, service address,    formatting and generated
                               invoice contact details   customer documents.
                               and default preferences.  

  **ORG-003**   P0             The owner/admin can       Invitee receives a time-limited
                               invite a user by email    invite; expired/revoked
                               and assign a role.        invitations cannot be accepted;
                                                         accepted users join only the
                                                         intended organization.

  **ORG-004**   P0             The workspace supports    Quote and invoice previews show
                               organization-level        the current saved organization
                               branding basics: logo,    branding; old issued documents
                               business name, contact    retain snapshots.
                               details and document      
                               footer.                   

  **ORG-005**   P1             The organization can      A user with branch scope sees
                               create branches with      only permitted branches; jobs
                               address, time zone,       retain the branch context at
                               working hours and staff   creation.
                               assignment rules.         
  ---------------------------------------------------------------------------------------

## **6.2 Customer CRM and service locations**

  ---------------------------------------------------------------------------------------
  **ID**        **Priority**   **Requirement**           **Acceptance criteria**
  ------------- -------------- ------------------------- --------------------------------
  **CRM-001**   P0             Create individual and     Required fields validate;
                               business customer records duplicate warnings appear for
                               with names, email, phone, likely matching email/phone;
                               tags and internal notes.  user can deliberately create a
                                                         distinct record with audit
                                                         context.

  **CRM-002**   P0             A customer can have       Each location has address, geo
                               multiple contacts and     coordinates where available,
                               multiple service          access instructions and
                               locations.                active/inactive state; jobs
                                                         reference a specific location.

  **CRM-003**   P0             A customer profile        Related records are correctly
                               displays related          scoped and navigable; no history
                               requests, quotes, jobs,   is visible across tenants.
                               invoices, payments and    
                               communication/activity    
                               history.                  

  **CRM-004**   P0             Users can search, filter, Filters combine predictably;
                               sort, paginate and export exports include only authorized
                               customers within their    records and are logged.
                               permission scope.         

  **CRM-005**   P1             Store customer            Opt-out state is respected by
                               preferences and service   all applicable message workflows
                               communication             and recorded with source/time.
                               preferences.              

  **CRM-006**   P1             Support custom fields by  Field definitions validate type
                               entity, with typed values and requiredness; deleted fields
                               and configured            do not destroy historical values
                               visibility.               without explicit migration.
  ---------------------------------------------------------------------------------------

## **6.3 Requests and lead intake**

  ---------------------------------------------------------------------------------------
  **ID**        **Priority**   **Requirement**           **Acceptance criteria**
  ------------- -------------- ------------------------- --------------------------------
  **REQ-001**   P0             Create requests manually  Request receives unique
                               with customer, location,  human-readable number; required
                               service category,         data validates; creator and
                               description, source and   creation time are recorded.
                               preferred timing.         

  **REQ-002**   P0             Track request status and  Allowed status transitions are
                               owner/assignee.           validated; list and dashboard
                                                         counts reflect committed state.

  **REQ-003**   P0             Convert a request into a  Conversion links original
                               quote or directly into a  request and copies relevant
                               job.                      customer/location/service
                                                         context without duplicating
                                                         customer records.

  **REQ-004**   P0             Capture requests from a   Public form is rate-limited,
                               public web form using an  spam-protected and creates a
                               organization-specific     request in the correct
                               secure endpoint/token.    organization only.

  **REQ-005**   P1             Track lead source and     Reports can group requests by
                               follow-up due date.       source and show overdue
                                                         follow-ups.

  **REQ-006**   P1             Automated acknowledgement Notification is queued once,
                               email to customer after a delivery status is visible, and
                               public request.           retry does not create duplicate
                                                         messages.
  ---------------------------------------------------------------------------------------

## **6.4 Service catalog and pricing**

  ---------------------------------------------------------------------------------------
  **ID**        **Priority**   **Requirement**           **Acceptance criteria**
  ------------- -------------- ------------------------- --------------------------------
  **CAT-001**   P0             Manage service categories Service can be added to a
                               and reusable service      quote/job; archived services
                               items with name,          remain available on historical
                               description, default      documents.
                               duration and default      
                               price.                    

  **CAT-002**   P0             Support line item types:  Each type has explicit
                               service/labor,            calculation behavior and appears
                               product/material, fee,    correctly on quote/invoice
                               discount and tax.         preview.

  **CAT-003**   P0             Support unit, quantity,   Totals use decimal-safe
                               unit price, tax treatment arithmetic; internal cost/margin
                               and optional internal     is never exposed to customers
                               cost.                     unless explicitly configured.

  **CAT-004**   P1             Create industry templates Template application creates
                               containing default        editable organization-level
                               categories, forms and     copies; template updates do not
                               checklists.               silently overwrite customer
                                                         customizations.

  **CAT-005**   P1             Support price books by    Price selection is deterministic
                               branch, customer segment  and quote line item stores the
                               or effective date.        price snapshot used at
                                                         creation/issue.
  ---------------------------------------------------------------------------------------

## **6.5 Quotes and approvals**

  ---------------------------------------------------------------------------------------
  **ID**        **Priority**   **Requirement**           **Acceptance criteria**
  ------------- -------------- ------------------------- --------------------------------
  **QUO-001**   P0             Create a quote linked to  Quote receives unique number,
                               a customer, service       issue date, expiry date,
                               location and optionally a currency and draft status.
                               request/job.              

  **QUO-002**   P0             Add, edit, reorder and    Subtotal, tax and total
                               remove line items with    recalculate consistently on
                               quantities, discounts and server and client; server total
                               tax rules.                is authoritative.

  **QUO-003**   P0             Preview and send a        Preview matches issued snapshot;
                               branded PDF/email with a  link can be revoked/expired;
                               secure customer-facing    internal notes and costs are
                               link.                     never exposed.

  **QUO-004**   P0             Customer can approve or   Approval records timestamp,
                               request changes to a      token context and quote
                               quote through a secure    revision; customer cannot
                               public page.              approve a superseded revision.

  **QUO-005**   P0             Convert an approved quote Job references quote and copies
                               into a job.               accepted line items and terms;
                                                         duplicate conversion is blocked
                                                         or produces an explicit
                                                         additional job action.

  **QUO-006**   P1             Support quote revisions   Each issued revision is
                               and optional/add-on       immutable; customer approval is
                               items.                    tied to one revision; optional
                                                         items are clearly
                                                         included/excluded in totals.

  **QUO-007**   P1             Support deposit           Deposit amount and payment
                               requirement and deposit   status are visible; job creation
                               due state.                rules respect configured deposit
                                                         policy without assuming payment
                                                         capture.
  ---------------------------------------------------------------------------------------

## **6.6 Jobs and work orders**

  ---------------------------------------------------------------------------------------
  **ID**        **Priority**   **Requirement**           **Acceptance criteria**
  ------------- -------------- ------------------------- --------------------------------
  **JOB-001**   P0             Create a job from a       Job always links to organization
                               request, approved quote   and customer; source links are
                               or directly.              optional and explicit.

  **JOB-002**   P0             A job has a service       Required fields validate;
                               location, description,    internal instructions are not
                               priority, status,         shown to customer-facing views
                               expected duration and     unless marked shareable.
                               internal instructions.    

  **JOB-003**   P0             A job supports one or     Multiple visits and multiple
                               more visits and one or    technicians are supported
                               more technician           without duplicating the job
                               assignments per visit.    header.

  **JOB-004**   P0             A job supports activity   Every mutation is timestamped;
                               timeline, notes,          attachment access is tenant- and
                               attachments and           permission-scoped.
                               configurable checklist    
                               items.                    

  **JOB-005**   P0             Authorized users can      Completion blocked when required
                               complete a visit and/or   checklist/signature/fields are
                               close a job based on      incomplete unless a permitted
                               configured completion     override is used and audited.
                               requirements.             

  **JOB-006**   P0             A job can be invoiced     Invoice line items reference
                               directly or by visit,     source job/visit and preserve
                               depending on organization pricing snapshots.
                               billing preference.       

  **JOB-007**   P1             Support change            Additional work is separately
                               orders/additional work    described and approved before it
                               requests.                 changes the billable scope,
                                                         unless emergency override is
                                                         explicitly recorded.

  **JOB-008**   P1             Support service           Asset history shows prior jobs,
                               assets/equipment linked   warranties and maintenance
                               to customer locations.    events without duplicating
                                                         customer or location data.
  ---------------------------------------------------------------------------------------

## **6.7 Scheduling and dispatch**

  ---------------------------------------------------------------------------------------
  **ID**        **Priority**   **Requirement**           **Acceptance criteria**
  ------------- -------------- ------------------------- --------------------------------
  **SCH-001**   P0             Display jobs/visits in    Calendar uses
                               day and week calendar     organization/branch time zone
                               views with                and displays unscheduled jobs
                               technician/team filters.  separately.

  **SCH-002**   P0             Create, edit, reschedule  Changes persist atomically and
                               and cancel a visit with   create activity/audit events;
                               assigned technician(s),   affected users are notified
                               start/end, location and   according to preferences.
                               status.                   

  **SCH-003**   P0             Detect overlapping        Conflict is visible and
                               assignments and show      explainable; configurable
                               availability conflicts    override permission allows
                               before confirming.        deliberate double-booking with
                                                         reason/audit.

  **SCH-004**   P0             Support unassigned visits A visit cannot be hidden because
                               and dispatcher assignment it is unscheduled;
                               from a job queue.         dashboard/list shows unassigned
                                                         and overdue work.

  **SCH-005**   P0             Support working hours,    Availability calculation
                               time off and manual       respects working hours, approved
                               schedule blocks.          time off, existing assignments
                                                         and branch time zone.

  **SCH-006**   P1             Map view shows job        Map access obeys user
                               locations and             permissions and location privacy
                               technician/crew           settings; map failure does not
                               assignments.              block list/calendar use.

  **SCH-007**   P1             Suggest technicians based Suggestions are advisory with
                               on availability, skills,  visible reasons; dispatcher
                               workload and optional     confirms assignment; no opaque
                               travel distance.          autonomous scheduling.

  **SCH-008**   P1             Support recurring visits  Recurrence rules use local time
                               and schedule generation.  zone and daylight-saving
                                                         behavior; generated visits are
                                                         idempotent and editable
                                                         individually or by series.
  ---------------------------------------------------------------------------------------

## **6.8 Technician mobile workspace / PWA**

  -----------------------------------------------------------------------------------------
  **ID**        **Priority**   **Requirement**             **Acceptance criteria**
  ------------- -------------- --------------------------- --------------------------------
  **TEC-001**   P0             Technician sees             Only authorized assignments
                               today/upcoming assigned     appear; schedule changes refresh
                               visits in a mobile-first    without requiring full sign-out.
                               list.                       

  **TEC-002**   P0             Technician opens a visit to Sensitive information is limited
                               see customer, address,      to job need; internal-only
                               contact, job instructions,  fields are labelled and hidden
                               service items and           from external views.
                               checklist.                  

  **TEC-003**   P0             Technician can update visit Changes are persisted and
                               status, add notes, upload   reflected in office view;
                               photos and complete         duplicate submissions are safely
                               checklist items.            handled.

  **TEC-004**   P0             Technician can record       Time entries retain actor,
                               start/stop time and mark    timestamp and related visit;
                               travel/on-site states where edits require permission and
                               enabled.                    audit history.

  **TEC-005**   P0             Capture customer            Signature is stored securely
                               acknowledgement/signature   with signer name, timestamp and
                               where required.             explicit purpose; never
                                                           represented as a legal guarantee
                                                           without jurisdiction review.

  **TEC-006**   P0             Provide installable PWA     User can distinguish saved,
                               experience and clear        pending sync and failed changes;
                               online/offline/sync state.  no silent data loss.

  **TEC-007**   P1             Support offline access to   Only minimum required data is
                               assigned work and draft     cached; queued writes are
                               updates.                    reconciled and conflicts
                                                           surfaced; logout clears
                                                           protected local cache.
  -----------------------------------------------------------------------------------------

## **6.9 Invoicing and payment records**

  ---------------------------------------------------------------------------------------
  **ID**        **Priority**   **Requirement**           **Acceptance criteria**
  ------------- -------------- ------------------------- --------------------------------
  **FIN-001**   P0             Create an invoice from a  Invoice receives unique number,
                               job/visit or manually.    currency, customer/location
                                                         snapshot, line items and due
                                                         date.

  **FIN-002**   P0             Issue and send invoice    Issued invoice is immutable
                               PDF/email with secure     except through documented credit
                               public view link.         note/void/reissue process; link
                                                         can be revoked.

  **FIN-003**   P0             Record manual/offline     Payment allocation reduces
                               payment with method,      outstanding balance accurately
                               amount, date, reference   and creates audit event.
                               and notes.                

  **FIN-004**   P0             Track invoice states:     State derives from
                               draft, issued, partially  issue/due/payment data; no
                               paid, paid, overdue,      contradictory state can be set
                               void.                     manually.

  **FIN-005**   P0             Support partial payment   Total allocations cannot exceed
                               and multiple payment      collectible balance unless an
                               allocations.              explicit overpayment/credit
                                                         workflow exists.

  **FIN-006**   P0             Provide one               Provider webhook is
                               payment-provider          signature-verified, idempotent
                               integration for the       and reconciled with local
                               chosen launch             transaction state.
                               jurisdiction.             

  **FIN-007**   P1             Support credit notes,     Original financial records
                               refunds and payment       remain traceable; refund does
                               reversals.                not erase original payment.

  **FIN-008**   P1             Support deposits and      Deposit and progress invoice
                               invoice schedules by      states reconcile against total
                               job/visit.                agreed job value without double
                                                         billing.
  ---------------------------------------------------------------------------------------

## **6.10 Customer-facing secure pages**

  ---------------------------------------------------------------------------------------
  **ID**        **Priority**   **Requirement**           **Acceptance criteria**
  ------------- -------------- ------------------------- --------------------------------
  **CUS-001**   P0             Customer can view a quote Only the intended quote revision
                               through a tokenized link  is exposed; token is revocable
                               and approve/request       and expires according to policy.
                               changes.                  

  **CUS-002**   P0             Customer can view an      Only customer-facing invoice
                               invoice and its balance   fields and documents are
                               through a tokenized link. exposed; internal notes and cost
                                                         data are excluded.

  **CUS-003**   P0             Customer can follow a     Payment status returns from
                               payment link through the  verified provider event or
                               configured provider.      reconciled provider query;
                                                         browser redirect alone is not
                                                         treated as proof of payment.

  **CUS-004**   P1             Customer can submit a     Submission creates a request,
                               service request using an  respects consent and displays
                               organization-branded      clear confirmation/error states.
                               form.                     

  **CUS-005**   P1             Customer portal supports  Authenticated customer can
                               appointment overview and  access only linked profile
                               service history.          records, with account recovery
                                                         and identity verification.
  ---------------------------------------------------------------------------------------

## **6.11 Team, settings, notifications and reporting**

  ----------------------------------------------------------------------------------------
  **ID**         **Priority**   **Requirement**           **Acceptance criteria**
  -------------- -------------- ------------------------- --------------------------------
  **TEAM-001**   P0             Manage employee profiles, Inactive users cannot receive
                                roles, skills and         new assignments; historical
                                active/inactive status.   records remain attributable.

  **TEAM-002**   P0             Configure working hours   Scheduling engine uses saved
                                and availability.         settings and time zone;
                                                          temporary overrides are
                                                          auditable.

  **NOT-001**    P0             Send essential email      Messages use templates, are
                                notifications for         queued, have delivery status and
                                invitation, quote,        do not block the user-facing
                                approval, schedule and    transaction.
                                invoice events.           

  **NOT-002**    P0             Allow user/organization   Opt-outs are enforced before
                                notification preferences  sending; mandatory transactional
                                and customer              communication is handled
                                communication consent.    according to lawful basis and
                                                          local review.

  **REP-001**    P0             Dashboard shows scheduled Each metric has a documented
                                jobs, unassigned jobs,    definition, date range and
                                requests, quote pipeline, drill-down; totals reconcile to
                                issued invoices and       source records.
                                outstanding balances.     

  **REP-002**    P0             Provide basic             Filters are timezone-aware;
                                date-filtered job, quote  exports match on-screen
                                and invoice reports.      filtering and are
                                                          permission-scoped.

  **CFG-001**    P0             Configure currency,       New records use current
                                locale, time zone, date   settings; historical issued
                                format, invoice prefix    records retain snapshots.
                                and business details.     

  **CFG-002**    P1             Configure custom          Changes are validated and
                                statuses, fields,         versioned; existing records
                                checklists and industry   retain historical meaning.
                                templates.                
  ----------------------------------------------------------------------------------------

# **7. Core workflows and state models**

## **7.1 Request lifecycle**

  ------------------------------------------------------------------------
  **State**    **Meaning**               **Allowed next states**
  ------------ ------------------------- ---------------------------------
  New          Received, not yet         Contacted, qualified, declined,
               triaged.                  converted, closed

  Contacted    Customer contacted;       Qualified, declined, converted,
               details being confirmed.  closed

  Qualified    Work appears suitable and Quoted, converted, declined,
               is ready for quote/job.   closed

  Quoted       Quote has been            Converted, declined, closed
               created/linked.           

  Converted    Request linked to a job   Terminal for request
               or accepted commercial    
               workflow.                 

  Declined /   Not proceeding.           Reopen only with explicit
  Closed                                 permission and audit
  ------------------------------------------------------------------------

## **7.2 Quote lifecycle**

  -----------------------------------------------------------------------
  **State**     **Rule**
  ------------- ---------------------------------------------------------
  Draft         Editable; not customer-visible by default.

  Sent          Issued snapshot exists; customer-facing link is active.

  Viewed        Optional engagement signal; not an approval.

  Changes       Customer has requested a revision; current issued
  requested     revision remains immutable.

  Approved      Approval applies to a specific revision, actor and
                timestamp.

  Declined      Customer declined; retain history.

  Expired       Validity period elapsed; reissue/revision required.

  Converted     Linked to job; conversion idempotency enforced.

  Voided        Explicitly invalidated with reason; historical version
                retained.
  -----------------------------------------------------------------------

## **7.3 Job and visit lifecycle**

  --------------------------------------------------------------------------
  **Object**   **Suggested states**       **Rules**
  ------------ -------------------------- ----------------------------------
  Job          Draft, ready, scheduled,   Job lifecycle summarizes overall
               in progress, on hold,      work; it is not the calendar slot.
               completed, cancelled       

  Visit        Unscheduled, scheduled,    A job may contain multiple visits;
               dispatched, en route, on   each visit has its own schedule
               site, in progress,         and execution state.
               completed, cancelled,      
               missed                     

  Assignment   Assigned, accepted         A visit can have multiple
               (optional), started,       technician assignments; assignment
               completed, removed         status is separate from visit
                                          status.
  --------------------------------------------------------------------------

Do not allow arbitrary status writes from the client. Implement explicit
transition commands, validate permissions and prerequisites on the
server, and publish corresponding domain events after commit.

## **7.4 Invoice and payment lifecycle**

  --------------------------------------------------------------------------
  **Object**   **States / calculations**  **Rules**
  ------------ -------------------------- ----------------------------------
  Invoice      Draft, issued, partially   Overdue is derived from due date
               paid, paid, overdue, void  and open balance. Issued documents
                                          are immutable.

  Payment      Pending, succeeded,        Provider state is updated from
               failed, cancelled,         verified webhook/reconciliation;
               refunded, partially        never trust browser redirect
               refunded                   alone.

  Allocation   Unallocated / partially    An invoice balance equals issued
               allocated / allocated      collectible total less valid
                                          allocations and credits.
  --------------------------------------------------------------------------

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

+-----------------------------------------------------------------------+
| **REQUIRED EXCEPTION PATHS**                                          |
|                                                                       |
| MVP must also handle direct jobs without quotes, rescheduling,        |
| cancelled visits, partial completion, additional work notes, failed   |
| notifications, failed payment attempts, partial payment, invoice      |
| voiding and technician reassignment.                                  |
+=======================================================================+
+-----------------------------------------------------------------------+

# **8. Conceptual data model**

## **8.1 Core entities and ownership**

  -------------------------------------------------------------------------------
  **Entity**          **Key fields               **Relationship / notes**
                      (illustrative)**           
  ------------------- -------------------------- --------------------------------
  Organization        id, name, slug,            Tenant root. All business
                      country_code,              records belong to an
                      default_currency,          organization.
                      timezone, locale, status   

  Branch              id, organization_id, name, Optional branch scope;
                      address, timezone,         organizations without branches
                      working_hours              use a default workspace
                                                 location.

  User                id, email, name,           Global identity; organization
                      auth_subject, status       access through membership.

  Membership          id, organization_id,       Join table with unique
                      user_id, role_id,          organization/user membership.
                      branch_scope               

  Role / Permission   id, organization_id, name; Roles map to granular permission
                      permission_key             keys.

  Customer            id, organization_id,       Customer can have many contacts
                      customer_type,             and locations.
                      display_name, status       

  CustomerContact     id, organization_id,       Contact person; primary contact
                      customer_id, name, email,  flag is constrained per customer
                      phone                      as appropriate.

  ServiceLocation     id, organization_id,       Customer property/site; jobs
                      customer_id, address       reference a specific location.
                      fields, timezone,          
                      geo_point                  

  Request             id, organization_id,       Optional customer linkage for
                      customer_id, location_id,  new leads; support unconverted
                      source, status,            inquiries.
                      assignee_id                

  ServiceItem         id, organization_id,       Catalog definition; historical
                      category_id, code, name,   document lines snapshot values.
                      duration, active           

  Quote               id, organization_id,       Quote header; revision/issued
                      customer_id, location_id,  snapshot is immutable.
                      request_id, status,        
                      currency, revision         

  QuoteLine           id, organization_id,       Line details and pricing
                      quote_id, item_type,       snapshot.
                      description, qty,          
                      unit_price, tax_code       

  Job                 id, organization_id,       Operational record; can be
                      customer_id, location_id,  created without request/quote.
                      quote_id, request_id,      
                      status, priority           

  JobVisit            id, organization_id,       One job may have multiple
                      job_id, start_at_utc,      visits.
                      end_at_utc, timezone,      
                      status                     

  VisitAssignment     id, organization_id,       Supports multiple technicians
                      visit_id, user_id,         per visit.
                      assignment_status          

  ChecklistTemplate / template_id; run_id,       Template is configurable; run
  ChecklistRun        job_id/visit_id, responses stores historical result
                                                 snapshot.

  TimeEntry           id, organization_id,       Immutable or adjustment-audited
                      user_id, job_id, visit_id, time records.
                      started_at, ended_at       

  Attachment          id, organization_id,       Private object storage; access
                      storage_key, entity_type,  through authorized signed URLs.
                      entity_id, mime_type, size 

  Invoice             id, organization_id,       Issued invoice stores
                      customer_id, job_id,       legal/customer/pricing
                      currency, status,          snapshots.
                      issued_at, due_at          

  InvoiceLine         id, organization_id,       Historical billing line.
                      invoice_id,                
                      source_line_id,            
                      description, qty,          
                      unit_price, tax_snapshot   

  Payment             id, organization_id,       Provider transaction or manual
                      provider,                  payment record.
                      provider_reference,        
                      amount_minor, currency,    
                      status                     

  PaymentAllocation   id, organization_id,       Supports partial and split
                      payment_id, invoice_id,    allocations.
                      amount_minor               

  AuditEvent          id, organization_id,       Append-only security/business
                      actor_id, action,          audit trail.
                      entity_type, entity_id,    
                      occurred_at, metadata      

  Notification        id, organization_id,       Delivery lifecycle and retry
                      recipient, channel,        metadata.
                      template, status,          
                      provider_id                

  Subscription /      id, organization_id,       SaaS billing and feature gating;
  Entitlement         plan_id, status, features, not part of customer invoice
                      limits                     ledger.
  -------------------------------------------------------------------------------

## **8.2 Data integrity rules**

-   Use UUIDs or equivalent opaque identifiers for internal IDs; use
    separate human-readable numbers for quote, job and invoice
    references.

-   Use organization_id on tenant-owned tables and composite constraints
    where needed to prevent cross-tenant foreign-key relationships.

-   Use database transactions for quote conversion, invoice issuance,
    payment allocation and other multi-record operations.

-   Store money as integer minor units with ISO 4217 currency code, or
    use exact decimal types with explicit currency scale. Never use
    binary floating point for money.

-   Snapshot customer address, legal/display name, currency, terms, tax
    treatment and line descriptions on issued financial documents.

-   Store timestamps in UTC and retain the relevant IANA time-zone
    identifier for appointments, recurrence and display.

-   Support soft archive for operational records where appropriate; do
    not hard-delete issued financial records or audit events.

-   Enforce unique constraints for organization-scoped human-readable
    numbers and idempotency keys.

-   Use optimistic concurrency/version fields on frequently edited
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

-   Expose a versioned REST API under /api/v1 for web, PWA, integrations
    and future native apps.

-   Publish an OpenAPI contract and generate typed clients where
    practical. Use the current supported OpenAPI specification version
    accepted by the chosen toolchain.

-   Use consistent response envelopes, pagination, filtering and error
    codes.

-   Use idempotency keys for create/issue/pay/convert operations that
    may be retried.

-   Use cursor pagination for high-volume event/list endpoints; offset
    pagination is acceptable for small administrative lists.

-   Use ETags or version numbers for concurrency-sensitive updates.

-   Never expose database table structure as the public API contract.

-   All writes validate permissions, tenant scope, state transitions and
    business invariants on the server.

## **9.2 Endpoint inventory**

  --------------------------------------------------------------------------
  **Domain**      **Representative endpoints**
  --------------- ----------------------------------------------------------
  Auth /          POST /auth/signup; POST /auth/login; POST /organizations;
  workspace       GET /organizations/current; POST
                  /organizations/:id/invitations

  Users / access  GET /users; PATCH /users/:id; GET /roles; POST /roles; PUT
                  /roles/:id/permissions

  Customers       GET /customers; POST /customers; GET /customers/:id; PATCH
                  /customers/:id; GET /customers/:id/timeline

  Locations       POST /customers/:id/locations; GET /locations/:id; PATCH
                  /locations/:id

  Requests        GET /requests; POST /requests; PATCH /requests/:id; POST
                  /requests/:id/convert-to-quote; POST
                  /requests/:id/convert-to-job

  Catalog         GET /services; POST /services; PATCH /services/:id; GET
                  /service-categories

  Quotes          GET /quotes; POST /quotes; GET /quotes/:id; POST
                  /quotes/:id/revisions; POST /quotes/:id/send; POST
                  /quotes/:id/convert-to-job

  Jobs / visits   GET /jobs; POST /jobs; GET /jobs/:id; PATCH /jobs/:id;
                  POST /jobs/:id/visits; PATCH /visits/:id; POST
                  /visits/:id/assignments

  Scheduling      GET /schedule?from=&to=&branch_id=; GET /availability;
                  POST /schedule/conflict-check; POST /visits/:id/reschedule

  Technician      GET /field/today; GET /field/visits/:id; POST
                  /field/visits/:id/status; POST
                  /field/visits/:id/checklist-responses; POST
                  /field/visits/:id/time-entries

  Invoices /      GET /invoices; POST /invoices; POST /invoices/:id/issue;
  payments        POST /invoices/:id/void; POST /payments/manual; POST
                  /payments/:id/allocate; POST /payments/provider-intent

  Files /         POST /attachments/presign; POST /notifications/test; GET
  notifications   /notifications; POST /webhooks/provider/:name

  Reports         GET /reports/operations; GET /reports/quote-conversion;
                  GET /reports/receivables; POST /reports/exports

  Public customer GET /public/quotes/:token; POST
  pages           /public/quotes/:token/approve; POST
                  /public/quotes/:token/request-changes; GET
                  /public/invoices/:token; POST /public/requests/:form_token
  --------------------------------------------------------------------------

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

-   Outbound webhook events include event_id, event_type, occurred_at,
    organization_id, schema_version and minimal resource
    reference/payload.

-   Sign webhook requests using rotating secrets; include timestamp and
    signature; consumers can verify and reject replayed requests.

-   Retry with exponential backoff and jitter; retain delivery attempts
    and response status; provide manual replay for authorized admins.

-   Inbound provider webhooks must verify provider signatures and
    deduplicate on provider event ID.

-   Use provider adapters for payment, email, SMS, maps/geocoding and
    accounting integrations.

-   Integration credentials are encrypted at rest, scoped to
    organization and never returned to the frontend after save.

# **10. Recommended technical architecture**

## **10.1 Recommended stack**

  --------------------------------------------------------------------------
  **Layer**    **Recommendation**     **Reason / implementation note**
  ------------ ---------------------- --------------------------------------
  Web          Next.js App Router,    Responsive web app, server-rendered
               React, TypeScript      pages where useful, interactive client
                                      components for calendar/forms. \[R4\]

  UI system    Tailwind CSS +         Build a distinctive product design
               accessible headless    system; do not ship an uncustomized
               primitives + owned     admin template.
               design tokens          

  Data         TanStack Query or      Consistent caching, mutation states,
  fetching     equivalent             retries and invalidation for
                                      API-driven views.

  Forms        React Hook Form + Zod  Reusable validation; share schemas
               or equivalent          where practical without coupling
                                      frontend to database schema.

  Backend      NestJS modular         Structured modules, dependency
               monolith               injection, TypeScript and clear domain
                                      boundaries. \[R5\]

  Database     PostgreSQL, managed    Transactional relational source of
               and provider-supported truth; evaluate current stable major
                                      version and extension support at
                                      deployment.

  ORM / SQL    Drizzle ORM with       Type-safe access with SQL visibility;
               reviewed SQL           critical queries can use explicit SQL.
               migrations             

  Geospatial   PostGIS when           Location indexing and geographic
               map/nearby queries     calculations; defer extension if MVP
               become active          does not yet need map features.

  Queues       BullMQ on              Background email, reminders, exports
               Redis/Valkey, or       and webhook delivery; workers must be
               managed equivalent     idempotent. \[R6\]

  Files        S3-compatible object   Private attachments and generated
               storage                documents using short-lived signed
                                      access.

  Realtime     WebSocket/SSE          Live schedule/assignment updates where
               selectively            polling is insufficient; keep reliable
                                      API refresh fallback.

  Testing      Vitest/Jest, API       Unit, integration, browser workflow
               integration tests,     and regression coverage.
               Playwright             

  Operations   Docker, CI/CD, Sentry, Reproducible deployments, error
               OpenTelemetry          tracing, metrics and logs.
  --------------------------------------------------------------------------

## **10.2 Deployment topology**

  ---------------------------------------------------------------------------
  **Component**   **Responsibility**        **Deployment notes**
  --------------- ------------------------- ---------------------------------
  apps/web        Next.js frontend and      Deploy independently from API;
                  server-side presentation  keep secrets server-side.

  apps/api        NestJS HTTP API and       Stateless container/service;
                  domain services           horizontally scalable.

  apps/worker     Queue consumers,          Separate worker process;
                  scheduled tasks, document concurrency and retry policy per
                  generation                job class.

  PostgreSQL      Primary transactional     Managed DB, automated backups,
                  data                      PITR where available, private
                                            networking.

  Redis/Valkey    Queue coordination/cache  Do not treat as source of truth
                                            for payments or job state.

  Object storage  Photos, PDFs, signatures  Private buckets, encryption,
                  and exports               lifecycle/retention policies.

  CDN / edge      Static assets and safe    No private record files without
                  public assets             signed/authorized access.
  ---------------------------------------------------------------------------

## **10.3 Repository layout**

> field-service-platform/\
> apps/\
> web/ \# Next.js application\
> api/ \# NestJS API\
> worker/ \# background jobs and scheduled tasks\
> packages/\
> contracts/ \# API schemas and generated types\
> database/ \# Drizzle schema and migrations\
> design-system/ \# shared UI primitives and tokens\
> config/ \# lint, TS and build configuration\
> utils/ \# shared pure utilities\
> infrastructure/ \# Docker, deployment, monitoring\
> docs/ \# PRD, ADRs, API and runbooks\
> tests/ \# cross-app e2e and fixtures

## **10.4 Architecture constraints**

-   Start with a modular monolith, not microservices. Domain boundaries
    must be explicit so extraction remains possible later.

-   Web UI must call the API for business writes. Do not let the browser
    write directly to PostgreSQL.

-   Keep domain calculations in the backend. Client previews may
    calculate optimistically, but backend totals are authoritative.

-   Use an outbox pattern for events that must be published reliably
    after a database transaction.

-   Use database migrations with review and rollback strategy; never
    rely on automatic schema sync in production.

-   Pin and update dependency versions through a controlled maintenance
    process; select current supported versions at implementation
    kickoff.

# **11. Security, privacy and tenant isolation**

## **11.1 Minimum security baseline**

-   Use a reputable identity provider or a reviewed authentication
    implementation; enforce MFA for owners/admins before public launch
    where practical.

-   Use secure, HttpOnly, SameSite cookies for browser sessions where
    applicable; rotate sessions after privilege changes.

-   Validate and authorize on the server for every read/write. Never
    trust organization_id or role claims supplied by the client without
    verification.

-   Use TLS for all network traffic and encrypt storage and backups at
    rest through managed infrastructure.

-   Keep secrets in a secrets manager; rotate credentials and separate
    production/staging environments.

-   Rate-limit login, invitation, public forms, tokenized links, file
    upload and payment-related endpoints.

-   Validate upload size, MIME type and content; quarantine/scan uploads
    where feasible; serve files through authorized short-lived URLs.

-   Protect against common web risks including injection, XSS, CSRF,
    SSRF, IDOR, broken access control and unsafe deserialization.

-   Log security events and privileged operations without logging
    passwords, tokens, payment card data or sensitive personal data.

-   Run dependency scanning, static analysis, secrets scanning and
    periodic penetration/security review.

## **11.2 Multi-tenant isolation design**

Every tenant-owned record contains organization_id. The API establishes
tenant context from the authenticated membership and requested
organization, checks membership and permitted branch scope, then applies
that scope to every query. Row-Level Security (RLS) may provide an
additional database enforcement layer, but it must be tested with the
actual pooled connection model and application database role. RLS is not
a substitute for correct application authorization. \[R7\]

-   Never accept a tenant ID from request body as the authority for data
    access.

-   Use composite foreign keys or equivalent checks to ensure child and
    parent records belong to the same organization.

-   Ensure background jobs carry organization context and re-check it
    before processing.

-   Use separate database roles for migrations/admin tasks and runtime
    application access.

-   Test tenant escape attempts for list, detail, search, export,
    attachment, webhook and public token endpoints.

-   Ensure cache keys, object-storage paths, search indexes and
    analytics queries include tenant scope.

## **11.3 Privacy and compliance readiness**

The product must be designed to support applicable privacy requirements
in the launch and expansion jurisdictions. Obtain legal review for
GDPR/UK GDPR, local privacy laws, consumer messaging, electronic
signatures, retention and tax-document requirements as applicable. Do
not claim certification or compliance until controls, contracts,
processes and independent assessments justify that claim.

-   Collect only data required for the service workflow.

-   Provide organization-level export and deletion workflows, subject to
    lawful retention requirements.

-   Define retention periods for audit logs, messages, photos,
    signatures and deleted accounts.

-   Capture customer communication consent and opt-out events with
    evidence.

-   Use location tracking only with transparent purpose, role controls
    and employee/customer notices where required.

-   Provide subprocessor inventory, privacy notice, data-processing
    terms and incident response process before commercial launch.

# **12. Non-functional requirements**

  ----------------------------------------------------------------------------
  **Area**        **Initial target**      **Acceptance / notes**
  --------------- ----------------------- ------------------------------------
  Availability    Target 99.5% during     Measure monthly, exclude planned
                  early paid beta; set    maintenance only under published
                  99.9% only when         policy; define incident response.
                  operational coverage    
                  supports it.            

  API latency     Target p95 under 500 ms Test with representative tenant
                  for common read         datasets; publish slow-query
                  endpoints and under 800 thresholds.
                  ms for common writes,   
                  excluding external      
                  provider calls.         

  Page            Core workspace routes   Set concrete LCP/INP/CLS budgets
  performance     should achieve          during design-system and pilot
                  acceptable Core Web     testing.
                  Vitals on               
                  representative          
                  mid-range devices and   
                  networks.               

  Scale baseline  Support first 100--500  Load test realistic tenants,
                  organizations and       concurrent calendar views and queue
                  several thousand total  bursts; refine from actual usage.
                  users without           
                  architectural rewrite.  

  Accessibility   Target WCAG 2.2 AA for  Keyboard navigation, focus
                  core user journeys.     management, labels, status text and
                                          contrast must be tested.

  Responsive      Desktop, tablet and     Technician flows must be
  behavior        mobile browser support  mobile-first; admin tables may use
                  for defined core flows. adaptive layouts.

  Recovery        Automated backups and   Choose RPO/RTO with provider and
                  tested restore process. business owner; perform restore
                                          drills before GA.

  Observability   Structured logs,        Every request has correlation ID;
                  traces, metrics and     sensitive data is redacted.
                  alerting.               

  Localization    Time zones, currency,   No hardcoded date, number or
                  locale and              currency display rules.
                  translation-ready UI.   

  Data export     CSV export for          Export is auditable and respects
                  customers, jobs, quotes tenant/branch scope.
                  and invoices subject to 
                  permissions.            

  Reliability     Idempotent              Duplicate events, retry and timeout
                  state-changing          scenarios covered by tests.
                  operations and          
                  background tasks.       
  ----------------------------------------------------------------------------

# **13. UX, interaction and design-system specification**

## **13.1 Visual direction**

Design a premium, calm, modern B2B SaaS interface. Use a neutral surface
system, strong typography, restrained brand accent, consistent spacing,
subtle borders, restrained shadows and semantic status colors. Reference
the usability quality of mature modern SaaS products, but create
original navigation, component styling and brand identity.

## **13.2 Design tokens**

  -------------------------------------------------------------------------
  **Token**    **Recommendation**
  ------------ ------------------------------------------------------------
  Color        Define semantic tokens: background, surface, surface-muted,
               text-primary, text-secondary, border, brand, success,
               warning, danger and info. Never encode status by color
               alone.

  Typography   Use a highly readable sans-serif family; define
               title/body/label/caption scales and font weights.

  Spacing      Use a consistent 4px or 8px-based scale; define component
               density variants.

  Shape        Use restrained radius scale for controls, cards and dialogs;
               avoid excessive pill shapes.

  Elevation    Prefer borders and surface contrast over heavy shadows.

  Motion       Use short, purposeful transitions; respect reduced-motion
               preferences.

  Icons        Use one consistent icon family with predictable stroke
               weight; label ambiguous actions.

  Density      Support comfortable default density; optional compact mode
               for dispatchers and finance users.
  -------------------------------------------------------------------------

## **13.3 Page-level UX specifications**

  ---------------------------------------------------------------------------
  **Screen**     **Primary        **Required content and interaction**
                 purpose**        
  -------------- ---------------- -------------------------------------------
  Overview       Show what needs  Today jobs, unassigned jobs, requests
                 attention now.   awaiting action, quotes awaiting response,
                                  invoices overdue, team availability,
                                  revenue summary; each metric drills into
                                  filtered records.

  Request        Triage and       Filter by status/source/assignee/date;
  list/detail    convert incoming detail timeline; customer/location; quick
                 work.            actions to create quote/job; clear
                                  follow-up state.

  Customer       Know the         Search/filter; profile header;
  list/profile   customer and     contacts/locations; tabs for requests,
                 history.         quotes, jobs, invoices and activity; quick
                                  create contextual action.

  Quote editor   Build a clear,   Customer/location, service items, editable
                 accurate         line items, tax/discount, expiry, terms,
                 customer         preview, send; autosave draft and show
                 proposal.        calculation breakdown.

  Schedule /     Assign the right Calendar day/week, team/technician filters,
  dispatch       resource to the  unassigned queue, availability, conflict
                 right work.      indicators, drag-and-drop with
                                  confirmation, details side panel.

  Job detail     Coordinate the   Status, customer/location, quote, visit
                 entire job.      timeline, assignments, checklist,
                                  attachments, notes, time and invoice
                                  actions.

  Technician     Help field staff Large touch targets, ordered visit cards,
  today          execute work.    start navigation, call customer, update
                                  status, open job, offline/sync indicator.

  Invoice detail Issue and track  Customer snapshot, line items, tax, due
                 money owed.      date, issue/send, payments, balance,
                                  credit/void controls based on permission.

  Team profile   Manage resource  Role, skills, working hours, leave,
                 capacity.        assigned jobs, time entries and status.

  Settings       Configure the    Grouped settings, clear save state, inline
                 workspace        help, validation, permission gating and
                 without          audit for critical changes.
                 cluttering daily 
                 workflows.       
  ---------------------------------------------------------------------------

## **13.4 Interaction patterns**

-   Use a side panel for quick view/edit when the user should preserve
    list or calendar context.

-   Use dedicated pages for complex workflows such as quote building,
    job closeout and invoice issuance.

-   Use inline validation near fields and a concise summary at the top
    for long forms.

-   Use autosave only when the save state is explicit; do not silently
    lose form changes.

-   Provide undo for reversible operations such as archive or accidental
    assignment removal.

-   Use confirmation dialogs for destructive, irreversible or financial
    actions; explain consequences.

-   Provide command palette/keyboard shortcuts for frequent office
    actions as a later enhancement.

-   Every blank state should explain why it is empty and provide one
    primary next action.

## **13.5 Design QA criteria**

-   All main flows can be completed with keyboard only.

-   Focus state is visible and never trapped outside modal/dialog
    behavior.

-   Tables have responsive fallback and never force important actions
    off-screen without an alternative.

-   Forms preserve entered data on recoverable validation or network
    errors.

-   Status is expressed through text and icon/shape, not color alone.

-   Loading, empty, error, permission-denied and success states are
    designed for every major page.

-   User testing covers owner, dispatcher and technician personas before
    beta.

# **14. Technician PWA and offline behavior**

## **14.1 Mobile-first navigation**

The technician PWA should open to Today, not the desktop dashboard. Use
a bottom navigation or compact top-level navigation with Today, Jobs,
Notifications and Profile. Keep high-frequency actions near the bottom
of the screen and design touch targets for field use.

## **14.2 Offline scope for MVP**

  ----------------------------------------------------------------------------
  **Capability**    **MVP behavior**
  ----------------- ----------------------------------------------------------
  Assigned work     Cache a limited window of assigned visits and essential
                    job/customer data after authorized access.

  Checklist         Allow draft checklist completion offline; display
                    pending-sync state.

  Notes             Allow local draft notes with clear last-saved/sync status.

  Photos            Queue upload metadata and files where browser/device
                    constraints allow; display pending upload and retry.

  Time entries      Capture local start/stop events with device timestamp and
                    server reconciliation metadata.

  Conflict handling Never silently overwrite; show both server and local
                    versions and ask for resolution where needed.

  Logout/security   Clear sensitive local data on logout, account revocation
                    or configured expiry; do not cache unnecessary PII.
  ----------------------------------------------------------------------------

## **14.3 Offline technical rules**

-   Use a service worker for application shell and static assets; do not
    assume all API responses are safe to cache.

-   Use a local durable queue for allowed draft mutations with unique
    operation IDs.

-   Each queued operation is idempotent and has a server reconciliation
    outcome.

-   Surface last sync time, queued operation count and failed items.

-   On conflict, preserve local draft and show the current server
    version; require explicit resolution for material conflicts.

-   Test on real devices and browsers selected for the pilot.
    PWA/offline capabilities vary by platform and browser.

## **14.4 Native mobile transition**

Keep business logic in the API and shared contracts. When native apps
are justified by customer demand, reuse API contracts and product
workflows. Do not assume a PWA can fully replace native background
location, advanced camera, push, Bluetooth or device integrations.
Prioritize native development based on evidence from technician usage
and offline reliability.

# **15. Notifications, events and automation**

## **15.1 Domain event catalog**

  ---------------------------------------------------------------------------------
  **Event**                  **Trigger**            **Potential consumers**
  -------------------------- ---------------------- -------------------------------
  request.created            New request committed  Acknowledgement email,
                                                    dispatcher queue, analytics

  quote.sent                 Quote issued and       Customer notification, activity
                             message queued         timeline

  quote.approved             Customer approves a    Job conversion suggestion,
                             revision               dispatcher notification

  visit.scheduled            Visit                  Technician notification,
                             scheduled/changed      customer confirmation

  visit.assignment_changed   Technician             Technician notification, audit
                             assigned/reassigned    history

  visit.started /            Field state transition Timeline, dashboard, invoice
  visit.completed                                   readiness

  job.completed              Job closeout accepted  Invoice suggestion, follow-up
                                                    task

  invoice.issued             Invoice issued         Customer notification,
                                                    receivables dashboard

  payment.succeeded /        Verified provider      Invoice balance, receipt,
  payment.failed             event or manual record reporting

  user.invited               Invitation created     Invitation email
  ---------------------------------------------------------------------------------

## **15.2 Notification requirements**

-   Use templates with variables validated against a schema; prevent raw
    untrusted HTML injection.

-   Keep transactional and marketing communications separate.

-   Apply customer consent and opt-out rules before sending
    non-essential messages.

-   Queue messages after the primary transaction commits; notification
    failure must not roll back a saved job or quote.

-   Track queued, sent, delivered, bounced, failed and suppressed states
    where provider supports them.

-   Provide organization-level sender identity configuration and
    test-send capability.

## **15.3 Automation MVP vs later**

MVP automation is fixed, understandable rules: invite email, quote sent,
appointment confirmation/reminder, invoice issued and payment receipt. A
later visual workflow builder can expose trigger-condition-action rules,
but must include versioning, test/preview mode, execution history,
retries, rate limits and permission-aware actions.

# **16. Reporting, analytics and product metrics**

## **16.1 Operational metrics**

  -----------------------------------------------------------------------
  **Metric**    **Definition**                   **Notes**
  ------------- -------------------------------- ------------------------
  Scheduled     Count of visits in selected date Exclude cancelled
  visits        window with scheduled            visits; report by
                state/time.                      branch/team.

  Unassigned    Open visits or jobs requiring    Define whether partially
  work          assignment with no active        assigned crews count.
                assignment.                      

  Completion    Completed visits / eligible      Document treatment of
  rate          scheduled visits in the selected cancellations and
                period.                          reschedules.

  Quote         Approved quotes / quotes sent in Use cohort logic; avoid
  approval rate a defined cohort/window.         mixing unsent drafts.

  Time to       Time from qualified              Use percentiles, not
  schedule      request/ready job to first       only average.
                confirmed visit.                 

  Time to       Time from job/visit completion   Segment by billing
  invoice       to invoice issue.                policy.

  Outstanding   Issued invoice collectible total Currency-aware; do not
  balance       less valid payment allocations   sum currencies without
                and credits.                     conversion policy.

  Technician    Billable/working time according  Do not label as
  utilization   to explicit definition.          productivity without
                                                 context; account for
                                                 travel and non-billable
                                                 time.
  -----------------------------------------------------------------------

## **16.2 Product activation and retention**

-   Activation milestone: an organization completes customer → quote →
    approved quote → job → scheduled visit → technician completion →
    invoice.

-   Time to first scheduled job: account creation to first committed
    visit.

-   Weekly active organizations: organizations with a meaningful
    operational action, not just login.

-   Workflow completion rate: percentage of started lifecycle journeys
    that reach the next intended stage.

-   Feature adoption: quote sending, schedule assignment, technician job
    updates, invoice issuance and payment tracking.

-   Customer health: support volume, failed syncs, user inactivity and
    unresolved operational errors.

## **16.3 Reporting governance**

Every metric must have an owner, formula, source tables, time-zone rule,
filter behavior and test fixture. Dashboard values must be derived from
persisted data and reconciled to detail pages. Do not launch dashboards
with hardcoded or approximate numbers presented as actual business
facts.

# **17. Quality assurance and release gates**

## **17.1 Testing pyramid**

  ---------------------------------------------------------------------------
  **Test        **What to test**        **Required examples**
  layer**                               
  ------------- ----------------------- -------------------------------------
  Unit          Domain calculations and Quote totals, tax rounding, invoice
                state transition rules. balance, status transitions,
                                        permission decisions.

  Integration   Database and API        Tenant scoping, quote conversion
                behavior.               transaction, payment allocations,
                                        file authorization.

  Contract      API schemas and         OpenAPI validation, webhook
                provider callbacks.     signatures, idempotency, error
                                        shapes.

  End-to-end    Full user workflows in  Owner setup, dispatcher quote/job
                browser.                workflow, technician completion,
                                        invoice/payment.

  Security      Authorization and       Cross-tenant IDOR, branch scope,
                tenant isolation.       public token leakage, role
                                        escalation.

  Usability     Observed task           New user creates customer, quote and
                completion.             schedule; technician completes visit
                                        on phone.

  Resilience    Failure/retry and       Email provider outage, duplicate
                offline behavior.       webhook, network drop, queue retry,
                                        browser refresh mid-form.
  ---------------------------------------------------------------------------

## **17.2 Critical end-to-end test scenarios**

-   Organization A cannot read or update any record belonging to
    Organization B, even when a valid record UUID is supplied.

-   Dispatcher creates a request, sends a quote, customer approves
    revision 2, and job is created exactly once from that revision.

-   A job with two visits and three technicians retains separate
    assignment and execution histories.

-   Technician marks checklist complete offline; reconnect syncs once
    and does not duplicate checklist results or time entries.

-   Invoice payment webhook is delivered twice; invoice balance is
    updated once.

-   Failed email delivery does not undo quote issuance and is visible
    for retry/support.

-   Issued quote/invoice retains original customer/address/price/tax
    snapshot after source customer or catalog changes.

-   Cancelled or rescheduled visit updates calendar, notifications and
    audit history consistently.

## **17.3 Release gates**

  -----------------------------------------------------------------------
  **Gate**    **Must be true before passing**
  ----------- -----------------------------------------------------------
  Design gate Core prototype tested with target users; critical flows and
              responsive behavior approved.

  Alpha gate  Core modules integrated; unit and integration suite
              passing; seeded test data and internal workflows
              functional.

  Beta gate   E2E core journeys passing; no unresolved critical/high
              security defects; tenant isolation tested; support and
              monitoring ready.

  GA gate     Backup restore tested; billing/payment provider approval
              completed; legal documents reviewed; onboarding/import and
              incident runbooks ready; pilot feedback addressed.
  -----------------------------------------------------------------------

# **18. Roadmap and engineering backlog**

## **18.1 Delivery plan**

  -----------------------------------------------------------------------------
  **Phase**      **Indicative   **Deliverables / exit gate**
                 weeks**        
  -------------- -------------- -----------------------------------------------
  Discovery      1--2           15--20 interviews, workflow observations, pilot
                                ICP and initial templates.

  Design and     3--5           Sitemap, wireframes, high-fidelity prototype,
  architecture                  design system, ERD, API contract, ADRs.

  Foundation and 6--9           Auth, organizations, tenant isolation, roles,
  CRM                           CRM, locations, requests, service catalog.

  Quote workflow 10--13         Quote editor, revision, PDF, secure link,
                                approval, quote-to-job conversion.

  Operations and 14--18         Jobs, visits, assignments, schedule, conflict
  field                         checks, technician PWA, checklists,
                                attachments.

  Finance and    19--21         Invoices, payment records/provider, receipts,
  reports                       dashboard and basic reports.

  QA and pilot   22--24         Security, e2e, load/resilience, onboarding,
                                pilot deployment.

  Stabilize and  25--28         Feedback fixes, imports, support, pricing and
  launch                        controlled commercial rollout.
  -----------------------------------------------------------------------------

Planning estimate assumes a dedicated cross-functional team of roughly
4--6 engineers, product/UX design and QA support. A solo build, major
custom integrations, payment onboarding or significant scope changes
will extend the schedule.

## **18.2 Recommended engineering epics**

  ------------------------------------------------------------------------------
  **Epic**             **Dependencies**   **Definition of done**
  -------------------- ------------------ --------------------------------------
  EPIC-01 Identity and None               Signup/login, memberships,
  organization                            invitations, organization settings,
                                          auth tests.

  EPIC-02 Tenant       EPIC-01            Organization/branch scope enforced for
  authorization                           API, files, jobs and exports;
                                          cross-tenant tests pass.

  EPIC-03 Design       None               Reusable components, responsive
  system and shell                        navigation, accessibility and page
                                          states.

  EPIC-04 CRM and      EPIC-01/02/03      Customer CRUD, locations, timeline,
  locations                               search and import-ready schema.

  EPIC-05 Requests and EPIC-04            Lead intake, status, service catalog
  catalog                                 and request conversion.

  EPIC-06 Quotes       EPIC-04/05         Quote editor, math, immutable
                                          revisions, PDFs, secure link and
                                          approvals.

  EPIC-07 Jobs and     EPIC-04/05/06      Job creation, multiple visits,
  visits                                  assignments, activity and attachments.

  EPIC-08 Scheduling   EPIC-07            Calendar, availability, conflict
                                          detection, reschedule and audit.

  EPIC-09 Technician   EPIC-07/08         Assigned work, checklist, notes, time,
  PWA                                     photos, signatures and sync states.

  EPIC-10              EPIC-07/09         Invoice snapshots, manual payments,
  Invoicing/payments                      provider integration, idempotent
                                          webhooks.

  EPIC-11              EPIC-06/08/10      Template engine, provider adapter,
  Notifications                           retry, delivery log and preferences.

  EPIC-12 Reports      EPIC-04 through    Metric definitions, filters,
                       EPIC-10            drill-down and export.

  EPIC-13 Production   All                Monitoring, backup restore, security
  readiness                               review, load tests, runbooks and
                                          release gates.
  ------------------------------------------------------------------------------

## **18.3 First sprint backlog**

  --------------------------------------------------------------------------
  **Ticket**   **Description**            **Acceptance outcome**
  ------------ -------------------------- ----------------------------------
  PLAT-001     Create monorepo and        Web/API/worker build and lint/test
               baseline CI                pipelines run on pull request.

  PLAT-002     Write ADR: modular         Decision explains alternatives,
               monolith and API boundary  constraints and migration
                                          triggers.

  PLAT-003     Bootstrap Next.js app and  App shell, typography, colors,
               design tokens              spacing and responsive layout
                                          compile.

  PLAT-004     Bootstrap NestJS modules   Health endpoint, versioned API
               and OpenAPI                prefix, validation and API docs
                                          available.

  PLAT-005     Set up PostgreSQL and      Local/test DB and first reviewed
               migration workflow         migration run reproducibly.

  PLAT-006     Implement                  Tenant root and memberships have
               organization/membership    constraints and integration tests.
               schema                     

  PLAT-007     Implement auth/session     Protected route and API identity
               integration                work; unauthorized access is
                                          rejected.

  PLAT-008     Add audit-event            Privileged test action creates
               infrastructure             append-only audit event.

  PLAT-009     Add test fixtures and seed Repeatable organizations, users,
               data                       customers and sample jobs for
                                          testing.

  PLAT-010     Document local setup and   A new engineer can run web, API,
               deployment path            DB and worker from written
                                          instructions.
  --------------------------------------------------------------------------

# **19. Risks, open decisions and launch checklist**

## **19.1 Risk register**

  ------------------------------------------------------------------------------
  **Risk**             **Severity**   **Mitigation / trigger**
  -------------------- -------------- ------------------------------------------
  Trying to serve      High           Limit first design partners to 2--3
  every industry at                   industries; generalize only repeated
  launch                              patterns.

  Scheduling model too High           Model job/visit/assignment separately;
  simple                              test multi-visit, multi-technician and
                                      rescheduling early.

  Tenant data leakage  Critical       Tenant-aware repositories, database
                                      constraints/RLS where appropriate,
                                      cross-tenant security suite.

  Financial math or    Critical       Exact arithmetic, immutable issued
  document history                    snapshots, idempotency and reconciliation
  wrong                               tests.

  PWA offline behavior High           Explicit sync queue, operation IDs,
  causes data loss                    conflict UI and real-device testing; scope
                                      offline conservatively.

  Payment provider     High           Select launch country/provider early;
  unavailable in                      retain manual payment records as fallback.
  target jurisdiction                 

  Feature sprawl       High           P0/P1/P2 scope and product-owner approval
  delays launch                       for changes.

  Low technician       High           Co-design with field users; minimize taps
  adoption                            and text entry; validate on real devices.

  Global               High           One launch jurisdiction; configurable tax
  tax/compliance                      adapter; legal review before country
  requirements expand                 expansion.
  scope                               

  AI creates unsafe or Medium/High    Defer autonomous actions; permission-aware
  incorrect actions                   retrieval, confirmations and traceable
                                      outputs.
  ------------------------------------------------------------------------------

## **19.2 Founder decisions required before implementation lock**

  ------------------------------------------------------------------------
  **Decision**    **Default recommendation**            **Must be
                                                        finalized by**
  --------------- ------------------------------------- ------------------
  Launch          Choose one country based on interview Before payment
  jurisdiction    demand, entity/payment eligibility    design and legal
                  and support capacity.                 launch scope.

  Initial pilot   Select 2--3 from HVAC, plumbing,      Before industry
  industries      cleaning, electrical or landscaping.  templates and
                                                        prototype
                                                        validation.

  Brand/product   Use working name in code/design;      Before public
  name            separate legal company and product    marketing; not a
                  naming.                               blocker for
                                                        architecture.

  Payment         Choose provider available to the      Before payment
  provider        launch entity and pilot businesses.   gateway
                                                        implementation.

  SaaS            Select provider for the platform's    Before paid beta.
  subscription    own subscription collection.          
  billing                                               

  Tax/invoice     Obtain local accounting/legal         Before first paid
  requirements    guidance for numbering, tax display   invoice workflow.
                  and retention.                        

  Mobile roadmap  Keep PWA first; revisit native when   After pilot
                  technician usage proves need.         feedback.

  Initial pricing Test willingness-to-pay with design   Before commercial
                  partners; do not finalize by          launch.
                  competitor copying.                   
  ------------------------------------------------------------------------

## **19.3 Commercial launch checklist**

-   Product onboarding and guided sample workspace are ready.

-   Customer import supports a clean CSV template with field mapping and
    duplicate preview.

-   Pricing, trial terms, cancellation and refund policy are published
    and reviewed.

-   Terms of service, privacy notice, data processing terms and
    acceptable use policy are reviewed for launch jurisdiction.

-   Payment-provider merchant approval and webhook tests are complete.

-   Support channels, escalation policy, service status communication
    and incident owner are assigned.

-   Production backup and restore drill is complete.

-   Critical workflows have browser, API and tenant-isolation regression
    coverage.

-   Error monitoring, queue alerts, database alerts and audit visibility
    are active.

-   Customer onboarding materials and technician quick-start guide are
    published.

-   Pilot feedback has no unresolved blocker affecting data safety,
    scheduling or financial correctness.

# **Appendix A. AI coding-agent execution brief**

+-----------------------------------------------------------------------+
| **INSTRUCTION TO THE DEVELOPMENT AGENT**                              |
|                                                                       |
| Treat this PRD as the current source of truth. Do not generate the    |
| entire product in one code dump. Work epic-by-epic, keep decisions    |
| documented, and do not mark a requirement complete until              |
| implementation, tests, responsive behavior and acceptance criteria    |
| pass.                                                                 |
+=======================================================================+
+-----------------------------------------------------------------------+

## **A.1 Agent operating rules**

-   Inspect the repository before changing it. Preserve existing working
    code and conventions unless an approved architecture decision
    requires change.

-   Before each epic, identify impacted requirements, data model, API
    endpoints, UI routes, permissions and tests.

-   Write an implementation plan with small reviewable tasks. Do not
    silently skip requirements.

-   Build one complete vertical slice at a time: database → API/domain
    logic → UI → tests → documentation.

-   Use strict TypeScript, input validation, domain service boundaries
    and reviewed migrations.

-   Do not hardcode dashboard figures or use mock data in production
    paths.

-   Every action button must be functional or clearly disabled with an
    explanation.

-   Every record access must be tenant-scoped and permission-checked
    server-side.

-   For financial and scheduling operations, use transactions,
    idempotency and audit events.

-   After each epic, run unit, integration and relevant end-to-end
    tests; report remaining gaps honestly.

-   Never introduce microservices, complex state engines or dependencies
    without a documented need.

-   Use realistic demo fixtures only in development/demo environments
    and label them clearly.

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
> isolation requirements and acceptance criteria as the baseline source
> of truth.\
> \
> FIRST: inspect the existing repository, package manifests, framework
> versions, environment configuration, database state, tests and current
> implementation. Do not overwrite or recreate working code.\
> \
> THEN produce a repository assessment and an implementation plan that
> maps: (1) PRD requirements to epics and tickets; (2) screens/routes to
> personas and permissions; (3) API endpoints to domain modules; (4)
> entities and relationships to migrations; (5) workflows to explicit
> state transitions; and (6) acceptance criteria to automated tests.
> Identify contradictions, missing decisions and risks.\
> \
> Use the recommended baseline unless the repository or a verified
> compatibility issue requires a change: Next.js App Router + TypeScript
> for web, NestJS for the versioned API, PostgreSQL + Drizzle for
> persistence, a separate worker process for idempotent background
> tasks, private object storage for files, and an API-first modular
> monolith. Document any deviation in an ADR. Do not introduce
> microservices without evidence.\
> \
> Do not start broad feature coding yet. First deliver: repository
> findings, proposed architecture, tenant-security plan, proposed
> schema/migration sequence, API contract strategy, first 3 development
> sprints, test strategy and a list of founder decisions that genuinely
> block implementation. Make reasonable reversible assumptions for
> non-blocking gaps and label them.\
> \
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

**\[R1\]** [[Jobber - Explore all software
features]{.underline}](https://www.getjobber.com/features/)

> Competitive baseline: quotes, invoicing, scheduling, work orders,
> client portal, communications, reporting and other features.

**\[R2\]** [[Housecall Pro -
Features]{.underline}](https://www.housecallpro.com/features/)

> Competitive baseline: scheduling, dispatching, estimates, invoicing,
> payments and pipeline.

**\[R3\]** [[ServiceTitan -
Features]{.underline}](https://www.servicetitan.com/features)

> Competitive baseline: service agreements, scheduling/dispatch, work
> orders, equipment, multi-party billing and technician workflows.

**\[R4\]** [[Next.js Documentation - App
Router]{.underline}](https://nextjs.org/docs/app)

> Framework reference for App Router, server/client components and web
> application structure.

**\[R5\]** [[NestJS
Documentation]{.underline}](https://docs.nestjs.com/)

> Framework reference for scalable TypeScript server-side application
> architecture.

**\[R6\]** [[BullMQ Documentation - Idempotent
jobs]{.underline}](https://docs.bullmq.io/patterns/idempotent-jobs)

> Background job retry and idempotency guidance.

**\[R7\]** [[PostgreSQL Documentation - Row Security
Policies]{.underline}](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)

> Database row-level security behavior and policy considerations.

**\[R8\]** [[OpenAPI
Specification]{.underline}](https://spec.openapis.org/oas/latest.html)

> API description and contract standard.

**\[R9\]** [[PostgreSQL Press
FAQ]{.underline}](https://www.postgresql.org/about/press/faq/)

> Current PostgreSQL major-version release context; use
> provider-supported versions at implementation time.

**\[R10\]** [[Stripe Global
Availability]{.underline}](https://stripe.com/global)

> Payment-provider country availability; confirm eligibility for the
> actual business entity and merchant countries.
