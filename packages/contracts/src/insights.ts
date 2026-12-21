import { z } from 'zod';
import {
  INVOICE_DISPLAY_STATUSES,
  JOB_PRIORITIES,
  JOB_STATUSES,
  QUOTE_STATUSES,
  REQUEST_STATUSES,
  VISIT_STATUSES,
} from '@fsm/domain';
import { defineRoute } from './route.js';
import { REQUEST_SOURCES } from './requests.js';

/**
 * REP-001 / REP-002 (PRD 16.1, 16.3). Every figure is computed from stored records with the same
 * filter as the report it drills down to, so a dashboard number, the report rows and the CSV
 * export always agree. Dates are calendar days in the organization's timezone; a range covers
 * `from` 00:00 to the end of `to`, local time.
 */
export const MAX_RANGE_DAYS = 366;

const DAY_MS = 86_400_000;

const rangeChecked = <T extends z.ZodObject>(schema: T) =>
  schema.superRefine((value, ctx) => {
    const { from, to } = value as { from?: string; to?: string };
    if (Boolean(from) !== Boolean(to)) {
      ctx.addIssue({
        code: 'custom',
        path: [from ? 'to' : 'from'],
        message: 'Choose both a start and an end date, or neither',
      });
      return;
    }
    if (from && to) {
      const days = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;
      if (days < 1) {
        ctx.addIssue({ code: 'custom', path: ['to'], message: 'The end date is before the start' });
      } else if (days > MAX_RANGE_DAYS) {
        ctx.addIssue({
          code: 'custom',
          path: ['to'],
          message: `Choose at most ${MAX_RANGE_DAYS} days`,
        });
      }
    }
  });

const RangeFields = {
  from: z.iso.date().optional().describe('First day, inclusive, in the organization timezone'),
  to: z.iso.date().optional().describe('Last day, inclusive, in the organization timezone'),
};

export const DateRangeSchema = z
  .object({ from: z.iso.date(), to: z.iso.date() })
  .meta({ id: 'DateRange' });

/** An amount in one currency. Currencies are never added together (PRD 16.1). */
export const MoneyTotalSchema = z
  .object({ currency: z.string().length(3), amount: z.string() })
  .meta({ id: 'MoneyTotal' });

const BucketSchema = z
  .object({ count: z.int(), totals: z.array(MoneyTotalSchema) })
  .meta({ id: 'DashboardBucket' });

// ---- Dashboard (REP-001) ------------------------------------------------------------------------

export const DashboardQuerySchema = rangeChecked(
  z.object({
    ...RangeFields,
  }),
).describe('Without dates, the current calendar month in the organization timezone');

export const DashboardSchema = z
  .object({
    range: DateRangeSchema,
    timezone: z.string(),
    /** When the figures were read; "now" figures are as of this moment. */
    asOf: z.iso.datetime({ offset: true }),
    /** Needs job.read; null otherwise. */
    work: z
      .object({
        /** Visits starting in the range, except cancelled ones. */
        scheduledVisits: z.int(),
        /** Now: open visits (unscheduled or booked) with nobody assigned. */
        unassignedVisits: z.int(),
        /** Now: jobs marked ready that wait for a visit. */
        jobsToSchedule: z.int(),
      })
      .nullable(),
    /** Needs request.read; null otherwise. */
    requests: z
      .object({
        /** Now: requests that are new, contacted, qualified or quoted. */
        open: z.int(),
        /** Now: requests nobody has acted on yet. */
        new: z.int(),
      })
      .nullable(),
    /** Needs quote.read; null otherwise. */
    quotes: z
      .object({
        /** Now: drafts, with their current totals. */
        draft: BucketSchema,
        /** Now: sent or changes requested, waiting for the customer. */
        awaiting: BucketSchema,
        /** Now: approved and not yet turned into a job. */
        approved: BucketSchema,
        /** Cohort: quotes first sent in the range. */
        sent: z.int(),
        /** Of `sent`, those approved since (including converted to a job). */
        won: z.int(),
        /** `won / sent`, or null when nothing was sent. */
        approvalRate: z.number().nullable(),
      })
      .nullable(),
    /** Needs invoice.read; null otherwise. */
    invoices: z
      .object({
        /** Issued in the range and not voided; totals are invoice totals. */
        issued: BucketSchema,
        /** Now: issued and not fully paid; totals are balances due. */
        outstanding: BucketSchema,
        /** Now: outstanding and past the due date; totals are balances due. */
        overdue: BucketSchema,
      })
      .nullable(),
  })
  .meta({ id: 'Dashboard' });

// ---- Needs attention -----------------------------------------------------------------------------

export const ATTENTION_KINDS = [
  /** Completed jobs whose value is not yet on an issued invoice. */
  'unbilled_job',
  /** Visits whose booked end passed over two hours ago and that nobody closed. */
  'unclosed_visit',
  /** Issued invoices past their due date with a balance. */
  'overdue_invoice',
  /** Quotes sent over three days ago that the customer has not answered. */
  'quiet_quote',
  /** New requests nobody has acted on for a day, or whose follow-up date has come. */
  'waiting_request',
  /** Visits in the next seven days with nobody assigned. */
  'unassigned_visit',
] as const;
export type AttentionKind = (typeof ATTENTION_KINDS)[number];

export const AttentionQuerySchema = z
  .object({
    /** Only this group, to see every item rather than the oldest few. */
    kind: z.enum(ATTENTION_KINDS).optional(),
    /** Items per group: five by default, up to 100. */
    limit: z.coerce.number().int().min(1).max(100).default(5),
  })
  .meta({ id: 'AttentionQuery' });
export type AttentionQuery = z.infer<typeof AttentionQuerySchema>;

export const AttentionItemSchema = z
  .object({
    kind: z.enum(ATTENTION_KINDS),
    /** The record that needs the action (job, visit, invoice, quote or request). */
    id: z.uuid(),
    /** The document number shown to people: J-, INV-, Q- or REQ-. */
    number: z.string(),
    title: z.string(),
    customerName: z.string(),
    /**
     * Since when it has waited: completion, booked end, due date, sending, arrival or follow-up
     * date; for an unassigned visit, its start.
     */
    since: z.iso.datetime({ offset: true }),
    /** What is at stake: unbilled value, balance due or quote total. */
    amount: MoneyTotalSchema.nullable(),
    /** A draft invoice already exists for an unbilled job: review and send it. */
    draftInvoiceId: z.uuid().nullable(),
    /** Where it is dealt with, inside the office app. */
    path: z.string(),
  })
  .meta({ id: 'AttentionItem' });

export const AttentionSchema = z
  .object({
    asOf: z.iso.datetime({ offset: true }),
    /** Only the groups the member's role can act on, most costly first; empty groups left out. */
    groups: z.array(
      z.object({
        kind: z.enum(ATTENTION_KINDS),
        /** Every matching record, though `items` holds at most `limit`, oldest first. */
        count: z.int(),
        /** Sum of `amount` over every matching record, per currency. */
        totals: z.array(MoneyTotalSchema),
        items: z.array(AttentionItemSchema),
      }),
    ),
  })
  .meta({ id: 'Attention' });

export type AttentionItem = z.infer<typeof AttentionItemSchema>;
export type Attention = z.infer<typeof AttentionSchema>;

// ---- Reports (REP-002) --------------------------------------------------------------------------

export const REPORT_ROW_LIMIT = 500;
export const REPORT_EXPORT_LIMIT = 10_000;

const ReportFrame = {
  /** The dates applied, or null for all dates. */
  range: DateRangeSchema.nullable(),
  timezone: z.string(),
  /** Rows matching the filters; `rows` holds the first REPORT_ROW_LIMIT of them. */
  total: z.int(),
  truncated: z.boolean(),
};

export const VISIT_REPORT_STATUSES = [
  'active',
  'open',
  'completed',
  'cancelled',
  'missed',
  'all',
] as const;

export const VisitReportQuerySchema = rangeChecked(
  z.object({
    ...RangeFields,
    status: z
      .enum(VISIT_REPORT_STATUSES)
      .default('active')
      .describe(
        '`active` is every visit except cancelled; `open` is unscheduled or booked but not finished',
      ),
    assignment: z
      .enum(['any', 'unassigned'])
      .default('any')
      .describe('`unassigned` keeps visits with no active assignment'),
  }),
).describe('Dates filter on the visit start; unscheduled visits only appear without dates');

export const VisitReportRowSchema = z
  .object({
    id: z.uuid(),
    jobId: z.uuid(),
    jobNumber: z.string(),
    jobTitle: z.string(),
    customerName: z.string(),
    status: z.enum(VISIT_STATUSES),
    startAt: z.iso.datetime({ offset: true }).nullable(),
    endAt: z.iso.datetime({ offset: true }).nullable(),
    assignees: z.array(z.string()),
  })
  .meta({ id: 'VisitReportRow' });

export const VisitReportSchema = z
  .object({ ...ReportFrame, rows: z.array(VisitReportRowSchema) })
  .meta({ id: 'VisitReport' });

export const JOB_REPORT_STATUSES = ['all', 'open', ...JOB_STATUSES] as const;

export const JobReportQuerySchema = rangeChecked(
  z.object({
    ...RangeFields,
    status: z
      .enum(JOB_REPORT_STATUSES)
      .default('all')
      .describe('`open` is every status except completed and cancelled'),
  }),
).describe('Dates filter on when the job was created');

export const JobReportRowSchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    title: z.string(),
    customerName: z.string(),
    status: z.enum(JOB_STATUSES),
    priority: z.enum(JOB_PRIORITIES),
    createdAt: z.iso.datetime({ offset: true }),
    /** Visits that are not cancelled. */
    visitCount: z.int(),
  })
  .meta({ id: 'JobReportRow' });

export const JobReportSchema = z
  .object({ ...ReportFrame, rows: z.array(JobReportRowSchema) })
  .meta({ id: 'JobReport' });

export const QUOTE_REPORT_STATUSES = ['all', 'open', 'awaiting', 'won', ...QUOTE_STATUSES] as const;

export const QuoteReportQuerySchema = rangeChecked(
  z.object({
    ...RangeFields,
    status: z
      .enum(QUOTE_REPORT_STATUSES)
      .default('all')
      .describe(
        '`open`: draft, sent, changes requested or approved; `awaiting`: sent or changes requested; `won`: approved or converted',
      ),
  }),
).describe(
  'Dates filter on when the quote was first sent; drafts never sent only appear without dates',
);

export const QuoteReportRowSchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    title: z.string(),
    customerName: z.string(),
    status: z.enum(QUOTE_STATUSES),
    currency: z.string(),
    total: z.string(),
    firstSentAt: z.iso.datetime({ offset: true }).nullable(),
    expiryDate: z.iso.date(),
  })
  .meta({ id: 'QuoteReportRow' });

export const QuoteReportSchema = z
  .object({
    ...ReportFrame,
    rows: z.array(QuoteReportRowSchema),
    /** Over every matching row, not only those shown. */
    totals: z.array(MoneyTotalSchema.extend({ count: z.int() })),
  })
  .meta({ id: 'QuoteReport' });

export const REQUEST_REPORT_STATUSES = ['all', 'open', 'converted', 'lost'] as const;

export const RequestReportQuerySchema = rangeChecked(
  z.object({
    ...RangeFields,
    status: z
      .enum(REQUEST_REPORT_STATUSES)
      .default('all')
      .describe('`open`: new, contacted, qualified or quoted; `lost`: declined or closed'),
    source: z.enum(REQUEST_SOURCES).optional(),
    followUp: z
      .enum(['overdue'])
      .optional()
      .describe('Only open requests whose follow-up date is before today'),
  }),
).describe('Dates filter on when the request was received (REQ-005)');

export const RequestReportRowSchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    title: z.string(),
    customerName: z.string(),
    source: z.enum(REQUEST_SOURCES),
    status: z.enum(REQUEST_STATUSES),
    assigneeName: z.string().nullable(),
    createdAt: z.iso.datetime({ offset: true }),
    followUpOn: z.iso.date().nullable(),
    followUpOverdue: z.boolean(),
  })
  .meta({ id: 'RequestReportRow' });

export const RequestReportSchema = z
  .object({
    ...ReportFrame,
    rows: z.array(RequestReportRowSchema),
    /** Over every matching row, one entry per source with at least one request. */
    bySource: z.array(
      z.object({
        source: z.enum(REQUEST_SOURCES),
        count: z.int(),
        open: z.int(),
        converted: z.int(),
        lost: z.int(),
        followUpsOverdue: z.int(),
      }),
    ),
  })
  .meta({ id: 'RequestReport' });

export const INVOICE_REPORT_STATUSES = [
  'all',
  'billed',
  'outstanding',
  'overdue',
  'paid',
  'draft',
  'void',
] as const;

export const InvoiceReportQuerySchema = rangeChecked(
  z.object({
    ...RangeFields,
    status: z
      .enum(INVOICE_REPORT_STATUSES)
      .default('all')
      .describe(
        '`billed`: issued and not voided; `outstanding`: issued and not fully paid; `overdue`: outstanding and past due',
      ),
  }),
).describe('Dates filter on the issue date; drafts only appear without dates');

export const InvoiceReportRowSchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    title: z.string(),
    customerName: z.string(),
    status: z.enum(INVOICE_DISPLAY_STATUSES),
    currency: z.string(),
    total: z.string(),
    paid: z.string(),
    balance: z.string(),
    issueDate: z.iso.date().nullable(),
    dueDate: z.iso.date(),
  })
  .meta({ id: 'InvoiceReportRow' });

export const InvoiceReportSchema = z
  .object({
    ...ReportFrame,
    rows: z.array(InvoiceReportRowSchema),
    /** Over every matching row, not only those shown. */
    totals: z.array(
      z.object({
        currency: z.string(),
        count: z.int(),
        total: z.string(),
        paid: z.string(),
        balance: z.string(),
      }),
    ),
  })
  .meta({ id: 'InvoiceReport' });

export type Dashboard = z.infer<typeof DashboardSchema>;
export type DashboardQuery = z.output<typeof DashboardQuerySchema>;
export type MoneyTotal = z.infer<typeof MoneyTotalSchema>;
export type VisitReport = z.infer<typeof VisitReportSchema>;
export type VisitReportQuery = z.output<typeof VisitReportQuerySchema>;
export type JobReport = z.infer<typeof JobReportSchema>;
export type JobReportQuery = z.output<typeof JobReportQuerySchema>;
export type QuoteReport = z.infer<typeof QuoteReportSchema>;
export type QuoteReportQuery = z.output<typeof QuoteReportQuerySchema>;
export type RequestReport = z.infer<typeof RequestReportSchema>;
export type RequestReportQuery = z.output<typeof RequestReportQuerySchema>;
export type InvoiceReport = z.infer<typeof InvoiceReportSchema>;
export type InvoiceReportQuery = z.output<typeof InvoiceReportQuerySchema>;

// ---- Documentation dashboard (VIS-027) ----------------------------------------------------------

const DocumentationFilterFields = {
  ...RangeFields,
  branchId: z
    .uuid()
    .optional()
    .describe('Projects of jobs in this branch (standalone projects have none)'),
  projectId: z.uuid().optional(),
  userId: z.uuid().optional().describe('Uploaded, submitted or assigned by this member'),
  projectStatus: z.enum(['active', 'completed']).optional(),
};

export const DocumentationQuerySchema = rangeChecked(z.object(DocumentationFilterFields)).describe(
  'Without dates, the current calendar month in the organization timezone',
);

const MediaCounts = { photos: z.int(), videos: z.int(), documents: z.int() };

/**
 * Every figure counts the same rows as the list it links to: media opens the photo feed with the
 * same filters; checklists and visits open their own lists below.
 */
export const DocumentationSchema = z
  .object({
    range: DateRangeSchema,
    timezone: z.string(),
    asOf: z.iso.datetime({ offset: true }),
    totals: z.object({
      ...MediaCounts,
      /** Projects with at least one upload in the range. */
      projectsDocumented: z.int(),
      /** Checklist runs submitted in the range. */
      checklistsSubmitted: z.int(),
      /** Visits marked completed in the range. */
      visitsCompleted: z.int(),
      /** Of those, visits with no photo or video tagged to them. */
      visitsWithoutMedia: z.int(),
    }),
    byDay: z.array(z.object({ date: z.iso.date(), ...MediaCounts })),
    byUser: z.array(
      z.object({
        user: z.object({ id: z.uuid(), name: z.string() }),
        ...MediaCounts,
        checklistsSubmitted: z.int(),
      }),
    ),
    /** The 20 projects with the most uploads in the range. */
    byProject: z.array(
      z.object({
        project: z.object({ id: z.uuid(), name: z.string() }),
        status: z.enum(['active', 'completed']),
        ...MediaCounts,
        lastUploadAt: z.iso.datetime({ offset: true }),
      }),
    ),
  })
  .meta({ id: 'DocumentationDashboard' });

const DrillFrame = {
  range: DateRangeSchema,
  timezone: z.string(),
  total: z.int(),
  truncated: z.boolean(),
};
const JobRef = z.object({ id: z.uuid(), number: z.string(), title: z.string() });

export const DocumentationChecklistsSchema = z
  .object({
    ...DrillFrame,
    rows: z.array(
      z.object({
        runId: z.uuid(),
        name: z.string(),
        submittedAt: z.iso.datetime({ offset: true }),
        submittedBy: z.string().nullable(),
        job: JobRef,
        projectId: z.uuid(),
      }),
    ),
  })
  .meta({ id: 'DocumentationChecklists' });

export const DocumentationVisitsSchema = z
  .object({
    ...DrillFrame,
    rows: z.array(
      z.object({
        visitId: z.uuid(),
        completedAt: z.iso.datetime({ offset: true }),
        job: JobRef,
        projectId: z.uuid(),
        assignees: z.array(z.string()),
        mediaCount: z.int(),
      }),
    ),
  })
  .meta({ id: 'DocumentationVisits' });

export const DocumentationVisitQuerySchema = rangeChecked(
  z.object({
    ...DocumentationFilterFields,
    withoutMedia: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true')
      .describe('Only completed visits with no photo or video'),
  }),
);

export type DocumentationQuery = z.output<typeof DocumentationQuerySchema>;
export type DocumentationVisitQuery = z.output<typeof DocumentationVisitQuerySchema>;
export type Documentation = z.infer<typeof DocumentationSchema>;
export type DocumentationChecklists = z.infer<typeof DocumentationChecklistsSchema>;
export type DocumentationVisits = z.infer<typeof DocumentationVisitsSchema>;

const view = { kind: 'organization', permission: 'reports.view' } as const;
// Exports also need reports.view and read access to the records, checked in the handler.
const exportAccess = { kind: 'organization', permission: 'data.export' } as const;

const report = <Q extends z.ZodType, R extends z.ZodType>(
  name: 'visits' | 'jobs' | 'quotes' | 'invoices' | 'requests',
  label: string,
  query: Q,
  response: R,
) => ({
  list: defineRoute({
    operationId: `${name}Report`,
    method: 'get',
    path: `/insights/${name}`,
    summary: `Date-filtered ${label} report, first ${REPORT_ROW_LIMIT} rows (REP-002)`,
    tags: ['Insights'],
    access: view,
    request: { query },
    responses: { 200: response },
  }),
  export: defineRoute({
    operationId: `export${name[0]!.toUpperCase()}${name.slice(1)}Report`,
    method: 'get',
    path: `/insights/${name}/export`,
    summary: `CSV of the ${label} report with the same filters; audited (REP-002)`,
    tags: ['Insights'],
    access: exportAccess,
    request: { query },
    produces: 'text/csv',
    responses: { 200: z.string() },
    // 409 when more than REPORT_EXPORT_LIMIT rows match: narrow the dates instead.
    errors: [409],
  }),
});

const visitReport = report('visits', 'visit', VisitReportQuerySchema, VisitReportSchema);
const jobReport = report('jobs', 'job', JobReportQuerySchema, JobReportSchema);
const quoteReport = report('quotes', 'quote', QuoteReportQuerySchema, QuoteReportSchema);
const requestReport = report('requests', 'request', RequestReportQuerySchema, RequestReportSchema);
const invoiceReport = report('invoices', 'invoice', InvoiceReportQuerySchema, InvoiceReportSchema);

export const insightRoutes = {
  dashboard: defineRoute({
    operationId: 'getDashboard',
    method: 'get',
    path: '/insights/dashboard',
    summary: 'Operational figures for the Overview, each reconciled to a report (REP-001)',
    tags: ['Insights'],
    access: view,
    request: { query: DashboardQuerySchema },
    responses: { 200: DashboardSchema },
  }),
  attention: defineRoute({
    operationId: 'getAttention',
    method: 'get',
    path: '/insights/attention',
    summary:
      'Loose ends the member can act on: unbilled work, unclosed visits, overdue invoices, quiet quotes, waiting requests and unassigned visits',
    tags: ['Insights'],
    access: { kind: 'organization' },
    request: { query: AttentionQuerySchema },
    responses: { 200: AttentionSchema },
  }),
  visits: visitReport.list,
  exportVisits: visitReport.export,
  jobs: jobReport.list,
  exportJobs: jobReport.export,
  quotes: quoteReport.list,
  exportQuotes: quoteReport.export,
  requests: requestReport.list,
  exportRequests: requestReport.export,
  invoices: invoiceReport.list,
  exportInvoices: invoiceReport.export,
  documentation: defineRoute({
    operationId: 'getDocumentationDashboard',
    method: 'get',
    path: '/insights/documentation',
    summary:
      'Photos, videos, files, checklists and visit coverage by day, member and project (VIS-027)',
    tags: ['Insights'],
    access: view,
    request: { query: DocumentationQuerySchema },
    responses: { 200: DocumentationSchema },
  }),
  documentationChecklists: defineRoute({
    operationId: 'getDocumentationChecklists',
    method: 'get',
    path: '/insights/documentation/checklists',
    summary: `Checklists submitted with the dashboard's filters, newest first, first ${REPORT_ROW_LIMIT}`,
    tags: ['Insights'],
    access: view,
    request: { query: DocumentationQuerySchema },
    responses: { 200: DocumentationChecklistsSchema },
  }),
  documentationVisits: defineRoute({
    operationId: 'getDocumentationVisits',
    method: 'get',
    path: '/insights/documentation/visits',
    summary: `Visits completed with the dashboard's filters, optionally only those without media`,
    tags: ['Insights'],
    access: view,
    request: { query: DocumentationVisitQuerySchema },
    responses: { 200: DocumentationVisitsSchema },
  }),
} as const;
