import type { Metadata } from 'next';
import { ShieldAlert } from 'lucide-react';
import type { CustomField } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { CustomFieldManager } from './manager';

export const metadata: Metadata = { title: 'Custom fields' };

export default async function CustomFieldsPage() {
  const me = await requireMe('/app/settings/custom-fields');
  const organization = await requireActiveOrganization(me);
  if (!organization.membership.permissions.includes('organization.settings.manage')) {
    return (
      <EmptyState
        icon={<ShieldAlert className="size-8" />}
        title="Only owners and admins can manage custom fields"
      >
        Ask an owner or admin to add or change a field.
      </EmptyState>
    );
  }
  const { body } = await apiGet<{ data: CustomField[] }>(
    '/custom-fields?status=all',
    organization.id,
  );
  return (
    <>
      <PageHeader
        title="Custom fields"
        description="Extra details your team records on customers and jobs. Archiving a field hides it from forms but keeps every value already saved."
      />
      <CustomFieldManager organizationId={organization.id} fields={body?.data ?? []} />
    </>
  );
}
