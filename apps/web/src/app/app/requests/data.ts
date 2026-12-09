import 'server-only';
import type { Member, ServiceCategory } from '@fsm/contracts';
import { apiGet } from '@/lib/api';
import type { AssigneeOption } from './request-form';

/** Categories and, when the member may list the team, active members to assign. */
export async function requestFormOptions(organizationId: string, permissions: readonly string[]) {
  const [categories, members] = await Promise.all([
    permissions.includes('service.read')
      ? apiGet<{ data: ServiceCategory[] }>('/catalog/categories', organizationId)
      : Promise.resolve({ body: null }),
    permissions.includes('users.read')
      ? apiGet<{ data: Member[] }>('/members', organizationId)
      : Promise.resolve({ body: null }),
  ]);
  const assignees: AssigneeOption[] | null = members.body
    ? members.body.data
        .filter((m) => m.status === 'active')
        .map((m) => ({ id: m.user.id, name: m.user.name }))
    : null;
  return { categories: categories.body?.data ?? [], assignees };
}
