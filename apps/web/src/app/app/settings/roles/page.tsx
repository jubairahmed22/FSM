import type { Metadata } from 'next';
import { ShieldAlert } from 'lucide-react';
import type { RoleSummary } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { RoleManager } from './role-manager';

export const metadata: Metadata = { title: 'Roles' };

export default async function RolesPage() {
  const me = await requireMe('/app/settings/roles');
  const organization = await requireActiveOrganization(me);
  const permissions = organization.membership.permissions;
  if (!permissions.includes('users.read')) {
    return (
      <EmptyState icon={<ShieldAlert className="size-8" />} title="You cannot view roles">
        Ask an owner or admin what each role can do.
      </EmptyState>
    );
  }
  const roles = await apiGet<{ data: RoleSummary[] }>('/roles', organization.id);
  return (
    <>
      <PageHeader
        title="Roles and permissions"
        description="What each role can do. Changes apply to everyone on the role straight away and are recorded in the audit log."
      />
      <RoleManager
        organizationId={organization.id}
        roles={roles.body?.data ?? []}
        myPermissions={permissions}
        myRoleId={organization.membership.role.id}
        canManage={permissions.includes('roles.manage')}
      />
    </>
  );
}
