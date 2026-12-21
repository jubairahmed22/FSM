import { Inject, Injectable } from '@nestjs/common';
import type {
  AssignInput,
  TimeEntryDto,
  UpdateTimeEntryInput,
  Assignee,
  CancelVisitInput,
  CreateVisitSeriesInput,
  EndVisitSeriesInput,
  UpdateVisitSeriesInput,
  VisitSeries,
  VisitSuggestions,
  ConvertQuoteInput,
  CreateJobInput,
  CreateVisitInput,
  Job,
  JobActionInput,
  SetJobCustomStatusInput,
  JobListQuery,
  JobSummary,
  DocumentLineInput,
  UpdateJobInput,
  UpdateVisitInput,
  Visit,
} from '@fsm/contracts';
import {
  BOOKED_VISIT_STATUSES,
  checkJobAction,
  checkQuoteAction,
  checkVisitAction,
  checkVisitWindow,
  currencyMinorDigits,
  formatTotals,
  fromMinor,
  isJobEditable,
  isVisitAssignable,
  JOB_ACTIONS_NEEDING_REASON,
  normalizeDecimal,
  OPEN_JOB_STATUSES,
  OPEN_REQUEST_STATUSES,
  syncJobWithVisits,
  type DocumentTotals,
  type JobStatus,
  type RequestStatus,
  type VisitStatus,
  CUSTOMER_VISIT_NOTICES,
  staffVisitHeadline,
  describeRecurrence,
  haversineKm,
  rankSuggestions,
  type SuggestionCandidate,
  wallTimeToInstant,
  instantToWallTime,
  occurrenceDates,
  occurrenceWindow,
  type RecurrenceRule,
  type VisitNoticeKind,
  customStatusRefusal,
} from '@fsm/domain';
import {
  allocateDocumentNumber,
  and,
  asc,
  branches,
  customers,
  desc,
  eq,
  inArray,
  jobCustomStatuses,
  jobLineItems,
  jobs,
  jobVisits,
  lt,
  memberships,
  ne,
  or,
  organizations,
  organizationSettings,
  quoteLineItems,
  quoteDeposits,
  quoteResponses,
  quotes,
  recordAuditEvent,
  requests,
  roles,
  serviceLocations,
  sql,
  timeEntries,
  users,
  visitAssignments,
  visitSeries,
  activeStaff,
  queueNotification,
  withTenant,
  workProjects,
  type DatabaseHandle,
  type SQL,
  type Transaction,
  customerBranchId,
} from '@fsm/database';
import { ApiError, pgErrorOf, RequestValidationError } from '../../common/api-error.js';
import { emailPreferencesUrl } from '../../common/email-preferences-token.js';
import { organizationFormatter } from '../../common/display-format.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { APP_CONFIG, type AppConfig } from '../../config.js';
import { DATABASE } from '../../database/database.module.js';
import { likeEscape } from '../customers/customer-rules.js';
import { createJobProject } from '../projects/project-rules.js';
import { presentTimeEntry, timeEntriesByVisit } from '../field/time-entries.js';
import { enforceAvailability, peopleConflicts } from '../scheduling/availability.js';
import { catalogCosts, totalsOrThrow, validateServiceLocation } from '../quotes/quotes.service.js';
import { resolveCustomFields } from '../custom-fields/custom-fields.service.js';

const notFound = () => new ApiError(404, 'job_not_found', 'Job not found.');
const visitNotFound = () => new ApiError(404, 'visit_not_found', 'Visit not found.');
const conflict = (what = 'job') =>
  new ApiError(
    409,
    'edit_conflict',
    `Someone else changed this ${what} while you were editing. Reload to see their changes.`,
  );
const invalid = (path: string, code: string, message: string) =>
  new RequestValidationError([{ path, code, message }]);
const locked = (status: JobStatus) =>
  new ApiError(409, 'job_not_editable', `A ${status} job cannot be changed.`);

const OPEN_VISIT: readonly VisitStatus[] = ['unscheduled', 'scheduled', 'dispatched', 'en_route'];

/**
 * Jobs, visits and technician assignments (JOB-001..003, QUO-005, REQ-003). Statuses change only
 * through explicit actions validated by @fsm/domain (PRD 7.3); the job's `scheduled` status is
 * derived from its visits.
 */
@Injectable()
export class JobsService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private tx<T>(tenant: TenantContext, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(this.database.db, tenant, fn);
  }

  private audit(
    tx: Transaction,
    tenant: TenantContext,
    action: string,
    entity: { type: 'job' | 'quote' | 'request'; id: string; customerId: string },
    metadata: Record<string, unknown> = {},
  ) {
    return recordAuditEvent(tx, {
      organizationId: tenant.organizationId,
      actor: { type: 'user', userId: tenant.userId },
      action,
      entityType: entity.type,
      entityId: entity.id,
      request: currentRequestContext(),
      metadata: { customerId: entity.customerId, ...metadata },
    });
  }

  /** Technicians with only `job.read_assigned` see jobs with one of their active assignments. */
  private visibility(tenant: TenantContext): SQL | undefined {
    if (tenant.permissions.has('job.read')) return undefined;
    return sql`exists (select 1 from job_visits v join visit_assignments a
      on a.organization_id = v.organization_id and a.visit_id = v.id
      where v.organization_id = ${jobs.organizationId} and v.job_id = ${jobs.id}
        and a.user_id = ${tenant.userId} and a.status <> 'removed')`;
  }

  private select(tx: Transaction) {
    return tx
      .select({
        job: jobs,
        customerName: customers.displayName,
        customerEmail: customers.email,
        customerPhone: customers.phone,
        requestNumber: requests.number,
        quoteNumber: quotes.number,
        createdByName: sql<
          string | null
        >`(select u.name from users u where u.id = "jobs"."created_by_user_id")`,
        nextVisit: sql<{ start_at: string; end_at: string; timezone: string } | null>`(
          select json_build_object('start_at', v.start_at, 'end_at', v.end_at, 'timezone', v.timezone)
          from job_visits v
          where v.organization_id = "jobs"."organization_id" and v.job_id = "jobs"."id"
            and v.status in ('scheduled', 'dispatched', 'en_route', 'on_site', 'in_progress')
            and v.end_at > now()
          order by v.start_at limit 1)`,
        location: {
          name: serviceLocations.name,
          line1: serviceLocations.line1,
          city: serviceLocations.city,
        },
        customStatus: {
          name: jobCustomStatuses.name,
          archivedAt: jobCustomStatuses.archivedAt,
        },
      })
      .from(jobs)
      .innerJoin(customers, eq(customers.id, jobs.customerId))
      .innerJoin(serviceLocations, eq(serviceLocations.id, jobs.serviceLocationId))
      .leftJoin(requests, eq(requests.id, jobs.requestId))
      .leftJoin(quotes, eq(quotes.id, jobs.quoteId))
      .leftJoin(
        jobCustomStatuses,
        and(
          eq(jobCustomStatuses.organizationId, jobs.organizationId),
          eq(jobCustomStatuses.id, jobs.customStatusId),
        ),
      )
      .$dynamic();
  }

  // ---- Reading -------------------------------------------------------------------------------

  list(tenant: TenantContext, query: JobListQuery) {
    return this.tx(tenant, async (tx) => {
      const conditions: (SQL | undefined)[] = [
        eq(jobs.organizationId, tenant.organizationId),
        this.visibility(tenant),
      ];
      if (query.status === 'open') conditions.push(inArray(jobs.status, [...OPEN_JOB_STATUSES]));
      else if (query.status !== 'all') conditions.push(eq(jobs.status, query.status));
      if (query.customerId) conditions.push(eq(jobs.customerId, query.customerId));
      if (query.requestId) conditions.push(eq(jobs.requestId, query.requestId));
      if (query.quoteId) conditions.push(eq(jobs.quoteId, query.quoteId));
      if (query.customStatusId) conditions.push(eq(jobs.customStatusId, query.customStatusId));
      if (query.q) {
        const pattern = `%${likeEscape(query.q)}%`;
        conditions.push(
          or(
            sql`${jobs.number} ilike ${pattern}`,
            sql`${jobs.title} ilike ${pattern}`,
            sql`${customers.displayName} ilike ${pattern}`,
          ),
        );
      }
      if (query.cursor) {
        if (!/^[0-9a-f-]{36}$/.test(query.cursor)) {
          throw invalid('query.cursor', 'invalid_cursor', 'Invalid cursor');
        }
        conditions.push(lt(jobs.id, query.cursor));
      }
      const rows = await this.select(tx)
        .where(and(...conditions))
        .orderBy(desc(jobs.id))
        .limit(query.limit + 1);
      const page = rows.slice(0, query.limit);
      return {
        data: page.map(summary),
        nextCursor: rows.length > query.limit ? page.at(-1)!.job.id : null,
      };
    });
  }

  async load(tx: Transaction, tenant: TenantContext, id: string): Promise<Job> {
    const [row] = await this.select(tx).where(
      and(eq(jobs.organizationId, tenant.organizationId), eq(jobs.id, id), this.visibility(tenant)),
    );
    if (!row) throw notFound();
    const org = tenant.organizationId;
    const lines = await tx
      .select()
      .from(jobLineItems)
      .where(and(eq(jobLineItems.organizationId, org), eq(jobLineItems.jobId, id)))
      .orderBy(asc(jobLineItems.position));
    const visitRows = await tx
      .select()
      .from(jobVisits)
      .where(and(eq(jobVisits.organizationId, org), eq(jobVisits.jobId, id)))
      // Booked visits in time order, then unscheduled ones in the order they were added.
      .orderBy(sql`${jobVisits.startAt} asc nulls last`, asc(jobVisits.id));
    const assignmentRows =
      visitRows.length === 0
        ? []
        : await tx
            .select({
              visitId: visitAssignments.visitId,
              userId: visitAssignments.userId,
              status: visitAssignments.status,
              name: users.name,
            })
            .from(visitAssignments)
            .innerJoin(users, eq(users.id, visitAssignments.userId))
            .where(
              and(
                eq(visitAssignments.organizationId, org),
                inArray(
                  visitAssignments.visitId,
                  visitRows.map((v) => v.id),
                ),
                ne(visitAssignments.status, 'removed'),
              ),
            )
            .orderBy(asc(users.name));
    const entries = await timeEntriesByVisit(
      tx,
      org,
      visitRows.map((v) => v.id),
    );
    const visits: Visit[] = visitRows.map((v) => ({
      id: v.id,
      status: v.status,
      startAt: v.startAt?.toISOString() ?? null,
      endAt: v.endAt?.toISOString() ?? null,
      timezone: v.timezone,
      instructions: v.instructions,
      cancelReason: v.cancelReason,
      assignments: assignmentRows
        .filter((a) => a.visitId === v.id)
        .map((a) => ({ userId: a.userId, name: a.name, status: a.status })),
      timeEntries: entries.get(v.id) ?? [],
      series:
        v.seriesId && v.occurrenceDate
          ? { id: v.seriesId, occurrenceDate: v.occurrenceDate, detached: v.detached }
          : null,
      version: v.version,
    }));
    const seriesRows = await tx
      .select()
      .from(visitSeries)
      .where(and(eq(visitSeries.organizationId, org), eq(visitSeries.jobId, id)))
      .orderBy(asc(visitSeries.createdAt), asc(visitSeries.id));
    const now = Date.now();
    const series: VisitSeries[] = seriesRows.map((s) => ({
      id: s.id,
      frequency: s.frequency,
      interval: s.interval,
      weekdays: s.weekdays,
      startDate: s.startDate,
      startTime: s.startTime,
      durationMinutes: s.durationMinutes,
      timezone: s.timezone,
      end: seriesEnd(s),
      instructions: s.instructions,
      description: describeRecurrence(ruleOf(s)),
      endedAt: s.endedAt?.toISOString() ?? null,
      upcoming: visitRows.filter(
        (v) =>
          v.seriesId === s.id &&
          !v.detached &&
          v.status === 'scheduled' &&
          v.startAt !== null &&
          v.startAt.getTime() > now,
      ).length,
      version: s.version,
    }));
    const canSeeProject =
      tenant.permissions.has('project.read') || tenant.permissions.has('project.read_assigned');
    const [project] = canSeeProject
      ? await tx
          .select({
            id: workProjects.id,
            mediaCount: sql<number>`(select count(*)::int from media_assets m
              where m.organization_id = "work_projects"."organization_id"
                and m.project_id = "work_projects"."id"
                and m.status in ('processing', 'ready') and m.archived_at is null)`,
          })
          .from(workProjects)
          .where(and(eq(workProjects.organizationId, org), eq(workProjects.jobId, id)))
      : [];
    return {
      ...detail(row, lines, visits, tenant.permissions.has('service.manage')),
      visitSeries: series,
      project: project ?? null,
    };
  }

  get(tenant: TenantContext, id: string) {
    return this.tx(tenant, (tx) => this.load(tx, tenant, id));
  }

  assignees(tenant: TenantContext): Promise<{ data: Assignee[] }> {
    return this.tx(tenant, async (tx) => {
      const rows = await tx
        .select({ userId: memberships.userId, name: users.name, role: roles.name })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .innerJoin(roles, eq(roles.id, memberships.roleId))
        .where(
          and(
            eq(memberships.organizationId, tenant.organizationId),
            eq(memberships.status, 'active'),
          ),
        )
        .orderBy(asc(users.name));
      return { data: rows };
    });
  }

  // ---- Jobs ----------------------------------------------------------------------------------

  private async orgDefaults(tx: Transaction, organizationId: string) {
    const [org] = await tx
      .select({
        currency: organizations.defaultCurrency,
        timezone: organizations.timezone,
        taxRate: organizationSettings.defaultTaxRate,
        branchId: branches.id,
      })
      .from(organizations)
      .innerJoin(organizationSettings, eq(organizationSettings.organizationId, organizations.id))
      .innerJoin(
        branches,
        and(eq(branches.organizationId, organizations.id), eq(branches.isDefault, true)),
      )
      .where(eq(organizations.id, organizationId));
    return org!;
  }

  private async replaceLines(
    tx: Transaction,
    tenant: TenantContext,
    jobId: string,
    lines: readonly (DocumentLineInput & { unitCost?: string | null })[],
    totals: DocumentTotals,
    costs?: Map<string, string | null>,
  ) {
    const known = costs ?? (await catalogCosts(tx, tenant, lines));
    await tx
      .delete(jobLineItems)
      .where(
        and(eq(jobLineItems.organizationId, tenant.organizationId), eq(jobLineItems.jobId, jobId)),
      );
    if (lines.length === 0) return;
    await tx.insert(jobLineItems).values(
      lines.map((line, position) => ({
        ...line,
        organizationId: tenant.organizationId,
        jobId,
        position,
        unitCost:
          line.unitCost !== undefined
            ? line.unitCost
            : line.catalogItemId
              ? (known.get(line.catalogItemId) ?? null)
              : null,
        lineTotalMinor: totals.lines[position]!,
      })),
    );
  }

  /** Moves a source request to `converted` (REQ-003). */
  private async convertRequest(
    tx: Transaction,
    tenant: TenantContext,
    request: { id: string; number: string; status: RequestStatus; customerId: string },
    jobNumber: string,
  ) {
    if (!OPEN_REQUEST_STATUSES.includes(request.status)) return;
    await tx
      .update(requests)
      .set({
        status: 'converted',
        statusChangedAt: sql`now()`,
        version: sql`${requests.version} + 1`,
      })
      .where(and(eq(requests.organizationId, tenant.organizationId), eq(requests.id, request.id)));
    await this.audit(
      tx,
      tenant,
      'request.status_changed',
      { type: 'request', id: request.id, customerId: request.customerId },
      { number: request.number, from: request.status, to: 'converted', jobNumber },
    );
  }

  create(tenant: TenantContext, input: CreateJobInput): Promise<Job> {
    return this.tx(tenant, async (tx) => {
      const [customer] = await tx
        .select({ status: customers.status })
        .from(customers)
        .where(
          and(
            eq(customers.organizationId, tenant.organizationId),
            eq(customers.id, input.customerId),
          ),
        );
      if (!customer) throw invalid('body.customerId', 'invalid_customer', 'Choose a customer');
      if (customer.status !== 'active') {
        throw invalid('body.customerId', 'customer_archived', 'This customer is archived');
      }
      await validateServiceLocation(tx, tenant, input.customerId, input.serviceLocationId);

      let request:
        { id: string; number: string; status: RequestStatus; customerId: string } | undefined;
      if (input.requestId) {
        if (!tenant.permissions.has('request.convert')) {
          throw new ApiError(
            403,
            'forbidden',
            'Creating a job from a request needs the "Convert requests" permission.',
          );
        }
        const [row] = await tx
          .select({
            id: requests.id,
            number: requests.number,
            status: requests.status,
            customerId: requests.customerId,
          })
          .from(requests)
          .where(
            and(
              eq(requests.organizationId, tenant.organizationId),
              eq(requests.id, input.requestId),
            ),
          )
          .for('update');
        if (!row || row.customerId !== input.customerId) {
          throw invalid(
            'body.requestId',
            'invalid_request',
            "Choose one of this customer's requests",
          );
        }
        if (!OPEN_REQUEST_STATUSES.includes(row.status)) {
          throw new ApiError(
            409,
            'request_not_open',
            `A ${row.status} request cannot become a job. Reopen it first.`,
          );
        }
        request = row;
      }

      const org = await this.orgDefaults(tx, tenant.organizationId);
      const taxRate = input.taxRate ?? normalizeDecimal(org.taxRate);
      const totals = totalsOrThrow(input.lines, taxRate, currencyMinorDigits(org.currency), 'job');
      const number = await allocateDocumentNumber(tx, tenant.organizationId, 'job');
      const { lines, draft, customFields: customInput, ...header } = input;
      const customFields = await resolveCustomFields(
        tx,
        tenant.organizationId,
        'job',
        {},
        customInput,
        'create',
      );
      const [row] = await tx
        .insert(jobs)
        .values({
          ...header,
          customFields,
          organizationId: tenant.organizationId,
          branchId: await customerBranchId(tx, tenant.organizationId, input.customerId),
          number,
          status: draft ? 'draft' : 'ready',
          currency: org.currency,
          taxRate,
          subtotalMinor: totals.subtotalMinor,
          discountMinor: totals.discountMinor,
          taxMinor: totals.taxMinor,
          totalMinor: totals.totalMinor,
          createdByUserId: tenant.userId,
        })
        .returning({ id: jobs.id });
      const jobId = row!.id;
      await createJobProject(
        tx,
        { organizationId: tenant.organizationId, id: jobId, number, ...header },
        org.timezone,
        tenant.userId,
      );
      await this.replaceLines(tx, tenant, jobId, lines, totals);
      await this.audit(
        tx,
        tenant,
        'job.created',
        { type: 'job', id: jobId, customerId: input.customerId },
        { number, ...(request ? { requestId: request.id, requestNumber: request.number } : {}) },
      );
      if (request) await this.convertRequest(tx, tenant, request, number);
      return this.load(tx, tenant, jobId);
    });
  }

  /**
   * QUO-005: an approved quote becomes one job. The quote row is locked, so concurrent attempts
   * queue; the second sees `converted` and is refused, and a unique index backs this up.
   * Only an approved quote converts, and an approved quote cannot be edited, so its working
   * lines are exactly the approved revision; copying them keeps catalog links and costs.
   */
  convertQuote(tenant: TenantContext, quoteId: string, input: ConvertQuoteInput): Promise<Job> {
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const [quote] = await tx
        .select()
        .from(quotes)
        .where(and(eq(quotes.organizationId, org), eq(quotes.id, quoteId)))
        .for('update');
      if (!quote) throw new ApiError(404, 'quote_not_found', 'Quote not found.');
      if (quote.status === 'converted') {
        const [existing] = await tx
          .select({ number: jobs.number })
          .from(jobs)
          .where(and(eq(jobs.organizationId, org), eq(jobs.quoteId, quoteId)));
        throw new ApiError(
          409,
          'quote_already_converted',
          `This quote is already job ${existing?.number ?? ''}.`.replace(' .', '.'),
        );
      }
      if (quote.version !== input.version) throw conflict('quote');
      if (!checkQuoteAction(quote.status, 'convert').ok) {
        throw new ApiError(
          409,
          'quote_not_approved',
          'Only a quote the customer approved can become a job.',
        );
      }
      const sourceLines = await tx
        .select()
        .from(quoteLineItems)
        .where(and(eq(quoteLineItems.organizationId, org), eq(quoteLineItems.quoteId, quoteId)))
        .orderBy(asc(quoteLineItems.position));
      // QUO-006: optional items become job lines only if the customer chose them on approval.
      const [approval] = await tx
        .select({
          selectedOptions: quoteResponses.selectedOptions,
          depositMinor: quoteResponses.depositMinor,
        })
        .from(quoteResponses)
        .where(
          and(
            eq(quoteResponses.organizationId, org),
            eq(quoteResponses.quoteId, quoteId),
            eq(quoteResponses.revision, quote.issuedRevision),
            eq(quoteResponses.action, 'approved'),
          ),
        )
        .orderBy(desc(quoteResponses.id))
        .limit(1);
      // QUO-007: with deposits before work, an unpaid deposit needs a recorded reason.
      let depositOverride: string | undefined;
      if (approval?.depositMinor != null) {
        const [policy] = await tx
          .select({ depositPolicy: organizationSettings.depositPolicy })
          .from(organizationSettings)
          .where(eq(organizationSettings.organizationId, org));
        const [deposit] = await tx
          .select({ id: quoteDeposits.id })
          .from(quoteDeposits)
          .where(and(eq(quoteDeposits.organizationId, org), eq(quoteDeposits.quoteId, quoteId)));
        if (policy?.depositPolicy === 'before_job' && !deposit) {
          if (!input.depositOverrideReason) {
            throw new ApiError(
              409,
              'deposit_unpaid',
              'The deposit for this quote is not recorded yet. Record it, or give a reason to start the job without it.',
              { depositDue: fromMinor(approval.depositMinor, currencyMinorDigits(quote.currency)) },
            );
          }
          depositOverride = input.depositOverrideReason;
        }
      }
      const chosen = new Set(approval?.selectedOptions ?? []);
      const lines = sourceLines
        .filter((l, index) => !l.optional || chosen.has(index))
        .map((l) => ({
          catalogItemId: l.catalogItemId,
          itemType: l.itemType,
          name: l.name,
          description: l.description,
          unit: l.unit,
          quantity: normalizeDecimal(l.quantity),
          unitPrice: normalizeDecimal(l.unitPrice),
          taxTreatment: l.taxTreatment,
          unitCost: l.unitCost,
        }));
      const taxRate = normalizeDecimal(quote.taxRate);
      const totals = totalsOrThrow(lines, taxRate, currencyMinorDigits(quote.currency), 'job');
      const number = await allocateDocumentNumber(tx, org, 'job');
      let jobId: string;
      try {
        const [row] = await tx
          .insert(jobs)
          .values({
            organizationId: org,
            branchId: quote.branchId,
            number,
            customerId: quote.customerId,
            serviceLocationId: quote.serviceLocationId,
            requestId: quote.requestId,
            quoteId,
            quoteRevision: quote.issuedRevision,
            title: quote.title,
            status: 'ready',
            currency: quote.currency,
            taxRate,
            terms: quote.terms,
            subtotalMinor: totals.subtotalMinor,
            discountMinor: totals.discountMinor,
            taxMinor: totals.taxMinor,
            totalMinor: totals.totalMinor,
            createdByUserId: tenant.userId,
          })
          .returning({ id: jobs.id });
        jobId = row!.id;
      } catch (error) {
        if (pgErrorOf(error)?.constraint === 'jobs_org_quote_unique') {
          throw new ApiError(409, 'quote_already_converted', 'This quote is already a job.');
        }
        throw error;
      }
      await createJobProject(
        tx,
        {
          organizationId: org,
          id: jobId,
          number,
          title: quote.title,
          customerId: quote.customerId,
          serviceLocationId: quote.serviceLocationId,
        },
        (await this.orgDefaults(tx, org)).timezone,
        tenant.userId,
      );
      await this.replaceLines(tx, tenant, jobId, lines, totals, new Map());
      await tx
        .update(quotes)
        .set({
          status: 'converted',
          statusChangedAt: sql`now()`,
          version: sql`${quotes.version} + 1`,
        })
        .where(and(eq(quotes.organizationId, org), eq(quotes.id, quoteId)));
      await this.audit(
        tx,
        tenant,
        'job.created',
        { type: 'job', id: jobId, customerId: quote.customerId },
        { number, quoteId, quoteNumber: quote.number, quoteRevision: quote.issuedRevision },
      );
      await this.audit(
        tx,
        tenant,
        'quote.converted',
        { type: 'quote', id: quoteId, customerId: quote.customerId },
        {
          number: quote.number,
          jobId,
          jobNumber: number,
          ...(depositOverride ? { depositOverrideReason: depositOverride } : {}),
        },
      );
      if (quote.requestId) {
        const [request] = await tx
          .select({
            id: requests.id,
            number: requests.number,
            status: requests.status,
            customerId: requests.customerId,
          })
          .from(requests)
          .where(and(eq(requests.organizationId, org), eq(requests.id, quote.requestId)))
          .for('update');
        if (request) await this.convertRequest(tx, tenant, request, number);
      }
      return this.load(tx, tenant, jobId);
    });
  }

  update(tenant: TenantContext, id: string, input: UpdateJobInput): Promise<Job> {
    return this.tx(tenant, async (tx) => {
      const before = await this.load(tx, tenant, id);
      if (!isJobEditable(before.status)) throw locked(before.status);
      if (before.version !== input.version) throw conflict();
      const { version, lines, customFields: customInput, ...changes } = input;
      const customFields = await resolveCustomFields(
        tx,
        tenant.organizationId,
        'job',
        before.customFields,
        customInput,
        'update',
      );
      const customChanged = Object.keys({ ...before.customFields, ...customFields }).filter(
        (k) => customFields[k] !== before.customFields[k],
      );
      if (changes.serviceLocationId && changes.serviceLocationId !== before.serviceLocation.id) {
        await validateServiceLocation(tx, tenant, before.customer.id, changes.serviceLocationId);
      }
      const finalLines: (DocumentLineInput & { unitCost?: string | null })[] =
        lines ??
        before.lines.map((l) => ({
          catalogItemId: l.catalogItemId,
          itemType: l.itemType,
          name: l.name,
          description: l.description,
          unit: l.unit,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          taxTreatment: l.taxTreatment,
        }));
      const digits = currencyMinorDigits(before.currency);
      const totals = totalsOrThrow(finalLines, changes.taxRate ?? before.taxRate, digits, 'job');
      const [row] = await tx
        .update(jobs)
        .set({
          ...changes,
          customFields,
          subtotalMinor: totals.subtotalMinor,
          discountMinor: totals.discountMinor,
          taxMinor: totals.taxMinor,
          totalMinor: totals.totalMinor,
          version: sql`${jobs.version} + 1`,
        })
        .where(
          and(
            eq(jobs.organizationId, tenant.organizationId),
            eq(jobs.id, id),
            eq(jobs.version, version),
          ),
        )
        .returning({ id: jobs.id });
      if (!row) throw conflict();
      if (lines) await this.replaceLines(tx, tenant, id, lines, totals);
      await this.audit(
        tx,
        tenant,
        'job.updated',
        { type: 'job', id, customerId: before.customer.id },
        {
          number: before.number,
          changed: [
            ...Object.keys(changes),
            ...(lines ? ['lines'] : []),
            ...(customChanged.length > 0 ? ['customFields'] : []),
          ],
          total: formatTotals(totals, digits).total,
          ...(customChanged.length > 0
            ? {
                customFields: Object.fromEntries(
                  customChanged.map((k) => [
                    k,
                    { from: before.customFields[k] ?? null, to: customFields[k] ?? null },
                  ]),
                ),
              }
            : {}),
        },
      );
      return this.load(tx, tenant, id);
    });
  }

  action(tenant: TenantContext, id: string, input: JobActionInput): Promise<Job> {
    return this.tx(tenant, async (tx) => {
      const before = await this.load(tx, tenant, id);
      if (before.version !== input.version) throw conflict();
      const check = checkJobAction(before.status, input.action);
      if (!check.ok) {
        throw new ApiError(
          409,
          'invalid_transition',
          `A ${before.status.replace('_', ' ')} job cannot be ${pastTense[input.action]}.`,
        );
      }
      const needsReason = JOB_ACTIONS_NEEDING_REASON.includes(input.action);
      if (needsReason && !input.reason) {
        throw invalid('body.reason', 'reason_required', 'Give a reason');
      }
      let to = check.to;
      if (input.action === 'cancel') {
        await tx
          .update(jobVisits)
          .set({
            status: 'cancelled',
            cancelReason: `Job cancelled: ${input.reason}`,
            statusChangedAt: sql`now()`,
            version: sql`${jobVisits.version} + 1`,
          })
          .where(
            and(
              eq(jobVisits.organizationId, tenant.organizationId),
              eq(jobVisits.jobId, id),
              inArray(jobVisits.status, [...OPEN_VISIT]),
            ),
          );
      }
      if (input.action === 'resume')
        to = syncJobWithVisits(to, await this.hasBooked(tx, tenant, id));
      await tx
        .update(jobs)
        .set({
          status: to,
          statusReason: needsReason ? input.reason : null,
          statusChangedAt: sql`now()`,
          version: sql`${jobs.version} + 1`,
        })
        .where(and(eq(jobs.organizationId, tenant.organizationId), eq(jobs.id, id)));
      await this.audit(
        tx,
        tenant,
        'job.status_changed',
        { type: 'job', id, customerId: before.customer.id },
        {
          number: before.number,
          from: before.status,
          to,
          ...(input.reason ? { reason: input.reason } : {}),
        },
      );
      return this.load(tx, tenant, id);
    });
  }

  /**
   * CFG-002: shows one of the organization's custom statuses on a job, or clears it. Only the
   * label changes; the job status, and every rule that reads it, stays as it was.
   */
  setCustomStatus(tenant: TenantContext, id: string, input: SetJobCustomStatusInput): Promise<Job> {
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const before = await this.load(tx, tenant, id);
      if (before.version !== input.version) throw conflict();
      if ((before.customStatus?.id ?? null) === input.customStatusId) return before;
      let next: { id: string; name: string } | null = null;
      if (input.customStatusId) {
        const [custom] = await tx
          .select()
          .from(jobCustomStatuses)
          .where(
            and(
              eq(jobCustomStatuses.organizationId, org),
              eq(jobCustomStatuses.id, input.customStatusId),
            ),
          );
        if (!custom) {
          throw new ApiError(404, 'custom_status_not_found', 'Custom status not found.');
        }
        const refusal = customStatusRefusal(before.status, {
          baseStatus: custom.baseStatus,
          archived: custom.archivedAt !== null,
        });
        if (refusal === 'archived') {
          throw new ApiError(409, 'custom_status_archived', 'That custom status is archived.');
        }
        if (refusal === 'other_status') {
          throw new ApiError(
            409,
            'custom_status_mismatch',
            `“${custom.name}” is for ${custom.baseStatus.replace('_', ' ')} jobs; this job is ${before.status.replace('_', ' ')}.`,
          );
        }
        next = { id: custom.id, name: custom.name };
      }
      const updated = await tx
        .update(jobs)
        .set({ customStatusId: next?.id ?? null, version: sql`${jobs.version} + 1` })
        .where(
          and(
            eq(jobs.organizationId, org),
            eq(jobs.id, id),
            eq(jobs.version, input.version),
            eq(jobs.status, before.status),
          ),
        )
        .returning({ id: jobs.id });
      if (updated.length === 0) throw conflict();
      await this.audit(
        tx,
        tenant,
        'job.custom_status_changed',
        { type: 'job', id, customerId: before.customer.id },
        {
          number: before.number,
          status: before.status,
          // Names as they were, so renaming a custom status later does not rewrite history.
          from: before.customStatus?.name ?? null,
          to: next?.name ?? null,
        },
      );
      return this.load(tx, tenant, id);
    });
  }

  // ---- Visits --------------------------------------------------------------------------------

  private async hasBooked(tx: Transaction, tenant: TenantContext, jobId: string) {
    const [row] = await tx
      .select({ id: jobVisits.id })
      .from(jobVisits)
      .where(
        and(
          eq(jobVisits.organizationId, tenant.organizationId),
          eq(jobVisits.jobId, jobId),
          inArray(jobVisits.status, [...BOOKED_VISIT_STATUSES]),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  /** Re-derives scheduled/ready from the visits after they changed (PRD 7.3). */
  private async syncStatus(tx: Transaction, tenant: TenantContext, job: Job) {
    const to = syncJobWithVisits(job.status, await this.hasBooked(tx, tenant, job.id));
    if (to === job.status) return;
    await tx
      .update(jobs)
      .set({ status: to, statusChangedAt: sql`now()`, version: sql`${jobs.version} + 1` })
      .where(and(eq(jobs.organizationId, tenant.organizationId), eq(jobs.id, job.id)));
    await this.audit(
      tx,
      tenant,
      'job.status_changed',
      { type: 'job', id: job.id, customerId: job.customer.id },
      { number: job.number, from: job.status, to, automatic: true },
    );
  }

  /** Locks the job row and loads it; refuses jobs that can no longer change. */
  private async openJob(tx: Transaction, tenant: TenantContext, jobId: string) {
    await tx
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(eq(jobs.organizationId, tenant.organizationId), eq(jobs.id, jobId)))
      .for('update');
    const job = await this.load(tx, tenant, jobId);
    if (!isJobEditable(job.status)) throw locked(job.status);
    return job;
  }

  private async visitOf(tx: Transaction, tenant: TenantContext, visitId: string) {
    const [visit] = await tx
      .select()
      .from(jobVisits)
      .where(and(eq(jobVisits.organizationId, tenant.organizationId), eq(jobVisits.id, visitId)));
    if (!visit) throw visitNotFound();
    const job = await this.openJob(tx, tenant, visit.jobId);
    const [locked] = await tx
      .select()
      .from(jobVisits)
      .where(and(eq(jobVisits.organizationId, tenant.organizationId), eq(jobVisits.id, visitId)))
      .for('update');
    return { visit: locked!, job };
  }

  private async activeAssignees(tx: Transaction, tenant: TenantContext, visitId: string) {
    const rows = await tx
      .select({ userId: visitAssignments.userId })
      .from(visitAssignments)
      .where(
        and(
          eq(visitAssignments.organizationId, tenant.organizationId),
          eq(visitAssignments.visitId, visitId),
          ne(visitAssignments.status, 'removed'),
        ),
      );
    return rows.map((r) => r.userId);
  }

  private async assertAssignable(
    tx: Transaction,
    tenant: TenantContext,
    userId: string,
    path: string,
  ) {
    const [member] = await tx
      .select({ status: memberships.status })
      .from(memberships)
      .where(
        and(eq(memberships.organizationId, tenant.organizationId), eq(memberships.userId, userId)),
      );
    if (member?.status !== 'active') {
      throw invalid(path, 'invalid_assignee', 'Choose an active team member');
    }
  }

  /**
   * SCH-002 / NOT-001 / NOT-002: tells the technicians on a visit (never the person making the
   * change) and, when the organization allows it, the customer. Messages go through the outbox,
   * so they are sent only if this transaction commits.
   */
  private async notifyVisit(
    tx: Transaction,
    tenant: TenantContext,
    job: Job,
    visitId: string,
    kind: VisitNoticeKind,
    staffIds: readonly string[],
  ) {
    const org = tenant.organizationId;
    const [visit] = await tx
      .select({ startAt: jobVisits.startAt, endAt: jobVisits.endAt, timezone: jobVisits.timezone })
      .from(jobVisits)
      .where(and(eq(jobVisits.organizationId, org), eq(jobVisits.id, visitId)));
    const [settings] = await tx
      .select({
        name: organizations.displayName,
        customerVisitEmails: organizationSettings.customerVisitEmails,
      })
      .from(organizations)
      .innerJoin(organizationSettings, eq(organizationSettings.organizationId, organizations.id))
      .where(eq(organizations.id, org));
    if (!visit || !settings) return;
    // The visit's own zone, in the organization's language and formats (CFG-001).
    const when =
      visit.startAt && visit.endAt
        ? (await organizationFormatter(tx, org, visit.timezone)).window(
            visit.startAt,
            visit.endAt,
            'full',
          )
        : null;
    const base = {
      kind,
      organizationDisplayName: settings.name,
      jobNumber: job.number,
      jobTitle: job.title,
      location: job.serviceLocation.label,
      when,
    };
    const staff = await activeStaff(
      tx,
      org,
      staffIds.filter((id) => id !== tenant.userId),
    );
    const appUrl = this.config.publicUrl.replace(/\/$/, '');
    for (const person of staff) {
      await queueNotification(tx, {
        organizationId: org,
        template: 'visit_staff',
        category: 'schedule',
        eventType: 'visit.staff_email_requested',
        aggregateType: 'visit',
        aggregateId: visitId,
        recipient: { email: person.email, userId: person.userId },
        entity: { type: 'job', id: job.id },
        inApp: {
          headline: staffVisitHeadline(kind, `${job.number} ${job.title}`),
          path: kind === 'unassigned' || kind === 'cancelled' ? null : `/field/visits/${visitId}`,
        },
        payload: {
          ...base,
          recipientName: person.name,
          // The visit in the field app, which every assigned person can open; no link once
          // they are off it or it is cancelled.
          ...(kind === 'unassigned' || kind === 'cancelled'
            ? {}
            : { visitUrl: `${appUrl}/field/visits/${visitId}` }),
        },
      });
    }
    // Customers hear about booked times only, and only once the organization turns it on. They
    // see the job's instructions only when staff marked them shareable (JOB-002).
    if (!settings.customerVisitEmails || !CUSTOMER_VISIT_NOTICES.includes(kind)) return;
    const [customer] = await tx
      .select({ email: customers.email })
      .from(customers)
      .where(and(eq(customers.organizationId, org), eq(customers.id, job.customer.id)));
    await queueNotification(tx, {
      organizationId: org,
      template: 'visit_customer',
      eventType: 'visit.customer_email_requested',
      aggregateType: 'visit',
      aggregateId: visitId,
      recipient: { email: customer?.email ?? null, customerId: job.customer.id },
      customerConsent: true,
      entity: { type: 'job', id: job.id },
      payload: {
        ...base,
        preferencesUrl: emailPreferencesUrl(
          this.config.publicUrl,
          this.config.authSecret,
          org,
          job.customer.id,
        ),
        ...(job.instructionsShareable && job.instructions
          ? { instructions: job.instructions }
          : {}),
      },
    });
  }

  createVisit(tenant: TenantContext, jobId: string, input: CreateVisitInput): Promise<Job> {
    return this.tx(tenant, async (tx) => {
      const job = await this.openJob(tx, tenant, jobId);
      const window = parseWindow(input.startAt, input.endAt);
      const timezone =
        input.timezone ?? (await this.orgDefaults(tx, tenant.organizationId)).timezone;
      const assigneeIds = [...new Set(input.assigneeIds)];
      if (assigneeIds.length > 0 && !tenant.permissions.has('job.assign')) {
        throw new ApiError(
          403,
          'forbidden',
          'Assigning technicians needs the "Assign" permission.',
        );
      }
      for (const [index, userId] of assigneeIds.entries()) {
        await this.assertAssignable(tx, tenant, userId, `body.assigneeIds.${index}`);
      }
      const [visit] = await tx
        .insert(jobVisits)
        .values({
          organizationId: tenant.organizationId,
          jobId,
          status: window ? 'scheduled' : 'unscheduled',
          startAt: window?.start ?? null,
          endAt: window?.end ?? null,
          timezone,
          instructions: input.instructions,
          createdByUserId: tenant.userId,
        })
        .returning({ id: jobVisits.id });
      if (window) {
        await enforceAvailability(tx, tenant, {
          userIds: assigneeIds,
          start: window.start,
          end: window.end,
          visitId: visit!.id,
          override: input.override,
          audit: {
            entityType: 'job',
            entityId: jobId,
            metadata: { customerId: job.customer.id, number: job.number, visitId: visit!.id },
          },
        });
      }
      if (assigneeIds.length > 0) {
        await tx.insert(visitAssignments).values(
          assigneeIds.map((userId) => ({
            organizationId: tenant.organizationId,
            visitId: visit!.id,
            userId,
            assignedByUserId: tenant.userId,
          })),
        );
      }
      await this.audit(
        tx,
        tenant,
        'visit.created',
        { type: 'job', id: jobId, customerId: job.customer.id },
        {
          number: job.number,
          visitId: visit!.id,
          startAt: window?.start.toISOString() ?? null,
          endAt: window?.end.toISOString() ?? null,
          timezone,
          assigneeIds,
        },
      );
      if (window) {
        await this.notifyVisit(tx, tenant, job, visit!.id, 'scheduled', assigneeIds);
      } else if (assigneeIds.length > 0) {
        await this.notifyVisit(tx, tenant, job, visit!.id, 'assigned', assigneeIds);
      }
      await this.syncStatus(tx, tenant, job);
      return this.load(tx, tenant, jobId);
    });
  }

  // ---- Technician suggestions (SCH-007) ------------------------------------------------------

  suggestTechnicians(tenant: TenantContext, visitId: string): Promise<VisitSuggestions> {
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const [visit] = await tx
        .select()
        .from(jobVisits)
        .where(and(eq(jobVisits.organizationId, org), eq(jobVisits.id, visitId)));
      if (!visit) throw visitNotFound();
      const job = await this.load(tx, tenant, visit.jobId);
      if (!visit.startAt || !visit.endAt || !isVisitAssignable(visit.status)) {
        throw new ApiError(
          409,
          'visit_not_scheduled',
          'Suggestions need a booked visit that can still be assigned.',
        );
      }
      const start = visit.startAt;
      const end = visit.endAt;
      const assigned = new Set(await this.activeAssignees(tx, tenant, visitId));
      const people = (
        await tx
          .select({
            userId: memberships.userId,
            name: users.name,
            jobTitle: memberships.jobTitle,
            skills: memberships.skills,
          })
          .from(memberships)
          .innerJoin(users, eq(users.id, memberships.userId))
          .where(and(eq(memberships.organizationId, org), eq(memberships.status, 'active')))
      ).filter((p) => !assigned.has(p.userId));
      const userIds = people.map((p) => p.userId);
      const conflicts = await peopleConflicts(tx, org, {
        userIds,
        start,
        end,
        ignoreVisitId: visitId,
      });

      // The visit's local day, in the visit's own zone.
      const day = instantToWallTime(start.getTime(), visit.timezone).date;
      const nextDay = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000)
        .toISOString()
        .slice(0, 10);
      const dayStart = wallTimeToInstant(day, '00:00', visit.timezone)!;
      const dayEnd = wallTimeToInstant(nextDay, '00:00', visit.timezone)!;
      const booked =
        userIds.length === 0
          ? []
          : await tx
              .select({
                userId: visitAssignments.userId,
                startAt: jobVisits.startAt,
                endAt: jobVisits.endAt,
                latitude: serviceLocations.latitude,
                longitude: serviceLocations.longitude,
              })
              .from(visitAssignments)
              .innerJoin(
                jobVisits,
                and(
                  eq(jobVisits.organizationId, visitAssignments.organizationId),
                  eq(jobVisits.id, visitAssignments.visitId),
                ),
              )
              .innerJoin(
                jobs,
                and(
                  eq(jobs.organizationId, jobVisits.organizationId),
                  eq(jobs.id, jobVisits.jobId),
                ),
              )
              .innerJoin(serviceLocations, eq(serviceLocations.id, jobs.serviceLocationId))
              .where(
                and(
                  eq(visitAssignments.organizationId, org),
                  inArray(visitAssignments.userId, userIds),
                  ne(visitAssignments.status, 'removed'),
                  ne(jobVisits.id, visitId),
                  inArray(jobVisits.status, [...BOOKED_VISIT_STATUSES]),
                  lt(jobVisits.startAt, new Date(dayEnd)),
                  sql`${jobVisits.endAt} > ${new Date(dayStart).toISOString()}`,
                ),
              );
      const [here] = await tx
        .select({ latitude: serviceLocations.latitude, longitude: serviceLocations.longitude })
        .from(serviceLocations)
        .where(
          and(
            eq(serviceLocations.organizationId, org),
            eq(serviceLocations.id, job.serviceLocation.id),
          ),
        );
      const point = (lat: string | null | undefined, lon: string | null | undefined) =>
        lat != null && lon != null ? { latitude: Number(lat), longitude: Number(lon) } : null;
      const destination = point(here?.latitude, here?.longitude);

      const candidates: SuggestionCandidate[] = people.map((p) => {
        const mine = booked.filter((b) => b.userId === p.userId);
        const bookedMinutes = mine.reduce((sum, b) => {
          const from = Math.max(b.startAt!.getTime(), dayStart);
          const to = Math.min(b.endAt!.getTime(), dayEnd);
          return sum + Math.max(0, Math.round((to - from) / 60_000));
        }, 0);
        const previous = mine
          .filter((b) => b.endAt!.getTime() <= start.getTime())
          .sort((a, b) => b.endAt!.getTime() - a.endAt!.getTime())[0];
        const from = point(previous?.latitude, previous?.longitude);
        const personConflicts = conflicts.find((c) => c.userId === p.userId)?.conflicts ?? [];
        return {
          userId: p.userId,
          name: p.name,
          skills: p.skills,
          blocking: personConflicts.filter((c) => c.blocking).length,
          warnings: personConflicts.filter((c) => !c.blocking).length,
          bookedMinutes,
          distanceKm:
            from && destination ? Math.round(haversineKm(from, destination) * 10) / 10 : null,
        };
      });
      const ranked = rankSuggestions(candidates, job.requiredSkills);
      return {
        visitId,
        requiredSkills: job.requiredSkills,
        rules: [
          'Free at the visit time first',
          'Then fewest missing required skills',
          'Then inside working hours',
          'Then least booked that day',
          'Then nearest to their previous visit, where both addresses have coordinates',
        ],
        suggestions: ranked.map((r) => ({
          userId: r.userId,
          name: r.name,
          jobTitle: people.find((p) => p.userId === r.userId)!.jobTitle,
          available: r.available,
          matchedSkills: r.matchedSkills,
          missingSkills: r.missingSkills,
          bookedMinutes: r.bookedMinutes,
          distanceKm: r.distanceKm,
          reasons: r.reasons,
          conflicts: conflicts.find((c) => c.userId === r.userId)?.conflicts ?? [],
        })),
      };
    });
  }

  // ---- Recurring visits (SCH-008) ------------------------------------------------------------

  createVisitSeries(
    tenant: TenantContext,
    jobId: string,
    input: CreateVisitSeriesInput,
  ): Promise<Job> {
    return this.tx(tenant, async (tx) => {
      const job = await this.openJob(tx, tenant, jobId);
      const timezone =
        input.timezone ?? (await this.orgDefaults(tx, tenant.organizationId)).timezone;
      const rule: RecurrenceRule = {
        frequency: input.frequency,
        interval: input.interval,
        weekdays: [...new Set(input.weekdays)].sort((a, b) => a - b),
        startDate: input.startDate,
        end: input.end,
      };
      if (input.startDate < instantToWallTime(Date.now(), timezone).date) {
        throw invalid('body.startDate', 'start_in_past', 'Start today or later');
      }
      const generated = occurrenceDates(rule);
      if (!generated.ok) {
        const [path, message] = {
          invalid_start: ['body.startDate', 'Use a valid date'],
          invalid_interval: ['body.interval', 'Repeat every 1 to 52'],
          invalid_weekdays: ['body.weekdays', 'Choose weekdays 1 (Monday) to 7 (Sunday)'],
          invalid_end: ['body.end', 'Give a valid end'],
          until_before_start: ['body.end.until', 'End on or after the start date'],
          too_many_occurrences: ['body.end', 'A series can have at most 200 visits'],
          no_occurrences: ['body.end', 'No visit falls between the start and the end'],
        }[generated.problem] as [string, string];
        throw invalid(path, generated.problem, message);
      }
      const assigneeIds = [...new Set(input.assigneeIds)];
      if (assigneeIds.length > 0 && !tenant.permissions.has('job.assign')) {
        throw new ApiError(
          403,
          'forbidden',
          'Assigning technicians needs the "Assign" permission.',
        );
      }
      for (const [index, userId] of assigneeIds.entries()) {
        await this.assertAssignable(tx, tenant, userId, `body.assigneeIds.${index}`);
      }
      const [series] = await tx
        .insert(visitSeries)
        .values({
          organizationId: tenant.organizationId,
          jobId,
          frequency: rule.frequency,
          interval: rule.interval,
          weekdays: [...rule.weekdays],
          startDate: rule.startDate,
          startTime: input.startTime,
          durationMinutes: input.durationMinutes,
          timezone,
          endCount: rule.end.type === 'count' ? rule.end.count : null,
          endUntil: rule.end.type === 'until' ? rule.end.until : null,
          instructions: input.instructions,
          createdByUserId: tenant.userId,
        })
        .returning();
      const created = await this.generateOccurrences(tx, tenant, job, series!, generated.dates, {
        assigneeIds,
        override: input.override,
      });
      await this.audit(
        tx,
        tenant,
        'visit_series.created',
        { type: 'job', id: jobId, customerId: job.customer.id },
        {
          number: job.number,
          seriesId: series!.id,
          rule: describeRecurrence(rule),
          startTime: input.startTime,
          durationMinutes: input.durationMinutes,
          timezone,
          visits: created.length,
          assigneeIds,
        },
      );
      // One notice for the first visit; a notice per occurrence would flood inboxes.
      if (created[0] && assigneeIds.length > 0) {
        await this.notifyVisit(tx, tenant, job, created[0], 'scheduled', assigneeIds);
      }
      await this.syncStatus(tx, tenant, job);
      return this.load(tx, tenant, jobId);
    });
  }

  /**
   * Inserts the visits for these occurrence dates. Idempotent: an occurrence that already has
   * a visit (unique on series and date) is skipped, so regenerating never duplicates.
   */
  private async generateOccurrences(
    tx: Transaction,
    tenant: TenantContext,
    job: Job,
    series: SeriesRow,
    dates: string[],
    options: { assigneeIds: string[]; override: CreateVisitSeriesInput['override'] },
  ) {
    const ids: string[] = [];
    for (const date of dates) {
      const window = occurrenceWindow(
        date,
        series.startTime,
        series.durationMinutes,
        series.timezone,
      )!;
      const start = new Date(window.start);
      const end = new Date(window.end);
      const [visit] = await tx
        .insert(jobVisits)
        .values({
          organizationId: tenant.organizationId,
          jobId: job.id,
          status: 'scheduled',
          startAt: start,
          endAt: end,
          timezone: series.timezone,
          instructions: series.instructions,
          seriesId: series.id,
          occurrenceDate: date,
          createdByUserId: tenant.userId,
        })
        .onConflictDoNothing()
        .returning({ id: jobVisits.id });
      if (!visit) continue;
      ids.push(visit.id);
      await enforceAvailability(tx, tenant, {
        userIds: options.assigneeIds,
        start,
        end,
        visitId: visit.id,
        override: options.override,
        audit: {
          entityType: 'job',
          entityId: job.id,
          metadata: { customerId: job.customer.id, number: job.number, visitId: visit.id },
        },
      });
      if (options.assigneeIds.length > 0) {
        await tx.insert(visitAssignments).values(
          options.assigneeIds.map((userId) => ({
            organizationId: tenant.organizationId,
            visitId: visit.id,
            userId,
            assignedByUserId: tenant.userId,
          })),
        );
      }
    }
    return ids;
  }

  private async seriesOf(tx: Transaction, tenant: TenantContext, seriesId: string) {
    const where = and(
      eq(visitSeries.organizationId, tenant.organizationId),
      eq(visitSeries.id, seriesId),
    );
    const [found] = await tx.select({ jobId: visitSeries.jobId }).from(visitSeries).where(where);
    if (!found) {
      throw new ApiError(404, 'visit_series_not_found', 'Recurring visit series not found.');
    }
    const job = await this.openJob(tx, tenant, found.jobId);
    const [series] = await tx.select().from(visitSeries).where(where).for('update');
    return { series: series!, job };
  }

  /** The series' visits still to come that series-wide changes apply to. */
  private async upcomingSeriesVisits(
    tx: Transaction,
    tenant: TenantContext,
    seriesId: string,
    options: { includeDetached: boolean },
  ) {
    return tx
      .select()
      .from(jobVisits)
      .where(
        and(
          eq(jobVisits.organizationId, tenant.organizationId),
          eq(jobVisits.seriesId, seriesId),
          options.includeDetached
            ? inArray(jobVisits.status, ['unscheduled', 'scheduled'])
            : and(eq(jobVisits.status, 'scheduled'), eq(jobVisits.detached, false)),
          or(sql`${jobVisits.startAt} is null`, sql`${jobVisits.startAt} > now()`),
        ),
      )
      .orderBy(asc(jobVisits.startAt))
      .for('update');
  }

  updateVisitSeries(
    tenant: TenantContext,
    seriesId: string,
    input: UpdateVisitSeriesInput,
  ): Promise<Job> {
    return this.tx(tenant, async (tx) => {
      const { series, job } = await this.seriesOf(tx, tenant, seriesId);
      if (series.version !== input.version) throw conflict('series');
      if (series.endedAt) {
        throw new ApiError(409, 'series_ended', 'This series has ended; start a new one.');
      }
      const startTime = input.startTime ?? series.startTime;
      const durationMinutes = input.durationMinutes ?? series.durationMinutes;
      const instructions = input.instructions ?? series.instructions;
      const changed = [
        startTime !== series.startTime && 'startTime',
        durationMinutes !== series.durationMinutes && 'durationMinutes',
        instructions !== series.instructions && 'instructions',
      ].filter((c): c is string => c !== false);
      await tx
        .update(visitSeries)
        .set({ startTime, durationMinutes, instructions, version: sql`${visitSeries.version} + 1` })
        .where(
          and(eq(visitSeries.organizationId, tenant.organizationId), eq(visitSeries.id, seriesId)),
        );
      const targets = await this.upcomingSeriesVisits(tx, tenant, seriesId, {
        includeDetached: false,
      });
      let firstMoved: { id: string; assignees: string[] } | null = null;
      for (const visit of targets) {
        const window = occurrenceWindow(
          visit.occurrenceDate!,
          startTime,
          durationMinutes,
          series.timezone,
        )!;
        const start = new Date(window.start);
        const end = new Date(window.end);
        const moved =
          start.getTime() !== visit.startAt?.getTime() || end.getTime() !== visit.endAt?.getTime();
        if (moved) {
          const assignees = await this.activeAssignees(tx, tenant, visit.id);
          await enforceAvailability(tx, tenant, {
            userIds: assignees,
            start,
            end,
            visitId: visit.id,
            override: input.override,
            audit: {
              entityType: 'job',
              entityId: job.id,
              metadata: { customerId: job.customer.id, number: job.number, visitId: visit.id },
            },
          });
          firstMoved ??= { id: visit.id, assignees };
        }
        if (!moved && visit.instructions === instructions) continue;
        await tx
          .update(jobVisits)
          .set({ startAt: start, endAt: end, instructions, version: sql`${jobVisits.version} + 1` })
          .where(
            and(eq(jobVisits.organizationId, tenant.organizationId), eq(jobVisits.id, visit.id)),
          );
      }
      await this.audit(
        tx,
        tenant,
        'visit_series.updated',
        { type: 'job', id: job.id, customerId: job.customer.id },
        { number: job.number, seriesId, changed, visits: targets.length },
      );
      if (firstMoved) {
        await this.notifyVisit(tx, tenant, job, firstMoved.id, 'rescheduled', firstMoved.assignees);
      }
      return this.load(tx, tenant, job.id);
    });
  }

  endVisitSeries(
    tenant: TenantContext,
    seriesId: string,
    input: EndVisitSeriesInput,
  ): Promise<Job> {
    return this.tx(tenant, async (tx) => {
      const { series, job } = await this.seriesOf(tx, tenant, seriesId);
      if (series.version !== input.version) throw conflict('series');
      if (series.endedAt) {
        throw new ApiError(409, 'series_ended', 'This series has already ended.');
      }
      await tx
        .update(visitSeries)
        .set({ endedAt: sql`now()`, version: sql`${visitSeries.version} + 1` })
        .where(
          and(eq(visitSeries.organizationId, tenant.organizationId), eq(visitSeries.id, seriesId)),
        );
      const targets = await this.upcomingSeriesVisits(tx, tenant, seriesId, {
        includeDetached: true,
      });
      if (targets.length > 0) {
        await tx
          .update(jobVisits)
          .set({
            status: 'cancelled',
            cancelReason: input.reason,
            statusChangedAt: sql`now()`,
            version: sql`${jobVisits.version} + 1`,
          })
          .where(
            and(
              eq(jobVisits.organizationId, tenant.organizationId),
              inArray(
                jobVisits.id,
                targets.map((v) => v.id),
              ),
            ),
          );
      }
      await this.audit(
        tx,
        tenant,
        'visit_series.ended',
        { type: 'job', id: job.id, customerId: job.customer.id },
        { number: job.number, seriesId, reason: input.reason, cancelled: targets.length },
      );
      const next = targets.find((v) => v.startAt);
      if (next) {
        const assignees = await this.activeAssignees(tx, tenant, next.id);
        await this.notifyVisit(tx, tenant, job, next.id, 'cancelled', assignees);
      }
      await this.syncStatus(tx, tenant, job);
      return this.load(tx, tenant, job.id);
    });
  }

  updateVisit(tenant: TenantContext, visitId: string, input: UpdateVisitInput): Promise<Job> {
    return this.tx(tenant, async (tx) => {
      const { visit, job } = await this.visitOf(tx, tenant, visitId);
      if (visit.version !== input.version) throw conflict('visit');
      const changes: Partial<typeof jobVisits.$inferInsert> = {};
      let action: 'visit.rescheduled' | 'visit.unscheduled' | 'visit.updated' = 'visit.updated';
      let notice: VisitNoticeKind | null = null;
      if (input.startAt !== undefined || input.endAt !== undefined) {
        if (input.startAt === undefined || input.endAt === undefined) {
          throw invalid(
            input.startAt === undefined ? 'body.startAt' : 'body.endAt',
            'window_incomplete',
            'Send both the start and the end',
          );
        }
        const window = parseWindow(input.startAt, input.endAt);
        const transition = checkVisitAction(visit.status, window ? 'schedule' : 'unschedule');
        if (!transition.ok && !(window === null && visit.status === 'unscheduled')) {
          throw new ApiError(
            409,
            'visit_not_reschedulable',
            `A ${visit.status.replace('_', ' ')} visit cannot be ${window ? 'rescheduled' : 'unscheduled'}.`,
          );
        }
        changes.startAt = window?.start ?? null;
        changes.endAt = window?.end ?? null;
        const moved =
          window !== null &&
          (window.start.getTime() !== visit.startAt?.getTime() ||
            window.end.getTime() !== visit.endAt?.getTime());
        if (window && moved) {
          await enforceAvailability(tx, tenant, {
            userIds: await this.activeAssignees(tx, tenant, visitId),
            start: window.start,
            end: window.end,
            visitId,
            override: input.override,
            audit: {
              entityType: 'job',
              entityId: job.id,
              metadata: { customerId: job.customer.id, number: job.number, visitId },
            },
          });
        }
        const status: VisitStatus = window ? 'scheduled' : 'unscheduled';
        if (status !== visit.status) {
          changes.status = status;
          changes.statusChangedAt = new Date();
        }
        action = window ? 'visit.rescheduled' : 'visit.unscheduled';
        if (!window) notice = visit.status === 'unscheduled' ? null : 'unscheduled';
        else if (visit.status === 'unscheduled') notice = 'scheduled';
        else if (moved) notice = 'rescheduled';
      } else if (!OPEN_VISIT.includes(visit.status)) {
        throw new ApiError(409, 'visit_closed', `A ${visit.status} visit cannot be changed.`);
      }
      if (input.timezone !== undefined) changes.timezone = input.timezone;
      if (input.instructions !== undefined) changes.instructions = input.instructions;
      // A series visit edited on its own keeps its changes when the series changes (SCH-008).
      if (visit.seriesId && Object.keys(changes).length > 0) changes.detached = true;
      await tx
        .update(jobVisits)
        .set({ ...changes, version: sql`${jobVisits.version} + 1` })
        .where(and(eq(jobVisits.organizationId, tenant.organizationId), eq(jobVisits.id, visitId)));
      await this.audit(
        tx,
        tenant,
        action,
        { type: 'job', id: job.id, customerId: job.customer.id },
        {
          number: job.number,
          visitId,
          ...(action === 'visit.updated'
            ? { changed: Object.keys(changes) }
            : {
                from: {
                  startAt: visit.startAt?.toISOString() ?? null,
                  endAt: visit.endAt?.toISOString() ?? null,
                },
                to: {
                  startAt: changes.startAt?.toISOString() ?? null,
                  endAt: changes.endAt?.toISOString() ?? null,
                },
              }),
        },
      );
      if (notice) {
        const assignees = await this.activeAssignees(tx, tenant, visitId);
        await this.notifyVisit(tx, tenant, job, visitId, notice, assignees);
      }
      await this.syncStatus(tx, tenant, job);
      return this.load(tx, tenant, job.id);
    });
  }

  cancelVisit(tenant: TenantContext, visitId: string, input: CancelVisitInput): Promise<Job> {
    return this.tx(tenant, async (tx) => {
      const { visit, job } = await this.visitOf(tx, tenant, visitId);
      if (visit.version !== input.version) throw conflict('visit');
      if (!checkVisitAction(visit.status, 'cancel').ok) {
        throw new ApiError(
          409,
          'invalid_transition',
          `A ${visit.status.replace('_', ' ')} visit cannot be cancelled.`,
        );
      }
      await tx
        .update(jobVisits)
        .set({
          status: 'cancelled',
          cancelReason: input.reason,
          statusChangedAt: sql`now()`,
          version: sql`${jobVisits.version} + 1`,
        })
        .where(and(eq(jobVisits.organizationId, tenant.organizationId), eq(jobVisits.id, visitId)));
      await this.audit(
        tx,
        tenant,
        'visit.cancelled',
        { type: 'job', id: job.id, customerId: job.customer.id },
        { number: job.number, visitId, from: visit.status, reason: input.reason },
      );
      if (visit.startAt) {
        const assignees = await this.activeAssignees(tx, tenant, visitId);
        await this.notifyVisit(tx, tenant, job, visitId, 'cancelled', assignees);
      }
      await this.syncStatus(tx, tenant, job);
      return this.load(tx, tenant, job.id);
    });
  }

  assign(tenant: TenantContext, visitId: string, input: AssignInput): Promise<Job> {
    const { userId } = input;
    return this.tx(tenant, async (tx) => {
      const { visit, job } = await this.visitOf(tx, tenant, visitId);
      if (!isVisitAssignable(visit.status)) {
        throw new ApiError(409, 'visit_closed', `A ${visit.status} visit cannot be reassigned.`);
      }
      await this.assertAssignable(tx, tenant, userId, 'body.userId');
      if (visit.startAt && visit.endAt && BOOKED_VISIT_STATUSES.includes(visit.status)) {
        await enforceAvailability(tx, tenant, {
          userIds: [userId],
          start: visit.startAt,
          end: visit.endAt,
          visitId,
          override: input.override,
          audit: {
            entityType: 'job',
            entityId: job.id,
            metadata: { customerId: job.customer.id, number: job.number, visitId },
          },
        });
      }
      try {
        await tx.insert(visitAssignments).values({
          organizationId: tenant.organizationId,
          visitId,
          userId,
          assignedByUserId: tenant.userId,
        });
      } catch (error) {
        if (pgErrorOf(error)?.constraint === 'visit_assignments_active_unique') {
          throw new ApiError(409, 'already_assigned', 'This person is already on the visit.');
        }
        throw error;
      }
      await this.audit(
        tx,
        tenant,
        'visit.assigned',
        { type: 'job', id: job.id, customerId: job.customer.id },
        { number: job.number, visitId, userId },
      );
      await this.notifyVisit(tx, tenant, job, visitId, 'assigned', [userId]);
      return this.load(tx, tenant, job.id);
    });
  }

  unassign(tenant: TenantContext, visitId: string, userId: string): Promise<Job> {
    return this.tx(tenant, async (tx) => {
      const { visit, job } = await this.visitOf(tx, tenant, visitId);
      if (!isVisitAssignable(visit.status)) {
        throw new ApiError(409, 'visit_closed', `A ${visit.status} visit cannot be reassigned.`);
      }
      const [removed] = await tx
        .update(visitAssignments)
        .set({ status: 'removed', removedAt: sql`now()` })
        .where(
          and(
            eq(visitAssignments.organizationId, tenant.organizationId),
            eq(visitAssignments.visitId, visitId),
            eq(visitAssignments.userId, userId),
            ne(visitAssignments.status, 'removed'),
          ),
        )
        .returning({ id: visitAssignments.id });
      if (!removed) {
        throw new ApiError(404, 'assignment_not_found', 'This person is not on the visit.');
      }
      await this.audit(
        tx,
        tenant,
        'visit.unassigned',
        { type: 'job', id: job.id, customerId: job.customer.id },
        { number: job.number, visitId, userId },
      );
      await this.notifyVisit(tx, tenant, job, visitId, 'unassigned', [userId]);
      return this.load(tx, tenant, job.id);
    });
  }

  /** TEC-004: office corrections keep the entry and record before and after in the audit log. */
  updateTimeEntry(
    tenant: TenantContext,
    id: string,
    input: UpdateTimeEntryInput,
  ): Promise<TimeEntryDto> {
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const [entry] = await tx
        .select()
        .from(timeEntries)
        .where(and(eq(timeEntries.organizationId, org), eq(timeEntries.id, id)))
        .for('update');
      if (!entry) throw new ApiError(404, 'time_entry_not_found', 'Time entry not found.');
      if (entry.version !== input.version) throw conflict('time entry');
      const startedAt = new Date(input.startedAt);
      const endedAt = input.endedAt === null ? null : new Date(input.endedAt);
      if (endedAt === null && entry.endedAt !== null) {
        throw invalid('body.endedAt', 'cannot_reopen', 'A finished entry needs an end time');
      }
      if (endedAt && endedAt < startedAt) {
        throw invalid('body.endedAt', 'end_before_start', 'End must be after the start');
      }
      if (startedAt.getTime() > Date.now() || (endedAt && endedAt.getTime() > Date.now())) {
        throw invalid('body.startedAt', 'in_future', 'Times cannot be in the future');
      }
      const [updated] = await tx
        .update(timeEntries)
        .set({
          startedAt,
          endedAt,
          editedAt: sql`now()`,
          editedByUserId: tenant.userId,
          version: sql`${timeEntries.version} + 1`,
        })
        .where(and(eq(timeEntries.organizationId, org), eq(timeEntries.id, id)))
        .returning();
      const [visit] = await tx
        .select({ jobId: jobVisits.jobId, number: jobs.number, customerId: jobs.customerId })
        .from(jobVisits)
        .innerJoin(
          jobs,
          and(eq(jobs.organizationId, jobVisits.organizationId), eq(jobs.id, jobVisits.jobId)),
        )
        .where(and(eq(jobVisits.organizationId, org), eq(jobVisits.id, entry.visitId)));
      await this.audit(
        tx,
        tenant,
        'time_entry.edited',
        { type: 'job', id: visit!.jobId, customerId: visit!.customerId },
        {
          number: visit!.number,
          visitId: entry.visitId,
          timeEntryId: id,
          userId: entry.userId,
          kind: entry.kind,
          reason: input.reason,
          from: {
            startedAt: entry.startedAt.toISOString(),
            endedAt: entry.endedAt?.toISOString() ?? null,
          },
          to: { startedAt: startedAt.toISOString(), endedAt: endedAt?.toISOString() ?? null },
        },
      );
      const [user] = await tx
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, entry.userId));
      return presentTimeEntry(updated!, user!.name);
    });
  }
}

const pastTense: Record<JobActionInput['action'], string> = {
  mark_ready: 'marked ready',
  hold: 'put on hold',
  resume: 'resumed',
  cancel: 'cancelled',
};

/** Both or neither; a valid window of at most MAX_VISIT_MINUTES. */
function parseWindow(startAt: string | null, endAt: string | null) {
  if (startAt === null && endAt === null) return null;
  if (startAt === null || endAt === null) {
    throw invalid(
      startAt === null ? 'body.startAt' : 'body.endAt',
      'window_incomplete',
      'Set both the start and the end, or neither',
    );
  }
  const start = new Date(startAt);
  const end = new Date(endAt);
  const problem = checkVisitWindow(start.getTime(), end.getTime());
  if (problem === 'end_before_start') {
    throw invalid('body.endAt', problem, 'End must be after the start');
  }
  if (problem === 'too_long') {
    throw invalid('body.endAt', problem, 'A visit can last at most 14 days; add more visits');
  }
  return { start, end };
}

type Row = {
  job: typeof jobs.$inferSelect;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
  requestNumber: string | null;
  quoteNumber: string | null;
  createdByName: string | null;
  nextVisit: { start_at: string; end_at: string; timezone: string } | null;
  location: { name: string | null; line1: string; city: string };
  customStatus: { name: string | null; archivedAt: Date | null } | null;
};

function summary(row: Row): JobSummary {
  const j = row.job;
  return {
    id: j.id,
    number: j.number,
    title: j.title,
    status: j.status,
    customStatus:
      j.customStatusId && row.customStatus?.name
        ? {
            id: j.customStatusId,
            name: row.customStatus.name,
            archived: row.customStatus.archivedAt !== null,
          }
        : null,
    priority: j.priority,
    customer: {
      id: j.customerId,
      name: row.customerName,
      email: row.customerEmail,
      phone: row.customerPhone,
    },
    serviceLocation: {
      id: j.serviceLocationId,
      label: [row.location.name, row.location.line1, row.location.city].filter(Boolean).join(', '),
    },
    request:
      j.requestId && row.requestNumber ? { id: j.requestId, number: row.requestNumber } : null,
    quote:
      j.quoteId && row.quoteNumber && j.quoteRevision !== null
        ? { id: j.quoteId, number: row.quoteNumber, revision: j.quoteRevision }
        : null,
    nextVisit: row.nextVisit
      ? {
          startAt: new Date(row.nextVisit.start_at).toISOString(),
          endAt: new Date(row.nextVisit.end_at).toISOString(),
          timezone: row.nextVisit.timezone,
        }
      : null,
    currency: j.currency,
    total: fromMinor(j.totalMinor, currencyMinorDigits(j.currency)),
    createdAt: j.createdAt.toISOString(),
    statusChangedAt: j.statusChangedAt.toISOString(),
  };
}

function detail(
  row: Row,
  lines: (typeof jobLineItems.$inferSelect)[],
  visits: Visit[],
  showCost: boolean,
): Omit<Job, 'project' | 'visitSeries'> {
  const j = row.job;
  const digits = currencyMinorDigits(j.currency);
  return {
    ...summary(row),
    description: j.description,
    expectedDurationMinutes: j.expectedDurationMinutes,
    instructions: j.instructions,
    instructionsShareable: j.instructionsShareable,
    signatureRequired: j.signatureRequired,
    requiredSkills: j.requiredSkills,
    statusReason: j.statusReason,
    taxRate: normalizeDecimal(j.taxRate),
    terms: j.terms,
    customFields: j.customFields,
    totals: formatTotals(
      {
        lines: [],
        subtotalMinor: j.subtotalMinor,
        discountMinor: j.discountMinor,
        taxableMinor: 0n,
        taxMinor: j.taxMinor,
        totalMinor: j.totalMinor,
      },
      digits,
    ),
    lines: lines.map((l) => ({
      id: l.id,
      position: l.position,
      catalogItemId: l.catalogItemId,
      itemType: l.itemType,
      name: l.name,
      description: l.description,
      unit: l.unit,
      quantity: normalizeDecimal(l.quantity),
      unitPrice: normalizeDecimal(l.unitPrice),
      ...(showCost ? { unitCost: l.unitCost === null ? null : normalizeDecimal(l.unitCost) } : {}),
      taxTreatment: l.taxTreatment,
      lineTotal: fromMinor(l.lineTotalMinor, digits),
    })),
    visits,
    createdBy:
      j.createdByUserId && row.createdByName
        ? { id: j.createdByUserId, name: row.createdByName }
        : null,
    version: j.version,
    updatedAt: j.updatedAt.toISOString(),
  };
}

type SeriesRow = typeof visitSeries.$inferSelect;

function seriesEnd(s: SeriesRow): VisitSeries['end'] {
  return s.endCount !== null
    ? { type: 'count', count: s.endCount }
    : { type: 'until', until: s.endUntil! };
}

function ruleOf(s: SeriesRow): RecurrenceRule {
  return {
    frequency: s.frequency,
    interval: s.interval,
    weekdays: s.weekdays,
    startDate: s.startDate,
    end: seriesEnd(s),
  };
}
