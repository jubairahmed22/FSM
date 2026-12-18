import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CheckCircle2, CircleDot } from 'lucide-react';
import type { Assignee, Media, Project, Task, TimelineEntry } from '@fsm/contracts';
import { PageHeader, StatusBadge } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { JobStatusBadge } from '../../jobs/status';
import { ACTIVITY_LABELS, FAILURE_LABELS } from '../labels';
import { BillingPanel } from './billing-panel';
import { CollaboratorsPanel } from './collaborators-panel';
import { CommentThread } from './comments';
import { Comparisons } from './comparisons';
import { MeasurementsPanel } from './measurements-panel';
import { MediaLibrary } from './media-library';
import { ProjectActions } from './project-actions';
import { ProjectGroups } from './project-groups';
import { ProjectLabels } from './project-labels';
import { QrCodePanel } from './qr-code-panel';
import { ReportsPanel } from './reports-panel';
import { ShareLinks } from './share-links';
import { ShowcasesPanel } from './showcases-panel';
import { TasksPanel } from './tasks-panel';
import { formatterFor } from '@/lib/format';

export const metadata: Metadata = { title: 'Project' };

const names = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);

/** The useful part of a tag, label or comment event. */
function activityDetail(action: string, metadata: Record<string, unknown>) {
  if (action === 'media.tagged') {
    const added = names(metadata.added);
    const removed = names(metadata.removed);
    return [
      added.length ? `added ${added.join(', ')}` : '',
      removed.length ? `removed ${removed.join(', ')}` : '',
    ]
      .filter(Boolean)
      .join('; ');
  }
  if (action.startsWith('comparison.') && typeof metadata.title === 'string') {
    return `“${metadata.title}”`;
  }
  if (action.startsWith('project.measurement_') && typeof metadata.label === 'string') {
    return `“${metadata.label}”`;
  }
  if (action === 'media.annotated' && typeof metadata.revision === 'number') {
    return `revision ${metadata.revision}`;
  }
  if (action === 'comment.created' && typeof metadata.excerpt === 'string') {
    return `“${metadata.excerpt}”`;
  }
  if (action.startsWith('project.board_card_') && typeof metadata.board === 'string') {
    const to = typeof metadata.to === 'string' ? metadata.to : null;
    const from = typeof metadata.from === 'string' ? metadata.from : null;
    return `${metadata.board}${from && to ? `: ${from} → ${to}` : to ? `: ${to}` : ''}`;
  }
  if (action === 'project.groups_changed') {
    const added = names(metadata.added);
    const removed = names(metadata.removed);
    return [
      added.length ? `added to ${added.join(', ')}` : '',
      removed.length ? `removed from ${removed.join(', ')}` : '',
    ]
      .filter(Boolean)
      .join('; ');
  }
  if (action === 'project.updated' && Array.isArray(metadata.labels)) {
    return metadata.labels.length
      ? `labels ${names(metadata.labels).join(', ')}`
      : 'labels cleared';
  }
  return '';
}

/** PRD v1.1 C.4/C.5 project detail: the jobsite's photos, videos, files and activity. */
export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ media?: string }>;
}) {
  const { projectId } = await params;
  const { media: openMedia } = await searchParams;
  const me = await requireMe(`/app/projects/${projectId}`);
  const organization = await requireActiveOrganization(me);
  const permissions = new Set(organization.membership.permissions);
  const canManageTasks = permissions.has('task.manage');
  const [{ body: p }, media, activity, tasks, assignees] = await Promise.all([
    apiGet<Project>(`/projects/${projectId}`, organization.id),
    apiGet<{ data: Media[]; nextCursor: string | null }>(
      `/projects/${projectId}/media?limit=48`,
      organization.id,
    ),
    apiGet<{ data: TimelineEntry[] }>(`/projects/${projectId}/activity`, organization.id),
    apiGet<{ data: Task[] }>(`/projects/${projectId}/tasks`, organization.id),
    canManageTasks && permissions.has('job.assign')
      ? apiGet<{ data: Assignee[] }>('/assignees', organization.id)
      : Promise.resolve({ body: null }),
  ]);
  if (!p) notFound();
  const fmt = (iso: string) => formatterFor(organization).dateTime(iso);

  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-2 text-label">
        <Link href="/app/projects" className="text-brand underline">
          Projects
        </Link>
      </nav>
      <PageHeader
        title={p.name}
        description={p.description || undefined}
        actions={
          permissions.has('project.manage') ? (
            <ProjectActions organizationId={organization.id} project={p} />
          ) : null
        }
      />
      {p.archivedAt ? (
        <p className="mb-4 rounded-md border border-border bg-surface-muted p-3 text-body">
          Archived on {fmt(p.archivedAt)}. Restore the project to add photos or files.
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="grid min-w-0 content-start gap-6">
          <MediaLibrary
            organizationId={organization.id}
            project={p}
            initial={media.body ?? { data: [], nextCursor: null }}
            canUpload={permissions.has('media.upload') && !p.archivedAt}
            canMove={permissions.has('project.manage')}
            canArchive={permissions.has('media.delete')}
            canComment={permissions.has('media.upload')}
            canManageMedia={permissions.has('media.manage')}
            canFillEquipment={permissions.has('customer.update')}
            canShare={permissions.has('share.manage') && !p.archivedAt}
            canReport={permissions.has('report.create') && !p.archivedAt}
            initialOpen={openMedia}
          />
          <TasksPanel
            organizationId={organization.id}
            projectId={p.id}
            tasks={tasks.body?.data ?? []}
            assignees={assignees.body?.data ?? []}
            canCreate={canManageTasks && !p.archivedAt}
          />
          <MeasurementsPanel
            organizationId={organization.id}
            projectId={p.id}
            files={(media.body?.data ?? []).map((m) => ({ id: m.id, name: m.originalFilename }))}
            currentUserId={me.user.id}
            canRecord={permissions.has('media.upload') && !p.archivedAt}
            canManageAll={permissions.has('media.manage')}
          />
          <Comparisons
            organizationId={organization.id}
            projectId={p.id}
            canCreate={permissions.has('media.upload') && !p.archivedAt}
            canApprove={permissions.has('media.manage') && !p.archivedAt}
          />
          {permissions.has('project.read') || permissions.has('project.read_assigned') ? (
            <ReportsPanel
              organizationId={organization.id}
              projectId={p.id}
              projectName={p.name}
              canCreate={permissions.has('report.create') && !p.archivedAt}
            />
          ) : null}
          {permissions.has('invoice.read') && permissions.has('job.read') ? (
            <BillingPanel
              organizationId={organization.id}
              locale={organization.locale}
              jobId={p.job?.id ?? null}
            />
          ) : null}
          {permissions.has('share.manage') ? (
            <ShareLinks
              organizationId={organization.id}
              projectId={p.id}
              projectName={p.name}
              canShare={!p.archivedAt}
            />
          ) : null}
          {permissions.has('showcase.manage') || permissions.has('showcase.publish') ? (
            <ShowcasesPanel
              organizationId={organization.id}
              projectId={p.id}
              projectName={p.name}
              canCreate={permissions.has('showcase.manage') && !p.archivedAt}
            />
          ) : null}
          {permissions.has('collaborator.manage') ? (
            <CollaboratorsPanel
              organizationId={organization.id}
              projectId={p.id}
              canInvite={!p.archivedAt}
            />
          ) : null}
          <div className="rounded-lg border border-border bg-surface p-4">
            <CommentThread
              organizationId={organization.id}
              projectId={p.id}
              canComment={permissions.has('media.upload') && !p.archivedAt}
              headingLevel="h2"
            />
          </div>
          <section
            aria-labelledby="activity-heading"
            className="rounded-lg border border-border bg-surface p-4"
          >
            <h2 id="activity-heading" className="mb-3 text-title-sm font-semibold">
              Activity
            </h2>
            {!activity.body || activity.body.data.length === 0 ? (
              <p className="text-body text-secondary">Nothing yet.</p>
            ) : (
              <ol className="grid gap-2" data-testid="project-activity">
                {activity.body.data.map((e) => {
                  const file = e.metadata.fileName;
                  const detail = activityDetail(e.body, e.metadata);
                  const reason =
                    typeof e.metadata.reason === 'string'
                      ? (FAILURE_LABELS[e.metadata.reason] ?? e.metadata.reason)
                      : null;
                  return (
                    <li key={e.id} className="grid gap-0.5 text-label">
                      <span>
                        <span className="font-medium">{e.actor.name ?? 'System'}</span>{' '}
                        {(ACTIVITY_LABELS[e.body] ?? e.body).toLowerCase()}
                        {typeof file === 'string' ? ` ${file}` : ''}
                        {reason ? ` — ${reason}` : ''}
                        {detail ? ` — ${detail}` : ''}
                      </span>
                      <time dateTime={e.occurredAt} className="text-caption text-secondary">
                        {fmt(e.occurredAt)}
                      </time>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </div>
        <div className="grid content-start gap-4">
          <dl className="grid content-start grid-cols-[7rem_1fr] gap-x-3 gap-y-2 rounded-lg border border-border bg-surface p-4 text-label">
            <dt className="text-secondary">Status</dt>
            <dd>
              <StatusBadge
                tone={p.status === 'active' ? 'info' : 'success'}
                icon={p.status === 'active' ? <CircleDot /> : <CheckCircle2 />}
              >
                {p.status === 'active' ? 'Active' : 'Completed'}
              </StatusBadge>
            </dd>
            {p.job ? (
              <>
                <dt className="text-secondary">Job</dt>
                <dd className="grid gap-1">
                  <Link href={`/app/jobs/${p.job.id}`} className="font-medium text-brand underline">
                    {p.job.number} · {p.job.title}
                  </Link>
                  <span>
                    <JobStatusBadge status={p.job.status} />
                  </span>
                </dd>
              </>
            ) : null}
            <dt className="text-secondary">Customer</dt>
            <dd>
              <Link href={`/app/customers/${p.customer.id}`} className="text-brand underline">
                {p.customer.name}
              </Link>
            </dd>
            {p.serviceLocation ? (
              <>
                <dt className="text-secondary">Location</dt>
                <dd>{p.serviceLocation.label}</dd>
              </>
            ) : null}
            <dt className="text-secondary">Labels</dt>
            <dd>
              <ProjectLabels
                organizationId={organization.id}
                project={p}
                canEdit={permissions.has('project.manage')}
              />
            </dd>
            <dt className="text-secondary">Groups</dt>
            <dd>
              <ProjectGroups
                organizationId={organization.id}
                project={p}
                canEdit={permissions.has('project.manage')}
              />
            </dd>
            <dt className="text-secondary">Contents</dt>
            <dd data-testid="project-counts">
              {[
                [p.counts.photo, 'photo', 'photos'],
                [p.counts.video, 'video', 'videos'],
                [p.counts.document, 'file', 'files'],
              ]
                .map(([n, one, many]) => `${n} ${n === 1 ? one : many}`)
                .join(' · ')}
            </dd>
            <dt className="text-secondary">Created</dt>
            <dd>
              {fmt(p.createdAt)}
              {p.createdBy ? ` by ${p.createdBy.name}` : ''}
            </dd>
          </dl>
          <QrCodePanel
            organizationId={organization.id}
            projectId={p.id}
            canManage={permissions.has('project.manage') && !p.archivedAt}
          />
        </div>
      </div>
    </>
  );
}
