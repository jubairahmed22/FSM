import type { Metadata } from 'next';
import Link from 'next/link';
import { ShieldAlert } from 'lucide-react';
import type { ProjectSummary } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { mapConfig } from '@/lib/map';
import { secondaryButton } from '@/components/ui';
import { MarkerMap, type MapItem } from '@/components/marker-map';

export const metadata: Metadata = { title: 'Project map' };

type Search = { q?: string };

/** The most projects the map draws; past this it says so and the directory is the way in. */
const LIMIT = 500;

/**
 * VIS-014: active projects pinned at their service locations. It pages through the same
 * directory endpoint the grid uses, so a technician with assigned-only access sees only their
 * projects here too.
 */
export default async function ProjectMapPage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireMe('/app/projects/map');
  const organization = await requireActiveOrganization(me);
  const permissions = new Set(organization.membership.permissions);
  if (!permissions.has('project.read') && !permissions.has('project.read_assigned')) {
    return (
      <>
        <PageHeader title="Project map" />
        <EmptyState
          icon={<ShieldAlert className="size-8" />}
          title="You do not have access to projects"
        >
          Ask an owner or admin if you need to see job photos and files.
        </EmptyState>
      </>
    );
  }
  const search = await searchParams;
  const q = search.q?.trim() ?? '';
  const projects: ProjectSummary[] = [];
  let cursor: string | null = null;
  let failed = false;
  do {
    const query = new URLSearchParams({ limit: '100', state: 'active' });
    if (q) query.set('q', q);
    if (cursor) query.set('cursor', cursor);
    const { body } = await apiGet<{ data: ProjectSummary[]; nextCursor: string | null }>(
      `/projects?${query}`,
      organization.id,
    );
    if (!body) {
      failed = true;
      break;
    }
    projects.push(...body.data);
    cursor = body.nextCursor;
  } while (cursor && projects.length < LIMIT);
  const truncated = Boolean(cursor);
  const items: MapItem[] = projects.flatMap((p) =>
    p.serviceLocation?.coordinates
      ? [
          {
            id: p.id,
            latitude: p.serviceLocation.coordinates.latitude,
            longitude: p.serviceLocation.coordinates.longitude,
            title: p.name,
            detail: [p.customer?.name, p.serviceLocation.label].filter(Boolean).join(' · '),
            href: `/app/projects/${p.id}`,
          },
        ]
      : [],
  );
  const unplaced = projects.filter((p) => !p.serviceLocation?.coordinates);
  const { tilesUrl, attribution } = mapConfig();

  return (
    <>
      <PageHeader
        title="Project map"
        description="Active projects at their service locations. Only locations with a recorded map position are pinned."
        actions={
          <Link href="/app/projects" className={secondaryButton}>
            Back to projects
          </Link>
        }
      />
      <form
        role="search"
        aria-label="Project map"
        action="/app/projects/map"
        className="mb-4 flex flex-wrap items-end gap-3"
      >
        <label className="flex min-w-56 flex-1 flex-col gap-1 text-label font-medium">
          Search
          <input
            type="search"
            name="q"
            defaultValue={q}
            placeholder="Project, job number or customer"
            className="h-10 rounded-md border border-border-strong bg-surface px-3 text-body font-normal"
          />
        </label>
        <button type="submit" className={secondaryButton}>
          Search
        </button>
      </form>
      {failed ? (
        <p role="alert" className="text-body text-danger">
          The projects could not be loaded. The project directory is still available.
        </p>
      ) : projects.length === 0 ? (
        <p className="text-body text-secondary">No active projects match.</p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
          <div className="grid content-start gap-2">
            {items.length ? (
              <MarkerMap
                label="Projects on the map"
                items={items}
                tilesUrl={tilesUrl}
                attribution={attribution}
              />
            ) : (
              <p className="rounded-md border border-border p-4 text-body text-secondary">
                None of these projects has a service location with a map position yet.
              </p>
            )}
            {truncated ? (
              <p className="text-caption text-secondary">
                Showing the first {projects.length} projects. Search to narrow the map.
              </p>
            ) : null}
          </div>
          <section aria-labelledby="project-list">
            <h2 id="project-list" className="mb-2 text-title-sm font-semibold">
              Projects ({projects.length})
            </h2>
            <ul className="grid gap-2">
              {projects.map((p) => (
                <li
                  key={p.id}
                  className="rounded-md border border-border p-3"
                  data-testid="map-project-row"
                >
                  <Link href={`/app/projects/${p.id}`} className="font-medium text-brand underline">
                    {p.name}
                  </Link>
                  {p.customer ? <p className="text-label">{p.customer.name}</p> : null}
                  <p className="text-label text-secondary">
                    {p.serviceLocation?.label ?? 'No service location'}
                  </p>
                  {p.serviceLocation?.coordinates ? null : (
                    <p className="text-caption text-secondary">Not on the map: no position</p>
                  )}
                </li>
              ))}
            </ul>
            {unplaced.length ? (
              <p className="mt-2 text-caption text-secondary">
                {unplaced.length} of {projects.length} projects have no map position.
              </p>
            ) : null}
          </section>
        </div>
      )}
    </>
  );
}
