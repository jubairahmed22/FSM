import Link from 'next/link';
import type { Branch, Member } from '@fsm/contracts';
import { filterControl, primaryButton, textLink } from '@/components/ui';
import type { Search } from '../shared';

/** Filters shared by the dashboard and its drill-down lists (VIS-027). */
export const DOC_KEYS = ['from', 'to', 'branchId', 'projectId', 'userId', 'projectStatus'] as const;

export function docQuery(search: Search, extra: Record<string, string> = {}): URLSearchParams {
  const query = new URLSearchParams();
  for (const key of DOC_KEYS) {
    const value = search[key]?.trim();
    if (value) query.set(key, value);
  }
  for (const [key, value] of Object.entries(extra)) query.set(key, value);
  return query;
}

/** The same filters with the range the API settled on, so a drill-down counts the same rows. */
export function pinnedQuery(search: Search, range: { from: string; to: string }) {
  return docQuery({ ...search, from: range.from, to: range.to });
}

export function DocumentationFilters({
  action,
  search,
  branches,
  members,
}: {
  action: string;
  search: Search;
  branches: Branch[];
  members: Member[];
}) {
  return (
    <form
      action={action}
      aria-label="Documentation filters"
      className="flex flex-wrap items-end gap-3"
    >
      {search.projectId ? <input type="hidden" name="projectId" value={search.projectId} /> : null}
      <label className="flex flex-col gap-1 text-label font-medium">
        From
        <input type="date" name="from" defaultValue={search.from ?? ''} className={filterControl} />
      </label>
      <label className="flex flex-col gap-1 text-label font-medium">
        To
        <input type="date" name="to" defaultValue={search.to ?? ''} className={filterControl} />
      </label>
      {branches.length > 0 ? (
        <label className="flex flex-col gap-1 text-label font-medium">
          Branch
          <select name="branchId" defaultValue={search.branchId ?? ''} className={filterControl}>
            <option value="">Every branch</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {members.length > 0 ? (
        <label className="flex flex-col gap-1 text-label font-medium">
          Person
          <select name="userId" defaultValue={search.userId ?? ''} className={filterControl}>
            <option value="">Everyone</option>
            {members.map((m) => (
              <option key={m.user.id} value={m.user.id}>
                {m.user.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <label className="flex flex-col gap-1 text-label font-medium">
        Project status
        <select
          name="projectStatus"
          defaultValue={search.projectStatus ?? ''}
          className={filterControl}
        >
          <option value="">Active or completed</option>
          <option value="active">Active</option>
          <option value="completed">Completed</option>
        </select>
      </label>
      <button type="submit" className={primaryButton}>
        Apply
      </button>
      <Link href={action} className={`${textLink} self-center`}>
        Clear
      </Link>
      <p className="basis-full text-label text-secondary">
        Leave the dates empty for this month.
        {search.projectId ? (
          <>
            {' '}
            Showing one project.{' '}
            <Link
              href={`${action}?${docQuery({ ...search, projectId: undefined })}`}
              className={textLink}
            >
              Show every project
            </Link>
          </>
        ) : null}
      </p>
    </form>
  );
}
