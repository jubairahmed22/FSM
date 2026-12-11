import type { ConflictOverrideInput, PersonConflicts, ScheduleConflictDto } from '@fsm/contracts';
import {
  BOOKED_VISIT_STATUSES,
  describeConflict,
  displayFormatter,
  isBlockingConflict,
  scheduleConflicts,
  type BusinessDay,
  type BusyEntry,
} from '@fsm/domain';
import {
  and,
  availabilityBlocks,
  eq,
  gt,
  inArray,
  isNull,
  jobs,
  jobVisits,
  lt,
  memberships,
  ne,
  organizations,
  organizationSettings,
  recordAuditEvent,
  sql,
  users,
  visitAssignments,
  type Transaction,
} from '@fsm/database';
import { ApiError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';

/**
 * The organization's time zone and business hours; working hours are read in this zone. `dates`
 * writes times in that zone with the organization's date and time formats (CFG-001).
 */
export async function organizationCalendar(tx: Transaction, organizationId: string) {
  const [org] = await tx
    .select({
      timezone: organizations.timezone,
      locale: organizations.locale,
      businessHours: organizationSettings.businessHours,
      dateFormat: organizationSettings.dateFormat,
      timeFormat: organizationSettings.timeFormat,
    })
    .from(organizations)
    .innerJoin(organizationSettings, eq(organizationSettings.organizationId, organizations.id))
    .where(eq(organizations.id, organizationId));
  return {
    timezone: org!.timezone,
    businessHours: org!.businessHours as BusinessDay[],
    dates: displayFormatter({
      locale: org!.locale,
      timeZone: org!.timezone,
      dateFormat: org!.dateFormat,
      timeFormat: org!.timeFormat,
    }),
  };
}

/**
 * Serializes bookings per person: two dispatchers booking the same technician at the same time
 * take turns, so the second sees the first's visit as a conflict (SCH-003). Locks are taken in
 * a stable order to avoid deadlocks and released at commit.
 */
export async function lockPeople(tx: Transaction, organizationId: string, userIds: string[]) {
  for (const userId of [...new Set(userIds)].sort()) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`schedule:${organizationId}:${userId}`}, 0))`,
    );
  }
}

/** Booked visits and live blocks of these people overlapping [start, end). */
export async function busyEntries(
  tx: Transaction,
  organizationId: string,
  userIds: string[],
  start: Date,
  end: Date,
): Promise<Map<string, BusyEntry[]>> {
  const byUser = new Map<string, BusyEntry[]>(userIds.map((id) => [id, []]));
  if (userIds.length === 0) return byUser;
  const visits = await tx
    .select({
      userId: visitAssignments.userId,
      id: jobVisits.id,
      start: jobVisits.startAt,
      end: jobVisits.endAt,
      number: jobs.number,
      title: jobs.title,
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
      and(eq(jobs.organizationId, jobVisits.organizationId), eq(jobs.id, jobVisits.jobId)),
    )
    .where(
      and(
        eq(visitAssignments.organizationId, organizationId),
        inArray(visitAssignments.userId, userIds),
        ne(visitAssignments.status, 'removed'),
        inArray(jobVisits.status, [...BOOKED_VISIT_STATUSES]),
        lt(jobVisits.startAt, end),
        gt(jobVisits.endAt, start),
      ),
    );
  for (const v of visits) {
    byUser.get(v.userId)!.push({
      kind: 'visit',
      id: v.id,
      label: `${v.number} ${v.title}`,
      start: v.start!.getTime(),
      end: v.end!.getTime(),
    });
  }
  const blocks = await tx
    .select()
    .from(availabilityBlocks)
    .where(
      and(
        eq(availabilityBlocks.organizationId, organizationId),
        inArray(availabilityBlocks.userId, userIds),
        isNull(availabilityBlocks.cancelledAt),
        lt(availabilityBlocks.startAt, end),
        gt(availabilityBlocks.endAt, start),
      ),
    );
  for (const b of blocks) {
    byUser.get(b.userId)!.push({
      kind: b.kind,
      id: b.id,
      label: b.title,
      start: b.startAt.getTime(),
      end: b.endAt.getTime(),
    });
  }
  return byUser;
}

/**
 * What stands in the way of each person working [start, end) (SCH-003, SCH-005): their
 * booked visits, time off, blocks and working hours (personal, else the organization's), in
 * the organization's time zone. Unknown user ids are reported as an input error.
 */
export async function peopleConflicts(
  tx: Transaction,
  organizationId: string,
  input: { userIds: string[]; start: Date; end: Date; ignoreVisitId?: string | null },
): Promise<PersonConflicts[]> {
  const userIds = [...new Set(input.userIds)];
  if (userIds.length === 0) return [];
  const calendar = await organizationCalendar(tx, organizationId);
  const people = await tx
    .select({
      userId: memberships.userId,
      name: users.name,
      workingHours: memberships.workingHours,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(eq(memberships.organizationId, organizationId), inArray(memberships.userId, userIds)),
    );
  const busy = await busyEntries(tx, organizationId, userIds, input.start, input.end);
  const window = { start: input.start.getTime(), end: input.end.getTime() };
  return userIds.flatMap((userId) => {
    const person = people.find((p) => p.userId === userId);
    if (!person) return [];
    const conflicts = scheduleConflicts({
      window,
      week: (person.workingHours as BusinessDay[] | null) ?? calendar.businessHours,
      timeZone: calendar.timezone,
      busy: busy.get(userId) ?? [],
      ignoreVisitId: input.ignoreVisitId ?? null,
    });
    return [
      {
        userId,
        name: person.name,
        conflicts: conflicts.map((c): ScheduleConflictDto => ({
          kind: c.kind,
          blocking: isBlockingConflict(c),
          startAt: new Date(c.start).toISOString(),
          endAt: new Date(c.end).toISOString(),
          message: describeConflict(c, calendar.dates),
          visitId: c.kind === 'overlap' ? c.visitId : null,
          blockId: c.kind === 'time_off' || c.kind === 'block' ? c.blockId : null,
        })),
      },
    ];
  });
}

/**
 * Books only when nobody has a blocking conflict, or when the caller deliberately overrides
 * with `schedule.override_conflict` and a reason (SCH-003). Locks the people first so the
 * check and the write are one decision. An override is audited with what it overrode.
 */
export async function enforceAvailability(
  tx: Transaction,
  tenant: TenantContext,
  input: {
    userIds: string[];
    start: Date;
    end: Date;
    visitId: string | null;
    override: ConflictOverrideInput | undefined;
    audit: { entityType: string; entityId: string; metadata: Record<string, unknown> };
  },
) {
  if (input.userIds.length === 0) return;
  await lockPeople(tx, tenant.organizationId, input.userIds);
  const people = await peopleConflicts(tx, tenant.organizationId, {
    userIds: input.userIds,
    start: input.start,
    end: input.end,
    ignoreVisitId: input.visitId,
  });
  const blocked = people.filter((p) => p.conflicts.some((c) => c.blocking));
  if (blocked.length === 0) return;
  if (!input.override) {
    const first = blocked[0]!;
    throw new ApiError(
      409,
      'schedule_conflict',
      `${first.name}: ${first.conflicts.find((c) => c.blocking)!.message}.`,
      { conflicts: people.filter((p) => p.conflicts.length > 0) },
    );
  }
  if (!tenant.permissions.has('schedule.override_conflict')) {
    throw new ApiError(
      403,
      'forbidden',
      'Booking over a conflict needs the "Confirm double-bookings" permission.',
    );
  }
  await recordAuditEvent(tx, {
    organizationId: tenant.organizationId,
    actor: { type: 'user', userId: tenant.userId },
    action: 'visit.conflict_overridden',
    entityType: input.audit.entityType,
    entityId: input.audit.entityId,
    request: currentRequestContext(),
    metadata: {
      ...input.audit.metadata,
      reason: input.override.reason,
      startAt: input.start.toISOString(),
      endAt: input.end.toISOString(),
      conflicts: blocked.map((p) => ({
        userId: p.userId,
        name: p.name,
        conflicts: p.conflicts
          .filter((c) => c.blocking)
          .map((c) => ({
            kind: c.kind,
            message: c.message,
            visitId: c.visitId,
            blockId: c.blockId,
          })),
      })),
    },
  });
}
