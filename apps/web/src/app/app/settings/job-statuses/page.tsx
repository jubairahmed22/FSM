import type { Metadata } from 'next';
import { ShieldAlert } from 'lucide-react';
import type { JobCustomStatus } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { JobStatusManager } from './manager';

export const metadata: Metadata = { title: 'Job statuses' };

export default async function JobStatusesPage() {
  const me = await requireMe('/app/settings/job-statuses');
  const organization = await requireActiveOrganization(me);
  if (!organization.membership.permissions.includes('organization.settings.manage')) {
    return (
      <EmptyState
        icon={<ShieldAlert className="size-8" />}
        title="Only owners and admins can manage job statuses"
      >
        Ask an owner or admin to add or change a custom status.
      </EmptyState>
    );
  }
  const { body } = await apiGet<{ data: JobCustomStatus[] }>('/job-statuses', organization.id);
  return (
    <>
      <PageHeader
        title="Job statuses"
        description="Your own names for stages of work, each within one of the fixed statuses. Scheduling, field work and billing still follow the fixed status; when it changes, the custom status is cleared."
      />
      <JobStatusManager organizationId={organization.id} statuses={body?.data ?? []} />
    </>
  );
}
