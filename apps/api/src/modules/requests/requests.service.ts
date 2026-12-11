import { Inject, Injectable } from '@nestjs/common';
import type {
  ChangeRequestStatusInput,
  CreateRequestInput,
  Request,
  RequestCounts,
  RequestListQuery,
  RequestSummary,
  UpdateRequestInput,
} from '@fsm/contracts';
import {
  checkRequestTransition,
  OPEN_REQUEST_STATUSES,
  REQUEST_STATUSES,
  type RequestStatus,
} from '@fsm/domain';
import {
  allocateDocumentNumber,
  and,
  branches,
  customers,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  memberships,
  notificationMessages,
  or,
  recordAuditEvent,
  requests,
  serviceCategories,
  serviceLocations,
  sql,
  withTenant,
  type DatabaseHandle,
  type SQL,
  type Transaction,
} from '@fsm/database';
import { ApiError, RequestValidationError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { DATABASE } from '../../database/database.module.js';
import { likeEscape } from '../customers/customer-rules.js';

const notFound = () => new ApiError(404, 'request_not_found', 'Request not found.');
const conflict = () =>
  new ApiError(
    409,
    'edit_conflict',
    'Someone else changed this request while you were editing. Reload to see their changes.',
  );
const invalid = (path: string, code: string, message: string) =>
  new RequestValidationError([{ path, code, message }]);

const NEEDS_REASON: readonly RequestStatus[] = ['declined', 'closed'];

/** Requests and lead intake (REQ-001/002). Status rules come from @fsm/domain (PRD 7.1, C-5). */
/** Today in the request's organization timezone. */
const orgToday = sql`(now() at time zone (select o.timezone from organizations o
  where o.id = ${requests.organizationId}))::date`;
const isOpen = inArray(requests.status, [...OPEN_REQUEST_STATUSES]);
/** REQ-005: open, with a follow-up date before today. */
const followUpOverdue = sql<boolean>`coalesce(${isOpen} and ${requests.followUpOn} < ${orgToday}, false)`;
const followUpDue = sql<boolean>`coalesce(${isOpen} and ${requests.followUpOn} <= ${orgToday}, false)`;

@Injectable()
export class RequestsService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  private tx<T>(tenant: TenantContext, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(this.database.db, tenant, fn);
  }

  private audit(
    tx: Transaction,
    tenant: TenantContext,
    action: string,
    request: { id: string; customerId: string },
    metadata: Record<string, unknown> = {},
  ) {
    return recordAuditEvent(tx, {
      organizationId: tenant.organizationId,
      actor: { type: 'user', userId: tenant.userId },
      action,
      entityType: 'request',
      entityId: request.id,
      request: currentRequestContext(),
      // customerId puts the event on the customer's timeline (CRM-003).
      metadata: { customerId: request.customerId, ...metadata },
    });
  }

  private select(tx: Transaction) {
    return tx
      .select({
        request: requests,
        customerName: customers.displayName,
        categoryName: serviceCategories.name,
        followUpOverdue,
        assigneeName: sql<
          string | null
        >`(select u.name from users u where u.id = "requests"."assignee_user_id")`,
        createdByName: sql<
          string | null
        >`(select u.name from users u where u.id = "requests"."created_by_user_id")`,
        location: {
          id: serviceLocations.id,
          name: serviceLocations.name,
          line1: serviceLocations.line1,
          city: serviceLocations.city,
          accessInstructions: serviceLocations.accessInstructions,
        },
      })
      .from(requests)
      .innerJoin(customers, eq(customers.id, requests.customerId))
      .leftJoin(serviceCategories, eq(serviceCategories.id, requests.serviceCategoryId))
      .leftJoin(serviceLocations, eq(serviceLocations.id, requests.serviceLocationId))
      .$dynamic();
  }

  // ---- Reading -------------------------------------------------------------------------------

  list(tenant: TenantContext, query: RequestListQuery) {
    return this.tx(tenant, async (tx) => {
      const conditions: (SQL | undefined)[] = [eq(requests.organizationId, tenant.organizationId)];
      if (query.status === 'open')
        conditions.push(inArray(requests.status, [...OPEN_REQUEST_STATUSES]));
      else if (query.status !== 'all') conditions.push(eq(requests.status, query.status));
      if (query.assignee === 'me') conditions.push(eq(requests.assigneeUserId, tenant.userId));
      else if (query.assignee === 'unassigned') conditions.push(isNull(requests.assigneeUserId));
      else if (query.assignee) conditions.push(eq(requests.assigneeUserId, query.assignee));
      if (query.customerId) conditions.push(eq(requests.customerId, query.customerId));
      if (query.source) conditions.push(eq(requests.source, query.source));
      if (query.followUp === 'overdue') conditions.push(followUpOverdue);
      else if (query.followUp === 'due') conditions.push(followUpDue);
      if (query.q) {
        const pattern = `%${likeEscape(query.q)}%`;
        conditions.push(
          or(
            sql`${requests.number} ilike ${pattern}`,
            sql`${requests.title} ilike ${pattern}`,
            sql`${customers.displayName} ilike ${pattern}`,
          ),
        );
      }
      if (query.cursor) {
        if (!/^[0-9a-f-]{36}$/.test(query.cursor)) {
          throw invalid('query.cursor', 'invalid_cursor', 'Invalid cursor');
        }
        // UUIDv7 ids sort by creation time.
        conditions.push(lt(requests.id, query.cursor));
      }
      const rows = await this.select(tx)
        .where(and(...conditions))
        .orderBy(desc(requests.id))
        .limit(query.limit + 1);
      const page = rows.slice(0, query.limit);
      return {
        data: page.map((r) => summary(r)),
        nextCursor: rows.length > query.limit ? page.at(-1)!.request.id : null,
      };
    });
  }

  counts(tenant: TenantContext): Promise<RequestCounts> {
    return this.tx(tenant, async (tx) => {
      const rows = await tx
        .select({
          status: requests.status,
          count: sql<number>`count(*)::int`,
          unassigned: sql<number>`count(*) filter (where ${requests.assigneeUserId} is null)::int`,
        })
        .from(requests)
        .where(eq(requests.organizationId, tenant.organizationId))
        .groupBy(requests.status);
      const byStatus = Object.fromEntries(REQUEST_STATUSES.map((s) => [s, 0])) as Record<
        RequestStatus,
        number
      >;
      let open = 0;
      let unassignedOpen = 0;
      for (const row of rows) {
        byStatus[row.status] = row.count;
        if (OPEN_REQUEST_STATUSES.includes(row.status)) {
          open += row.count;
          unassignedOpen += row.unassigned;
        }
      }
      const [followUps] = await tx
        .select({
          due: sql<number>`count(*) filter (where ${followUpDue})::int`,
          overdue: sql<number>`count(*) filter (where ${followUpOverdue})::int`,
        })
        .from(requests)
        .where(
          and(eq(requests.organizationId, tenant.organizationId), isNotNull(requests.followUpOn)),
        );
      return {
        byStatus,
        open,
        unassignedOpen,
        followUpsDue: followUps!.due,
        followUpsOverdue: followUps!.overdue,
      };
    });
  }

  private async load(tx: Transaction, tenant: TenantContext, id: string): Promise<Request> {
    const [row] = await this.select(tx).where(
      and(eq(requests.organizationId, tenant.organizationId), eq(requests.id, id)),
    );
    if (!row) throw notFound();
    const [ack] = await tx
      .select({
        status: notificationMessages.status,
        suppressReason: notificationMessages.suppressReason,
        sentAt: notificationMessages.sentAt,
        createdAt: notificationMessages.createdAt,
      })
      .from(notificationMessages)
      .where(
        and(
          eq(notificationMessages.organizationId, tenant.organizationId),
          eq(notificationMessages.entityType, 'request'),
          eq(notificationMessages.entityId, id),
          eq(notificationMessages.template, 'request_acknowledgement'),
        ),
      )
      .orderBy(desc(notificationMessages.createdAt))
      .limit(1);
    return {
      ...detail(row),
      acknowledgement: ack
        ? {
            status: ack.status,
            suppressReason: ack.suppressReason,
            sentAt: ack.sentAt?.toISOString() ?? null,
            queuedAt: ack.createdAt.toISOString(),
          }
        : null,
    };
  }

  get(tenant: TenantContext, id: string) {
    return this.tx(tenant, (tx) => this.load(tx, tenant, id));
  }

  // ---- Writing -------------------------------------------------------------------------------

  /** Cross-record rules the foreign keys cannot express. */
  private async validateReferences(
    tx: Transaction,
    tenant: TenantContext,
    customerId: string,
    refs: {
      serviceLocationId?: string | null;
      serviceCategoryId?: string | null;
      assigneeUserId?: string | null;
    },
    isNew: boolean,
  ) {
    if (isNew) {
      const [customer] = await tx
        .select({ status: customers.status })
        .from(customers)
        .where(
          and(eq(customers.organizationId, tenant.organizationId), eq(customers.id, customerId)),
        );
      if (!customer) throw invalid('body.customerId', 'invalid_customer', 'Choose a customer');
      if (customer.status !== 'active') {
        throw invalid('body.customerId', 'customer_archived', 'This customer is archived');
      }
    }
    if (refs.serviceLocationId) {
      const [location] = await tx
        .select({ customerId: serviceLocations.customerId, status: serviceLocations.status })
        .from(serviceLocations)
        .where(
          and(
            eq(serviceLocations.organizationId, tenant.organizationId),
            eq(serviceLocations.id, refs.serviceLocationId),
          ),
        );
      if (!location || location.customerId !== customerId || location.status !== 'active') {
        throw invalid(
          'body.serviceLocationId',
          'invalid_location',
          "Choose one of this customer's active locations",
        );
      }
    }
    if (refs.serviceCategoryId) {
      const [category] = await tx
        .select({ status: serviceCategories.status })
        .from(serviceCategories)
        .where(
          and(
            eq(serviceCategories.organizationId, tenant.organizationId),
            eq(serviceCategories.id, refs.serviceCategoryId),
          ),
        );
      if (!category || category.status !== 'active') {
        throw invalid('body.serviceCategoryId', 'invalid_category', 'Choose an active category');
      }
    }
    if (refs.assigneeUserId) {
      const [member] = await tx
        .select({ status: memberships.status })
        .from(memberships)
        .where(
          and(
            eq(memberships.organizationId, tenant.organizationId),
            eq(memberships.userId, refs.assigneeUserId),
          ),
        );
      if (!member || member.status !== 'active') {
        throw invalid('body.assigneeUserId', 'invalid_assignee', 'Choose an active team member');
      }
    }
  }

  create(tenant: TenantContext, input: CreateRequestInput): Promise<Request> {
    return this.tx(tenant, async (tx) => {
      await this.validateReferences(tx, tenant, input.customerId, input, true);
      const [branch] = await tx
        .select({ id: branches.id })
        .from(branches)
        .where(
          and(eq(branches.organizationId, tenant.organizationId), eq(branches.isDefault, true)),
        );
      const number = await allocateDocumentNumber(tx, tenant.organizationId, 'request');
      const [row] = await tx
        .insert(requests)
        .values({
          ...input,
          organizationId: tenant.organizationId,
          branchId: branch!.id,
          number,
          createdByUserId: tenant.userId,
        })
        .returning({ id: requests.id });
      await this.audit(
        tx,
        tenant,
        'request.created',
        { id: row!.id, customerId: input.customerId },
        { number, source: input.source, followUpOn: input.followUpOn },
      );
      return this.load(tx, tenant, row!.id);
    });
  }

  update(tenant: TenantContext, id: string, input: UpdateRequestInput): Promise<Request> {
    return this.tx(tenant, async (tx) => {
      const before = await this.load(tx, tenant, id);
      if (before.status === 'converted') {
        throw new ApiError(409, 'request_converted', 'Converted requests can no longer be edited.');
      }
      const { version, ...changes } = input;
      await this.validateReferences(tx, tenant, before.customer.id, changes, false);
      const [row] = await tx
        .update(requests)
        .set({ ...changes, version: sql`${requests.version} + 1` })
        .where(
          and(
            eq(requests.organizationId, tenant.organizationId),
            eq(requests.id, id),
            eq(requests.version, version),
          ),
        )
        .returning({ id: requests.id });
      if (!row) throw conflict();
      const assigneeChanged =
        'assigneeUserId' in changes && changes.assigneeUserId !== (before.assignee?.id ?? null);
      await this.audit(
        tx,
        tenant,
        assigneeChanged ? 'request.assigned' : 'request.updated',
        { id, customerId: before.customer.id },
        {
          number: before.number,
          changed: Object.keys(changes),
          ...(assigneeChanged ? { assigneeUserId: changes.assigneeUserId } : {}),
        },
      );
      return this.load(tx, tenant, id);
    });
  }

  changeStatus(
    tenant: TenantContext,
    id: string,
    input: ChangeRequestStatusInput,
  ): Promise<Request> {
    return this.tx(tenant, async (tx) => {
      const before = await this.load(tx, tenant, id);
      if (before.version !== input.version) throw conflict();
      const check = checkRequestTransition(before.status, input.status);
      if (!check.ok) {
        const message =
          check.reason === 'conversion_only'
            ? 'Requests become quoted or converted by creating a quote or job from them.'
            : check.reason === 'terminal'
              ? 'Converted requests cannot change status.'
              : `A ${before.status} request cannot move to ${input.status}.`;
        throw new ApiError(409, 'invalid_transition', message, { reason: check.reason });
      }
      if (check.reopen && !tenant.permissions.has('request.reopen')) {
        throw new ApiError(
          403,
          'forbidden',
          'Reopening a declined or closed request needs the "Reopen requests" permission.',
        );
      }
      if ((check.reopen || NEEDS_REASON.includes(input.status)) && !input.reason) {
        throw invalid('body.reason', 'reason_required', 'Give a reason');
      }
      await tx
        .update(requests)
        .set({
          status: input.status,
          statusChangedAt: sql`now()`,
          version: sql`${requests.version} + 1`,
        })
        .where(and(eq(requests.organizationId, tenant.organizationId), eq(requests.id, id)));
      await this.audit(
        tx,
        tenant,
        check.reopen ? 'request.reopened' : 'request.status_changed',
        { id, customerId: before.customer.id },
        {
          number: before.number,
          from: before.status,
          to: input.status,
          ...(input.reason ? { reason: input.reason } : {}),
        },
      );
      return this.load(tx, tenant, id);
    });
  }
}

type Row = {
  request: typeof requests.$inferSelect;
  customerName: string;
  categoryName: string | null;
  assigneeName: string | null;
  createdByName: string | null;
  followUpOverdue: boolean;
  location: {
    id: string;
    name: string | null;
    line1: string;
    city: string;
    accessInstructions: string;
  } | null;
};

function summary({
  request: r,
  customerName,
  categoryName,
  assigneeName,
  followUpOverdue: overdue,
}: Row): RequestSummary {
  return {
    id: r.id,
    number: r.number,
    title: r.title,
    status: r.status,
    source: r.source,
    customer: { id: r.customerId, name: customerName },
    serviceCategory:
      r.serviceCategoryId && categoryName ? { id: r.serviceCategoryId, name: categoryName } : null,
    assignee:
      r.assigneeUserId && assigneeName ? { id: r.assigneeUserId, name: assigneeName } : null,
    preferredDate: r.preferredDate,
    preferredWindow: r.preferredWindow,
    followUpOn: r.followUpOn,
    followUpOverdue: overdue,
    createdAt: r.createdAt.toISOString(),
    statusChangedAt: r.statusChangedAt.toISOString(),
  };
}

function detail(row: Row): Omit<Request, 'acknowledgement'> {
  const r = row.request;
  return {
    ...summary(row),
    description: r.description,
    serviceLocation: row.location?.id
      ? {
          id: row.location.id,
          label: [row.location.name, row.location.line1, row.location.city]
            .filter(Boolean)
            .join(', '),
          accessInstructions: row.location.accessInstructions,
        }
      : null,
    createdBy:
      r.createdByUserId && row.createdByName
        ? { id: r.createdByUserId, name: row.createdByName }
        : null,
    version: r.version,
    updatedAt: r.updatedAt.toISOString(),
  };
}
