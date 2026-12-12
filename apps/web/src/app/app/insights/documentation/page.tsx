import type { Metadata } from 'next';
import Link from 'next/link';
import { Camera } from 'lucide-react';
import type { Branch, Documentation, Member } from '@fsm/contracts';
import { EmptyState } from '@fsm/design-system';
import { textLink } from '@/components/ui';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { formatterFor } from '@/lib/format';
import {
  cellClass,
  headClass,
  NoReportAccess,
  ReportFailed,
  tableClass,
  type Search,
} from '../shared';
import { docQuery, DocumentationFilters, pinnedQuery } from './shared';

export const metadata: Metadata = { title: 'Documentation' };

const ACTION = '/app/insights/documentation';

/** The feed link for a figure: the photo feed narrowed exactly as the dashboard was. */
function feedHref(search: Search, range: { from: string; to: string }, extra: Search = {}) {
  const query = new URLSearchParams();
  const merged: Search = { ...search, from: range.from, to: range.to, ...extra };
  for (const key of ['kind', 'from', 'to', 'branchId', 'projectId', 'projectStatus'] as const) {
    if (merged[key]) query.set(key, merged[key]!);
  }
  if (merged.userId) query.set('uploadedBy', merged.userId);
  return `/app/photos?${query}`;
}

function Tile({
  label,
  value,
  href,
  note,
  testId,
}: {
  label: string;
  value: number;
  href: string;
  note?: string;
  testId: string;
}) {
  return (
    <Link
      href={href}
      data-testid={testId}
      className="flex flex-col gap-1 rounded-lg border border-border bg-surface p-4 hover:border-brand focus-visible:outline-2 focus-visible:outline-brand"
    >
      <span className="text-label text-secondary">{label}</span>
      <span className="text-title-lg font-semibold tabular-nums text-primary">
        {value.toLocaleString()}
      </span>
      {note ? <span className="text-label text-secondary">{note}</span> : null}
    </Link>
  );
}

/** VIS-027: how well the company is documenting its work, with every figure opening its rows. */
export default async function DocumentationPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const me = await requireMe(ACTION);
  const organization = await requireActiveOrganization(me);
  const permissions = organization.membership.permissions;
  if (!permissions.includes('reports.view') || !permissions.includes('project.read')) {
    return <NoReportAccess what="the documentation dashboard" />;
  }
  const search = await searchParams;
  const [dash, branches, members] = await Promise.all([
    apiGet<Documentation>(`/insights/documentation?${docQuery(search)}`, organization.id),
    apiGet<{ data: Branch[] }>('/branches', organization.id),
    permissions.includes('users.read')
      ? apiGet<{ data: Member[] }>('/members', organization.id)
      : Promise.resolve({ status: 200, body: { data: [] as Member[] } }),
  ]);
  const when = formatterFor(organization);
  const body = dash.body;

  return (
    <>
      <DocumentationFilters
        action={ACTION}
        search={search}
        branches={branches.body?.data ?? []}
        members={members.body?.data ?? []}
      />
      {!body ? (
        <ReportFailed status={dash.status} />
      ) : (
        <>
          <p role="status" className="text-body" data-testid="documentation-range">
            {body.range.from} to {body.range.to} · {body.timezone.replace(/_/g, ' ')} time
          </p>
          <section aria-label="Totals" className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Tile
              testId="total-photos"
              label="Photos"
              value={body.totals.photos}
              href={feedHref(search, body.range, { kind: 'photo' })}
            />
            <Tile
              testId="total-videos"
              label="Videos"
              value={body.totals.videos}
              href={feedHref(search, body.range, { kind: 'video' })}
            />
            <Tile
              testId="total-documents"
              label="Files"
              value={body.totals.documents}
              href={feedHref(search, body.range, { kind: 'document' })}
            />
            <Tile
              testId="total-projects"
              label="Projects documented"
              value={body.totals.projectsDocumented}
              href={feedHref(search, body.range)}
              note="With at least one upload"
            />
            <Tile
              testId="total-checklists"
              label="Checklists submitted"
              value={body.totals.checklistsSubmitted}
              href={`${ACTION}/checklists?${pinnedQuery(search, body.range)}`}
            />
            <Tile
              testId="total-visits"
              label="Visits completed"
              value={body.totals.visitsCompleted}
              href={`${ACTION}/visits?${pinnedQuery(search, body.range)}`}
            />
            <Tile
              testId="total-without-media"
              label="Completed without photos"
              value={body.totals.visitsWithoutMedia}
              href={`${ACTION}/visits?${docQuery({ ...search, from: body.range.from, to: body.range.to }, { withoutMedia: 'true' })}`}
              note="No photo or video tagged to the visit"
            />
          </section>

          {body.byDay.length === 0 && body.byUser.length === 0 ? (
            <EmptyState icon={<Camera className="size-8" />} title="Nothing documented yet">
              Uploads and submitted checklists in these dates appear here.
            </EmptyState>
          ) : (
            <div className="grid gap-6 lg:grid-cols-2">
              <section aria-labelledby="by-user" className="grid gap-2">
                <h2 id="by-user" className="text-title-sm font-semibold">
                  By person
                </h2>
                <div className="overflow-x-auto rounded-lg border border-border bg-surface">
                  <table className={tableClass}>
                    <thead className="text-label text-secondary">
                      <tr>
                        <th scope="col" className={headClass}>
                          Person
                        </th>
                        <th scope="col" className={`${headClass} text-right`}>
                          Photos
                        </th>
                        <th scope="col" className={`${headClass} text-right`}>
                          Videos
                        </th>
                        <th scope="col" className={`${headClass} text-right`}>
                          Files
                        </th>
                        <th scope="col" className={`${headClass} text-right`}>
                          Checklists
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {body.byUser.map((u) => (
                        <tr
                          key={u.user.id}
                          data-testid="user-row"
                          className="border-t border-border"
                        >
                          <th scope="row" className={`${cellClass} font-normal`}>
                            <Link
                              href={feedHref(search, body.range, { userId: u.user.id })}
                              className={textLink}
                            >
                              {u.user.name}
                            </Link>
                          </th>
                          <td className={`${cellClass} text-right tabular-nums`}>{u.photos}</td>
                          <td className={`${cellClass} text-right tabular-nums`}>{u.videos}</td>
                          <td className={`${cellClass} text-right tabular-nums`}>{u.documents}</td>
                          <td className={`${cellClass} text-right tabular-nums`}>
                            {u.checklistsSubmitted}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section aria-labelledby="by-project" className="grid gap-2">
                <h2 id="by-project" className="text-title-sm font-semibold">
                  Most documented projects
                </h2>
                <div className="overflow-x-auto rounded-lg border border-border bg-surface">
                  <table className={tableClass}>
                    <thead className="text-label text-secondary">
                      <tr>
                        <th scope="col" className={headClass}>
                          Project
                        </th>
                        <th scope="col" className={`${headClass} text-right`}>
                          Uploads
                        </th>
                        <th scope="col" className={headClass}>
                          Last upload
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {body.byProject.map((p) => (
                        <tr
                          key={p.project.id}
                          data-testid="project-row"
                          className="border-t border-border"
                        >
                          <th scope="row" className={`${cellClass} font-normal`}>
                            <Link href={`/app/projects/${p.project.id}`} className={textLink}>
                              {p.project.name}
                            </Link>
                            {p.status === 'completed' ? (
                              <span className="ml-2 text-label text-secondary">Completed</span>
                            ) : null}
                            <Link
                              href={`${ACTION}?${docQuery({ ...search, projectId: p.project.id })}`}
                              className={`${textLink} ml-2 whitespace-nowrap text-label`}
                              aria-label={`Show only ${p.project.name}`}
                            >
                              Only this
                            </Link>
                          </th>
                          <td className={`${cellClass} text-right tabular-nums`}>
                            {p.photos + p.videos + p.documents}
                          </td>
                          <td className={cellClass}>{when.dateTime(p.lastUploadAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section aria-labelledby="by-day" className="grid gap-2 lg:col-span-2">
                <h2 id="by-day" className="text-title-sm font-semibold">
                  By day
                </h2>
                <div className="overflow-x-auto rounded-lg border border-border bg-surface">
                  <table className={tableClass}>
                    <thead className="text-label text-secondary">
                      <tr>
                        <th scope="col" className={headClass}>
                          Day
                        </th>
                        <th scope="col" className={`${headClass} text-right`}>
                          Photos
                        </th>
                        <th scope="col" className={`${headClass} text-right`}>
                          Videos
                        </th>
                        <th scope="col" className={`${headClass} text-right`}>
                          Files
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {body.byDay.map((d) => (
                        <tr key={d.date} data-testid="day-row" className="border-t border-border">
                          <th scope="row" className={`${cellClass} font-normal`}>
                            <Link
                              href={feedHref(search, { from: d.date, to: d.date })}
                              className={textLink}
                            >
                              {d.date}
                            </Link>
                          </th>
                          <td className={`${cellClass} text-right tabular-nums`}>{d.photos}</td>
                          <td className={`${cellClass} text-right tabular-nums`}>{d.videos}</td>
                          <td className={`${cellClass} text-right tabular-nums`}>{d.documents}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}
        </>
      )}
    </>
  );
}
