import Link from 'next/link';
import type { ProjectView } from '@fsm/contracts';

/**
 * VIS-014: projects arranged in columns (status, team, location or group). A project can show in
 * more than one column, e.g. under each technician on its job; each card is the same project.
 */
export function ProjectColumns({ view }: { view: ProjectView | null }) {
  if (!view) {
    return (
      <p role="alert" className="text-danger">
        Projects could not be arranged. Reload to try again.
      </p>
    );
  }
  if (view.columns.length === 0) {
    return <p className="text-body text-secondary">No projects match.</p>;
  }
  return (
    <div className="grid gap-3">
      {view.truncated ? (
        <p className="text-label text-secondary" role="status">
          Only the newest 500 matching projects are arranged. Narrow the search to see the rest.
        </p>
      ) : null}
      <div className="flex gap-4 overflow-x-auto pb-2" data-testid="project-columns">
        {view.columns.map((column) => (
          <section
            key={column.key}
            aria-labelledby={`column-${column.key}`}
            className="flex w-72 shrink-0 flex-col gap-2 rounded-lg border border-border bg-surface-muted p-3"
            data-testid="project-column"
          >
            <h2
              id={`column-${column.key}`}
              className="flex items-baseline justify-between gap-2 text-label font-semibold"
            >
              <span className="truncate">{column.label}</span>
              <span className="text-caption font-normal text-secondary">{column.count}</span>
            </h2>
            {column.count === 0 ? (
              <p className="text-caption text-secondary">Nothing here.</p>
            ) : (
              <ul className="grid gap-2">
                {column.projects.map((p) => (
                  <li key={p.id}>
                    <Link
                      href={`/app/projects/${p.id}`}
                      className="grid gap-0.5 rounded-md border border-border bg-surface p-2 hover:border-brand"
                    >
                      <span className="font-medium text-brand">{p.name}</span>
                      <span className="text-caption text-secondary">
                        {p.customer.name}
                        {p.job ? ` · ${p.job.number}` : ''}
                      </span>
                      <span className="text-caption text-secondary">
                        {p.mediaCount === 1 ? '1 item' : `${p.mediaCount} items`}
                        {p.archivedAt ? ' · archived' : ''}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {column.count > column.projects.length ? (
              <p className="text-caption text-secondary">
                and {column.count - column.projects.length} more
              </p>
            ) : null}
          </section>
        ))}
      </div>
    </div>
  );
}
