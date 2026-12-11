import type { Metadata } from 'next';
import { ShieldAlert } from 'lucide-react';
import type { Branch, BusinessSettings } from '@fsm/contracts';
import { DEFAULT_BUSINESS_HOURS, type BusinessDay } from '@fsm/domain';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { BranchManager } from './branch-manager';

export const metadata: Metadata = { title: 'Branches' };

export default async function BranchesPage() {
  const me = await requireMe('/app/settings/branches');
  const organization = await requireActiveOrganization(me);
  if (!organization.membership.permissions.includes('organization.settings.manage')) {
    return (
      <EmptyState
        icon={<ShieldAlert className="size-8" />}
        title="Only owners and admins can manage branches"
      >
        Ask an owner or admin to add or change a branch.
      </EmptyState>
    );
  }
  const [branches, settings] = await Promise.all([
    apiGet<{ data: Branch[] }>('/branches?status=all', organization.id),
    apiGet<BusinessSettings>('/settings/business', organization.id),
  ]);
  return (
    <>
      <PageHeader
        title="Branches"
        description="Locations your business works from. Customers belong to a branch, and so does the work done for them."
      />
      <BranchManager
        organizationId={organization.id}
        branches={branches.body?.data ?? []}
        defaultTimezone={organization.timezone}
        businessHours={(settings.body?.businessHours ?? DEFAULT_BUSINESS_HOURS) as BusinessDay[]}
      />
    </>
  );
}
