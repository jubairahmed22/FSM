import type { Metadata } from 'next';
import Link from 'next/link';
import {
  Camera,
  Columns3,
  FolderKanban,
  Images,
  Map as MapIcon,
  Plus,
  ShieldAlert,
} from 'lucide-react';
import type { MediaTagSummary, ProjectGroup, ProjectSummary, ProjectView } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { primaryButton, secondaryButton, textLink } from '@/components/ui';
import { formatterFor } from '@/lib/format';
import { ProjectColumns } from './project-columns';

export const metadata: Metadata = { title: 'Projects' };

type Search = {
  q?: string;
  state?: string;
  cursor?: string;
  customerId?: string;
  label?: string;
  groupId?: string;
  view?: string;
};

/** VIS-014: the directory as a grid, or arranged in columns by one attribute. */
const VIEWS = [
  ['', 'Grid'],
  ['status', 'By status'],
  ['team', 'By team'],
  ['location', 'By location'],
  ['group', 'By group'],
] as const;
type ViewKey = Exclude<(typeof VIEWS)[number][0], ''>;
const isView = (v: string | undefined): v is ViewKey =>
  VIEWS.some(([key]) => key !== '' && key === v);

const STATES = [
  ['active', 'Active'],
  ['archived', 'Archived'],
  ['all', 'All'],
] as const;

function href(search: Search, extra: Partial<Search>) {
  const params = new URLSearchParams();
  for (const key of ['q', 'state', 'cursor', 'customerId', 'label', 'groupId', 'view'] as const) {
    const value = key in extra ? extra[key] : search[key];
    if (value) params.set(key, value);
  }
  const q = params.toString();
  return `/app/projects${q ? `?${q}` : ''}`;
}

/** PRD v1.1 C.4: the directory of Work Projects, one per job plus standalone site records. */
export default async function ProjectsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireMe('/app/projects');
  const organization = await requireActiveOrganization(me);
  const permissions = new Set(organization.membership.permissions);
  const assignedOnly = !permissions.has('project.read');
  if (assignedOnly && !permissions.has('project.read_assigned')) {
    return (
      <>
        <PageHeader title="Projects" />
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
  const state = search.state ?? 'active';
  const query = new URLSearchParams({ limit: '24', state });
  for (const key of ['q', 'cursor', 'customerId', 'label', 'groupId'] as const) {
    if (search[key]) query.set(key, search[key]!);
  }
  const view = isView(search.view) ? search.view : null;
  const viewQuery = new URLSearchParams({ by: view ?? 'status', state });
  for (const key of ['q', 'label', 'groupId'] as const) {
    if (search[key]) viewQuery.set(key, search[key]!);
  }
  const [list, labels, groups, arranged] = await Promise.all([
    view
      ? Promise.resolve({ body: null })
      : apiGet<{ data: ProjectSummary[]; nextCursor: string | null }>(
          `/projects?${query}`,
          organization.id,
        ),
    apiGet<{ data: MediaTagSummary[] }>('/project-labels', organization.id),
    apiGet<{ data: ProjectGroup[] }>('/project-groups', organization.id),
    view
      ? apiGet<ProjectView>(`/project-views?${viewQuery}`, organization.id)
      : Promise.resolve({ body: null }),
  ]);
  const group = search.groupId ? groups.body?.data.find((g) => g.id === search.groupId) : null;
  const date = formatterFor(organization);

  return (
    <>
      <PageHeader
        title="Projects"
        description={
          assignedOnly
            ? 'Photos, videos and files for the jobs you are assigned to.'
            : 'Photos, videos and files for every job and site.'
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Link href="/app/projects/map" className={secondaryButton}>
              <MapIcon aria-hidden="true" className="size-4" />
              Map
            </Link>
            <Link href="/app/projects/boards" className={secondaryButton}>
              <Columns3 aria-hidden="true" className="size-4" />
              Boards
            </Link>
            <Link href="/app/projects/groups" className={secondaryButton}>
              <FolderKanban aria-hidden="true" className="size-4" />
              Groups
            </Link>
            {permissions.has('project.manage') ? (
              <Link href="/app/projects/new" className={primaryButton}>
                <Plus aria-hidden="true" className="size-4" />
                New project
              </Link>
            ) : null}
          </div>
        }
      />
      <nav aria-label="Project state" className="mb-4">
        <ul className="flex gap-1 border-b border-border">
          {STATES.map(([key, label]) => (
            <li key={key}>
              <Link
                href={href(search, {
                  state: key === 'active' ? undefined : key,
                  cursor: undefined,
                })}
                aria-current={state === key ? 'page' : undefined}
                className="-mb-px inline-flex h-10 items-center border-b-2 border-transparent px-3 text-label font-medium text-secondary hover:text-primary aria-[current=page]:border-brand aria-[current=page]:text-primary"
              >
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <form
        role="search"
        aria-label="Projects"
        action="/app/projects"
        className="mb-4 flex flex-wrap items-end gap-3"
      >
        {state !== 'active' ? <input type="hidden" name="state" value={state} /> : null}
        {view ? <input type="hidden" name="view" value={view} /> : null}
        <label className="flex min-w-56 flex-1 flex-col gap-1 text-label font-medium">
          Search
          <input
            type="search"
            name="q"
            defaultValue={search.q}
            placeholder="Project, job number or customer"
            className="h-10 rounded-md border border-border-strong bg-surface px-3 text-body font-normal"
          />
        </label>
        {labels.body && (labels.body.data.length > 0 || search.label) ? (
          <label className="flex flex-col gap-1 text-label font-medium">
            Label
            <select
              name="label"
              defaultValue={search.label ?? ''}
              className="h-10 rounded-md border border-border-strong bg-surface px-2 text-body font-normal"
            >
              <option value="">Any</option>
              {labels.body.data.map((l) => (
                <option key={l.id} value={l.name}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {groups.body && groups.body.data.length > 0 ? (
          <label className="flex flex-col gap-1 text-label font-medium">
            Group
            <select
              name="groupId"
              defaultValue={search.groupId ?? ''}
              className="h-10 rounded-md border border-border-strong bg-surface px-2 text-body font-normal"
            >
              <option value="">Any</option>
              {groups.body.data.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <button type="submit" className={secondaryButton}>
          Search
        </button>
        {search.q || search.customerId || search.label || search.groupId ? (
          <Link
            href={href({ state: search.state, view: search.view }, {})}
            className={`h-10 content-center ${textLink}`}
          >
            Clear filters
          </Link>
        ) : null}
      </form>

      <nav aria-label="Arrange projects" className="mb-4 flex flex-wrap gap-1">
        {VIEWS.map(([key, label]) => (
          <Link
            key={key}
            href={href(search, { view: key || undefined, cursor: undefined })}
            aria-current={(view ?? '') === key ? 'page' : undefined}
            className="inline-flex h-9 items-center rounded-md border border-border px-3 text-label font-medium text-secondary hover:text-primary aria-[current=page]:border-brand aria-[current=page]:bg-brand-subtle aria-[current=page]:text-primary"
          >
            {label}
          </Link>
        ))}
      </nav>
      {group ? (
        <p className="mb-4 text-body" data-testid="group-filter">
          Showing projects in <span className="font-medium">{group.name}</span>
          {group.description ? ` — ${group.description}` : ''}
        </p>
      ) : null}

      {view ? (
        <ProjectColumns view={arranged.body} />
      ) : !list.body ? (
        <p role="alert" className="text-danger">
          Projects could not be loaded. Reload to try again.
        </p>
      ) : list.body.data.length === 0 ? (
        <EmptyState icon={<Camera className="size-8" />} title="No projects match">
          {assignedOnly
            ? 'Projects appear here when you are assigned to a visit.'
            : 'Every job gets a project automatically. Create one here for inspections or site records.'}
        </EmptyState>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {list.body.data.map((p) => (
            <li
              key={p.id}
              data-testid="project-card"
              className="overflow-hidden rounded-lg border border-border bg-surface"
            >
              <Link href={`/app/projects/${p.id}`} className="group block">
                <div className="flex aspect-[16/9] items-center justify-center bg-surface-muted">
                  {p.coverUrl ? (
                    // Signed, short-lived storage URL; Next image optimization would cache it.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.coverUrl} alt="" className="size-full object-cover" />
                  ) : (
                    <Images aria-hidden="true" className="size-8 text-secondary" />
                  )}
                </div>
                <div className="grid gap-1 p-3">
                  <span className="font-medium text-brand group-hover:underline">{p.name}</span>
                  <span className="text-label text-secondary">{p.customer.name}</span>
                  <span className="text-caption text-secondary">
                    {p.mediaCount === 1 ? '1 item' : `${p.mediaCount} items`}
                    {p.lastMediaAt ? ` · last added ${date.date(p.lastMediaAt)}` : ''}
                    {p.archivedAt ? ' · archived' : ''}
                  </span>
                  {p.labels.length > 0 ? (
                    <span className="flex flex-wrap gap-1">
                      {p.labels.map((l) => (
                        <span
                          key={l}
                          className="rounded-full border border-border bg-surface-muted px-2 py-0.5 text-caption"
                        >
                          {l}
                        </span>
                      ))}
                    </span>
                  ) : null}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <nav aria-label="Pagination" className="mt-4 flex gap-4">
        {search.cursor ? (
          <Link href={href(search, { cursor: undefined })} className={textLink}>
            First page
          </Link>
        ) : null}
        {!view && list.body?.nextCursor ? (
          <Link href={href(search, { cursor: list.body.nextCursor })} className={textLink}>
            Next page
          </Link>
        ) : null}
      </nav>
    </>
  );
}
