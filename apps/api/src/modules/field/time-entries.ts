import type { TimeEntryDto } from '@fsm/contracts';
import {
  and,
  asc,
  eq,
  inArray,
  timeEntries,
  users,
  type TimeEntry,
  type Transaction,
} from '@fsm/database';

export function presentTimeEntry(e: TimeEntry, name: string): TimeEntryDto {
  return {
    id: e.id,
    user: { id: e.userId, name },
    kind: e.kind,
    startedAt: e.startedAt.toISOString(),
    endedAt: e.endedAt?.toISOString() ?? null,
    source: e.source,
    edited: e.editedAt !== null,
    version: e.version,
  };
}

/** Time entries of these visits, oldest first, grouped by visit (TEC-004). */
export async function timeEntriesByVisit(
  tx: Transaction,
  organizationId: string,
  visitIds: string[],
): Promise<Map<string, TimeEntryDto[]>> {
  const byVisit = new Map<string, TimeEntryDto[]>(visitIds.map((id) => [id, []]));
  if (visitIds.length === 0) return byVisit;
  const rows = await tx
    .select({ entry: timeEntries, name: users.name })
    .from(timeEntries)
    .innerJoin(users, eq(users.id, timeEntries.userId))
    .where(
      and(eq(timeEntries.organizationId, organizationId), inArray(timeEntries.visitId, visitIds)),
    )
    .orderBy(asc(timeEntries.startedAt), asc(timeEntries.id));
  for (const r of rows) byVisit.get(r.entry.visitId)!.push(presentTimeEntry(r.entry, r.name));
  return byVisit;
}
