import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ShieldAlert } from 'lucide-react';
import type { CustomField, Job } from '@fsm/contracts';
import { isJobEditable } from '@fsm/domain';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { quoteEditorOptions } from '../../../quotes/data';
import { JobEditor } from '../../job-editor';

export const metadata: Metadata = { title: 'Edit job' };

export default async function EditJobPage({ params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;
  const me = await requireMe(`/app/jobs/${jobId}/edit`);
  const organization = await requireActiveOrganization(me);
  const permissions = organization.membership.permissions;
  if (!permissions.includes('job.update')) {
    return (
      <EmptyState icon={<ShieldAlert className="size-8" />} title="You cannot edit jobs">
        Ask an owner, admin or dispatcher to change this job.
      </EmptyState>
    );
  }
  const [{ body: job }, options, fields] = await Promise.all([
    apiGet<Job>(`/jobs/${jobId}`, organization.id),
    quoteEditorOptions(organization.id, permissions),
    apiGet<{ data: CustomField[] }>('/custom-fields?entity=job', organization.id),
  ]);
  if (!job) notFound();
  if (!isJobEditable(job.status)) redirect(`/app/jobs/${job.id}`);
  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-2 text-label">
        <Link href="/app/jobs" className="text-brand underline">
          Jobs
        </Link>{' '}
        /{' '}
        <Link href={`/app/jobs/${job.id}`} className="text-brand underline">
          {job.number}
        </Link>
      </nav>
      <PageHeader title={`Edit ${job.number}`} />
      <JobEditor
        organizationId={organization.id}
        locale={organization.locale}
        currency={job.currency}
        defaultTaxRate={options.defaultTaxRate}
        catalog={options.catalog}
        job={job}
        customFields={fields.body?.data ?? []}
      />
    </>
  );
}
