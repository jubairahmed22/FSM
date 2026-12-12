import type { Metadata } from 'next';
import Link from 'next/link';
import { FileText, Film, Images, ShieldAlert } from 'lucide-react';
import type { FeedItem, MediaTagSummary, Member } from '@fsm/contracts';
import { MEDIA_CATEGORIES } from '@fsm/domain';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { secondaryButton, textLink } from '@/components/ui';
import { CATEGORY_LABELS } from '../projects/labels';
import { formatterFor } from '@/lib/format';

export const metadata: Metadata = { title: 'Photos' };

const KEYS = [
  'q',
  'kind',
  'category',
  'tagId',
  'uploadedBy',
  'from',
  'to',
  'projectId',
  'branchId',
  'projectStatus',
  'cursor',
] as const;
/** Scope set by the documentation dashboard (VIS-027); kept as the other filters change. */
const SCOPE_KEYS = ['projectId', 'branchId', 'projectStatus'] as const;
type Search = Partial<Record<(typeof KEYS)[number], string>>;

const field = 'h-10 rounded-md border border-border-strong bg-surface px-2 text-body font-normal';

function href(search: Search, extra: Search) {
  const params = new URLSearchParams();
  for (const key of KEYS) {
    const value = key in extra ? extra[key] : search[key];
    if (value) params.set(key, value);
  }
  const q = params.toString();
  return `/app/photos${q ? `?${q}` : ''}`;
}

/** PRD v1.1 C.5.5: the company feed of jobsite photos, videos and files across projects. */
export default async function PhotosPage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireMe('/app/photos');
  const organization = await requireActiveOrganization(me);
  const permissions = new Set(organization.membership.permissions);
  if (!permissions.has('project.read') && !permissions.has('project.read_assigned')) {
    return (
      <>
        <PageHeader title="Photos" />
        <EmptyState
          icon={<ShieldAlert className="size-8" />}
          title="You do not have access to photos"
        >
          Ask an owner or admin if you need to see job photos and files.
        </EmptyState>
      </>
    );
  }
  const search = await searchParams;
  const query = new URLSearchParams({ limit: '48' });
  for (const key of KEYS) if (search[key]) query.set(key, search[key]!);
  const [feed, tags, members] = await Promise.all([
    apiGet<{ data: FeedItem[]; nextCursor: string | null }>(`/media?${query}`, organization.id),
    apiGet<{ data: MediaTagSummary[] }>('/media-tags', organization.id),
    permissions.has('users.read')
      ? apiGet<{ data: Member[] }>('/members', organization.id)
      : Promise.resolve({ body: null }),
  ]);
  const when = formatterFor(organization);
  const filtered = KEYS.some((k) => k !== 'cursor' && search[k]);

  return (
    <>
      <PageHeader
        title="Photos"
        description="The latest photos, videos and files from every job and site you can see."
      />
      <form
        role="search"
        aria-label="Photos"
        action="/app/photos"
        className="mb-4 flex flex-wrap items-end gap-3"
      >
        {SCOPE_KEYS.map((key) =>
          search[key] ? <input key={key} type="hidden" name={key} value={search[key]} /> : null,
        )}
        <label className="flex min-w-48 flex-1 flex-col gap-1 text-label font-medium">
          Search
          <input
            type="search"
            name="q"
            defaultValue={search.q}
            placeholder="Captions, file names, tags"
            className={`${field} px-3`}
          />
        </label>
        <label className="flex flex-col gap-1 text-label font-medium">
          Type
          <select name="kind" defaultValue={search.kind ?? ''} className={field}>
            <option value="">Any</option>
            <option value="photo">Photos</option>
            <option value="video">Videos</option>
            <option value="document">Files</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-label font-medium">
          Category
          <select name="category" defaultValue={search.category ?? ''} className={field}>
            <option value="">Any</option>
            {MEDIA_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        </label>
        {tags.body && tags.body.data.length > 0 ? (
          <label className="flex flex-col gap-1 text-label font-medium">
            Tag
            <select name="tagId" defaultValue={search.tagId ?? ''} className={field}>
              <option value="">Any</option>
              {tags.body.data.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {members.body ? (
          <label className="flex flex-col gap-1 text-label font-medium">
            Uploaded by
            <select name="uploadedBy" defaultValue={search.uploadedBy ?? ''} className={field}>
              <option value="">Anyone</option>
              {members.body.data.map((m) => (
                <option key={m.user.id} value={m.user.id}>
                  {m.user.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="flex flex-col gap-1 text-label font-medium">
          From
          <input type="date" name="from" defaultValue={search.from} className={field} />
        </label>
        <label className="flex flex-col gap-1 text-label font-medium">
          To
          <input type="date" name="to" defaultValue={search.to} className={field} />
        </label>
        <button type="submit" className={secondaryButton}>
          Apply
        </button>
        {filtered ? (
          <Link href="/app/photos" className={`h-10 content-center ${textLink}`}>
            Clear filters
          </Link>
        ) : null}
        {SCOPE_KEYS.some((key) => search[key]) ? (
          <p className="basis-full text-label text-secondary" data-testid="feed-scope">
            Narrowed from the documentation dashboard
            {search.projectId ? ' to one project' : ''}
            {search.branchId ? ' to one branch' : ''}
            {search.projectStatus === 'completed'
              ? ' to completed projects'
              : search.projectStatus === 'active'
                ? ' to active projects'
                : ''}
            .{' '}
            <Link
              href={href(search, { projectId: '', branchId: '', projectStatus: '', cursor: '' })}
              className={textLink}
            >
              Show every project
            </Link>
          </p>
        ) : null}
      </form>

      {!feed.body ? (
        <p role="alert" className="text-danger">
          Photos could not be loaded. Reload to try again.
        </p>
      ) : feed.body.data.length === 0 ? (
        <EmptyState icon={<Images className="size-8" />} title="Nothing to show">
          {filtered
            ? 'Nothing matches these filters.'
            : 'Photos, videos and files appear here as they are added to projects.'}
        </EmptyState>
      ) : (
        <ul
          className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6"
          aria-label="Feed"
        >
          {feed.body.data.map((m) => (
            <li
              key={m.id}
              data-testid="feed-item"
              className="overflow-hidden rounded-md border border-border bg-surface"
            >
              <Link href={`/app/projects/${m.project.id}?media=${m.id}`} className="group block">
                <span className="flex aspect-square items-center justify-center bg-surface-muted">
                  {m.urls.thumbnail ? (
                    // Signed, short-lived storage URL.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={m.urls.thumbnail} alt="" className="size-full object-cover" />
                  ) : m.kind === 'video' ? (
                    <Film aria-hidden="true" className="size-8 text-secondary" />
                  ) : (
                    <FileText aria-hidden="true" className="size-8 text-secondary" />
                  )}
                </span>
                <span className="grid gap-0.5 px-2 py-1.5">
                  <span className="truncate text-label font-medium text-brand group-hover:underline">
                    {m.caption || m.originalFilename}
                  </span>
                  <span className="truncate text-caption text-secondary">
                    {m.project.name} · {m.project.customer.name}
                  </span>
                  <span className="truncate text-caption text-secondary">
                    {m.uploadedBy.name}
                    {m.uploadedAt ? ` · ${when.dateTime(m.uploadedAt)}` : ''}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <nav aria-label="Pagination" className="mt-4 flex gap-4">
        {search.cursor ? (
          <Link href={href(search, { cursor: undefined })} className={textLink}>
            Newest
          </Link>
        ) : null}
        {feed.body?.nextCursor ? (
          <Link href={href(search, { cursor: feed.body.nextCursor })} className={textLink}>
            Older
          </Link>
        ) : null}
      </nav>
    </>
  );
}
