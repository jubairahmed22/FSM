import { Inject, Injectable } from '@nestjs/common';
import type {
  AvailabilityBlockDto,
  AvailabilityBlockResult,
  AvailabilityListQuery,
  CancelAvailabilityBlockInput,
  ConflictCheckInput,
  ConflictCheckResult,
  CreateAvailabilityBlockInput,
  DispatchQueue,
  Schedule,
  ScheduleQuery,
  ScheduleVisit,
} from '@fsm/contracts';
import { BOOKED_VISIT_STATUSES, type BusinessDay } from '@fsm/domain';
import {
  and,
  asc,
  availabilityBlocks,
  customers,
  eq,
  gt,
  inArray,
  isNull,
  jobs,
  jobVisits,
  lt,
  memberships,
  ne,
  recordAuditEvent,
  roles,
  serviceLocations,
  sql,
  users,
  visitAssignments,
  withTenant,
  type DatabaseHandle,
  type SQL,
  type Transaction,
} from '@fsm/database';
import { ApiError, RequestValidationError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { DATABASE } from '../../database/database.module.js';
import { busyEntries, lockPeople, organizationCalendar, peopleConflicts } from './availability.js';

const QUEUE_LIMIT = 100;
const OPEN_JOB = ['draft', 'ready', 'scheduled', 'in_progress', 'on_hold'] as const;
const invalid = (path: string, code: string, message: string) =>
  new RequestValidationError([{ path, code, message }]);

/**
 * The dispatcher's view (EPIC-08): calendar ranges, the queue of work that is not yet booked
 * or staffed, conflict checks, and time off and blocks. Visits themselves are created and
 * moved through the job routes, which enforce the same conflict rules.
 */
@Injectable()
export class SchedulingService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  private tx<T>(tenant: TenantContext, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(this.database.db, tenant, fn);
  }

  // ---- Reading -------------------------------------------------------------------------------

  private async visits(tx: Transaction, tenant: TenantContext, where: SQL, limit?: number) {
    const query = tx
      .select({
        visit: jobVisits,
        job: {
          id: jobs.id,
          number: jobs.number,
          title: jobs.title,
          status: jobs.status,
          priority: jobs.priority,
          expectedDurationMinutes: jobs.expectedDurationMinutes,
        },
        customer: { id: customers.id, name: customers.displayName },
        location: {
          name: serviceLocations.name,
          line1: serviceLocations.line1,
          city: serviceLocations.city,
          latitude: serviceLocations.latitude,
          longitude: serviceLocations.longitude,
        },
      })
      .from(jobVisits)
      .innerJoin(
        jobs,
        and(eq(jobs.organizationId, jobVisits.organizationId), eq(jobs.id, jobVisits.jobId)),
      )
      .innerJoin(customers, eq(customers.id, jobs.customerId))
      .innerJoin(serviceLocations, eq(serviceLocations.id, jobs.serviceLocationId))
      .where(and(eq(jobVisits.organizationId, tenant.organizationId), where))
      .orderBy(
        sql`case ${jobs.priority} when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end`,
        sql`${jobVisits.startAt} asc nulls last`,
        asc(jobVisits.id),
      )
      .$dynamic();
    const rows = await (limit ? query.limit(limit) : query);
    const assignments =
      rows.length === 0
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
                eq(visitAssignments.organizationId, tenant.organizationId),
                inArray(
                  visitAssignments.visitId,
                  rows.map((r) => r.visit.id),
                ),
                ne(visitAssignments.status, 'removed'),
              ),
            )
            .orderBy(asc(users.name));
    return rows.map((r): ScheduleVisit => ({
      id: r.visit.id,
      status: r.visit.status,
      startAt: r.visit.startAt?.toISOString() ?? null,
      endAt: r.visit.endAt?.toISOString() ?? null,
      timezone: r.visit.timezone,
      instructions: r.visit.instructions,
      job: r.job,
      customer: r.customer,
      location: [r.location.name, r.location.line1, r.location.city].filter(Boolean).join(', '),
      coordinates:
        r.location.latitude !== null && r.location.longitude !== null
          ? { latitude: Number(r.location.latitude), longitude: Number(r.location.longitude) }
          : null,
      assignments: assignments
        .filter((a) => a.visitId === r.visit.id)
        .map((a) => ({ userId: a.userId, name: a.name, status: a.status })),
      version: r.visit.version,
    }));
  }

  private async blocks(
    tx: Transaction,
    tenant: TenantContext,
    range: { from: Date; to: Date; userId?: string; includeCancelled: boolean },
  ): Promise<AvailabilityBlockDto[]> {
    const rows = await tx
      .select({
        block: availabilityBlocks,
        name: users.name,
        creatorName: sql<
          string | null
        >`(select c.name from users c where c.id = "availability_blocks"."created_by_user_id")`,
      })
      .from(availabilityBlocks)
      .innerJoin(users, eq(users.id, availabilityBlocks.userId))
      .where(
        and(
          eq(availabilityBlocks.organizationId, tenant.organizationId),
          lt(availabilityBlocks.startAt, range.to),
          gt(availabilityBlocks.endAt, range.from),
          range.userId ? eq(availabilityBlocks.userId, range.userId) : undefined,
          range.includeCancelled ? undefined : isNull(availabilityBlocks.cancelledAt),
        ),
      )
      .orderBy(asc(availabilityBlocks.startAt), asc(availabilityBlocks.id));
    return rows.map((r) => presentBlock(r.block, r.name, r.creatorName));
  }

  schedule(tenant: TenantContext, query: ScheduleQuery): Promise<Schedule> {
    const from = new Date(query.from);
    const to = new Date(query.to);
    return this.tx(tenant, async (tx) => {
      const calendar = await organizationCalendar(tx, tenant.organizationId);
      const people = await tx
        .select({
          userId: memberships.userId,
          name: users.name,
          jobTitle: memberships.jobTitle,
          role: roles.name,
          skills: memberships.skills,
          workingHours: memberships.workingHours,
        })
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
      const visits = await this.visits(
        tx,
        tenant,
        and(lt(jobVisits.startAt, to), gt(jobVisits.endAt, from))!,
      );
      return {
        timezone: calendar.timezone,
        from: from.toISOString(),
        to: to.toISOString(),
        people: people.map((p) => ({
          userId: p.userId,
          name: p.name,
          jobTitle: p.jobTitle,
          role: p.role,
          skills: p.skills,
          workingHours: (p.workingHours as BusinessDay[] | null) ?? calendar.businessHours,
          usesOrganizationHours: p.workingHours === null,
        })),
        visits: visits.sort((a, b) => a.startAt!.localeCompare(b.startAt!)),
        blocks: await this.blocks(tx, tenant, { from, to, includeCancelled: false }),
      };
    });
  }

  /** SCH-004: unscheduled, unstaffed and overdue work, most urgent first. */
  queue(tenant: TenantContext): Promise<DispatchQueue> {
    return this.tx(tenant, async (tx) => {
      const openJob = inArray(jobs.status, [...OPEN_JOB]);
      const noAssignee = sql`not exists (select 1 from visit_assignments a
        where a.organization_id = "job_visits"."organization_id" and a.visit_id = "job_visits"."id"
          and a.status <> 'removed')`;
      const where = {
        unscheduled: and(openJob, eq(jobVisits.status, 'unscheduled'))!,
        unassigned: and(
          openJob,
          inArray(jobVisits.status, [...BOOKED_VISIT_STATUSES]),
          noAssignee,
        )!,
        overdue: and(
          openJob,
          inArray(jobVisits.status, ['scheduled', 'dispatched']),
          lt(jobVisits.endAt, sql`now()`),
        )!,
      };
      const count = async (w: SQL) => {
        const [row] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(jobVisits)
          .innerJoin(
            jobs,
            and(eq(jobs.organizationId, jobVisits.organizationId), eq(jobs.id, jobVisits.jobId)),
          )
          .where(and(eq(jobVisits.organizationId, tenant.organizationId), w));
        return row!.n;
      };
      const noOpenVisit = sql`not exists (select 1 from job_visits v
        where v.organization_id = "jobs"."organization_id" and v.job_id = "jobs"."id"
          and v.status in ('unscheduled', 'scheduled', 'dispatched', 'en_route', 'on_site', 'in_progress'))`;
      const jobWhere = and(
        eq(jobs.organizationId, tenant.organizationId),
        inArray(jobs.status, ['draft', 'ready']),
        noOpenVisit,
      );
      const bare = await tx
        .select({
          id: jobs.id,
          number: jobs.number,
          title: jobs.title,
          status: jobs.status,
          priority: jobs.priority,
          customer: { id: customers.id, name: customers.displayName },
          expectedDurationMinutes: jobs.expectedDurationMinutes,
        })
        .from(jobs)
        .innerJoin(customers, eq(customers.id, jobs.customerId))
        .where(jobWhere)
        .orderBy(
          sql`case ${jobs.priority} when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end`,
          asc(jobs.id),
        )
        .limit(QUEUE_LIMIT);
      const [bareCount] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(jobs)
        .where(jobWhere);
      return {
        unscheduled: await this.visits(tx, tenant, where.unscheduled, QUEUE_LIMIT),
        unassigned: await this.visits(tx, tenant, where.unassigned, QUEUE_LIMIT),
        overdue: await this.visits(tx, tenant, where.overdue, QUEUE_LIMIT),
        jobsWithoutVisits: bare,
        counts: {
          unscheduled: await count(where.unscheduled),
          unassigned: await count(where.unassigned),
          overdue: await count(where.overdue),
          jobsWithoutVisits: bareCount!.n,
        },
      };
    });
  }

  check(tenant: TenantContext, input: ConflictCheckInput): Promise<ConflictCheckResult> {
    const start = new Date(input.startAt);
    const end = new Date(input.endAt);
    if (end <= start)
      throw invalid('body.endAt', 'end_before_start', 'End must be after the start');
    return this.tx(tenant, async (tx) => {
      const people = await peopleConflicts(tx, tenant.organizationId, {
        userIds: input.userIds,
        start,
        end,
        ignoreVisitId: input.visitId,
      });
      const unknown = input.userIds.findIndex((id) => !people.some((p) => p.userId === id));
      if (unknown >= 0) {
        throw invalid(`body.userIds.${unknown}`, 'unknown_member', 'Not a member of this team');
      }
      return { people, blocking: people.some((p) => p.conflicts.some((c) => c.blocking)) };
    });
  }

  // ---- Time off and blocks (SCH-005) ---------------------------------------------------------

  listBlocks(tenant: TenantContext, query: AvailabilityListQuery) {
    return this.tx(tenant, async (tx) => ({
      data: await this.blocks(tx, tenant, {
        from: new Date(query.from),
        to: new Date(query.to),
        userId: query.userId,
        includeCancelled: query.includeCancelled,
      }),
    }));
  }

  createBlock(
    tenant: TenantContext,
    input: CreateAvailabilityBlockInput,
  ): Promise<AvailabilityBlockResult> {
    const start = new Date(input.startAt);
    const end = new Date(input.endAt);
    if (end <= start)
      throw invalid('body.endAt', 'end_before_start', 'End must be after the start');
    if (end.getTime() - start.getTime() > 366 * 86_400_000) {
      throw invalid('body.endAt', 'too_long', 'At most a year at a time');
    }
    return this.tx(tenant, async (tx) => {
      const [member] = await tx
        .select({ status: memberships.status, name: users.name })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(
          and(
            eq(memberships.organizationId, tenant.organizationId),
            eq(memberships.userId, input.userId),
          ),
        );
      if (member?.status !== 'active') {
        throw invalid('body.userId', 'invalid_member', 'Choose an active team member');
      }
      // Serialize with bookings, so the clash report is complete.
      await lockPeople(tx, tenant.organizationId, [input.userId]);
      const timezone =
        input.timezone ?? (await organizationCalendar(tx, tenant.organizationId)).timezone;
      const [block] = await tx
        .insert(availabilityBlocks)
        .values({
          organizationId: tenant.organizationId,
          userId: input.userId,
          kind: input.kind,
          title: input.title,
          startAt: start,
          endAt: end,
          timezone,
          createdByUserId: tenant.userId,
        })
        .returning();
      const busy = await busyEntries(tx, tenant.organizationId, [input.userId], start, end);
      const visitIds = (busy.get(input.userId) ?? [])
        .filter((b) => b.kind === 'visit')
        .map((b) => b.id);
      await recordAuditEvent(tx, {
        organizationId: tenant.organizationId,
        actor: { type: 'user', userId: tenant.userId },
        action: 'availability.created',
        entityType: 'availability_block',
        entityId: block!.id,
        request: currentRequestContext(),
        metadata: {
          userId: input.userId,
          name: member.name,
          kind: input.kind,
          title: input.title,
          startAt: start.toISOString(),
          endAt: end.toISOString(),
          clashingVisitIds: visitIds,
        },
      });
      const [creator] = await tx
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, tenant.userId));
      return {
        block: presentBlock(block!, member.name, creator?.name ?? null),
        clashingVisits:
          visitIds.length === 0
            ? []
            : await this.visits(tx, tenant, inArray(jobVisits.id, visitIds)),
      };
    });
  }

  cancelBlock(
    tenant: TenantContext,
    blockId: string,
    input: CancelAvailabilityBlockInput,
  ): Promise<AvailabilityBlockDto> {
    return this.tx(tenant, async (tx) => {
      const [block] = await tx
        .select()
        .from(availabilityBlocks)
        .where(
          and(
            eq(availabilityBlocks.organizationId, tenant.organizationId),
            eq(availabilityBlocks.id, blockId),
          ),
        )
        .for('update');
      if (!block) throw new ApiError(404, 'block_not_found', 'Time off or block not found.');
      if (block.version !== input.version) {
        throw new ApiError(
          409,
          'edit_conflict',
          'Someone else changed this. Reload and try again.',
        );
      }
      if (block.cancelledAt) {
        throw new ApiError(409, 'already_cancelled', 'This has already been cancelled.');
      }
      await tx
        .update(availabilityBlocks)
        .set({
          cancelledAt: sql`now()`,
          cancelledByUserId: tenant.userId,
          version: sql`${availabilityBlocks.version} + 1`,
        })
        .where(
          and(
            eq(availabilityBlocks.organizationId, tenant.organizationId),
            eq(availabilityBlocks.id, blockId),
          ),
        );
      await recordAuditEvent(tx, {
        organizationId: tenant.organizationId,
        actor: { type: 'user', userId: tenant.userId },
        action: 'availability.cancelled',
        entityType: 'availability_block',
        entityId: blockId,
        request: currentRequestContext(),
        metadata: {
          userId: block.userId,
          kind: block.kind,
          title: block.title,
          startAt: block.startAt.toISOString(),
          endAt: block.endAt.toISOString(),
        },
      });
      const [list] = await this.blocks(tx, tenant, {
        from: block.startAt,
        to: block.endAt,
        userId: block.userId,
        includeCancelled: true,
      }).then((all) => all.filter((b) => b.id === blockId));
      return list!;
    });
  }
}

function presentBlock(
  b: typeof availabilityBlocks.$inferSelect,
  name: string,
  creatorName: string | null,
): AvailabilityBlockDto {
  return {
    id: b.id,
    user: { id: b.userId, name },
    kind: b.kind,
    title: b.title,
    startAt: b.startAt.toISOString(),
    endAt: b.endAt.toISOString(),
    timezone: b.timezone,
    cancelled: b.cancelledAt !== null,
    createdBy:
      b.createdByUserId && creatorName ? { id: b.createdByUserId, name: creatorName } : null,
    version: b.version,
  };
}
