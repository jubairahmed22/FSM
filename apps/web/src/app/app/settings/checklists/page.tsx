import type { Metadata } from 'next';
import Link from 'next/link';
import { ClipboardList, ShieldAlert } from 'lucide-react';
import type { ChecklistTemplateSummary } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { NewTemplateForm } from './new-template-form';

export const metadata: Metadata = { title: 'Checklists' };

/** VIS-016: reusable checklist templates. */
export default async function ChecklistTemplatesPage({
  searchParams,
}: {
  searchParams: Promise<{ archived?: string }>;
}) {
  const me = await requireMe('/app/settings/checklists');
  const organization = await requireActiveOrganization(me);
  if (!organization.membership.permissions.includes('checklist.template.manage')) {
    return (
      <EmptyState
        icon={<ShieldAlert className="size-8" />}
        title="Only owners and admins can manage checklists"
      >
        Checklists on jobs use the templates they publish.
      </EmptyState>
    );
  }
  const archived = (await searchParams).archived === 'true';
  const { body } = await apiGet<{ data: ChecklistTemplateSummary[] }>(
    `/checklist-templates?archived=${archived}`,
    organization.id,
  );
  const templates = body?.data ?? [];
  return (
    <>
      <PageHeader
        title="Checklists"
        description="Reusable steps, questions and required photos for jobs and visits. Publishing creates a new version; checklists already started keep the version they began with."
      />
      <NewTemplateForm organizationId={organization.id} />
      <div className="mb-3 flex gap-3 text-label">
        <Link
          href="/app/settings/checklists"
          aria-current={archived ? undefined : 'page'}
          className={archived ? 'text-brand underline' : 'font-semibold'}
        >
          Active
        </Link>
        <Link
          href="/app/settings/checklists?archived=true"
          aria-current={archived ? 'page' : undefined}
          className={archived ? 'font-semibold' : 'text-brand underline'}
        >
          Archived
        </Link>
      </div>
      {templates.length === 0 ? (
        <EmptyState
          icon={<ClipboardList className="size-8" />}
          title={archived ? 'No archived checklists' : 'No checklists yet'}
        >
          {archived ? 'Archived checklists appear here.' : 'Create one above to get started.'}
        </EmptyState>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
          {templates.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <Link
                href={`/app/settings/checklists/${t.id}`}
                className="font-medium text-brand underline"
              >
                {t.name}
              </Link>
              <span className="text-caption text-secondary">
                {t.fieldCount} {t.fieldCount === 1 ? 'field' : 'fields'} ·{' '}
                {t.publishedVersion ? `version ${t.publishedVersion}` : 'not published'}
                {t.publishedVersion && t.hasUnpublishedChanges ? ' · unpublished changes' : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
