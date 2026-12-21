import { redirect } from 'next/navigation';
import { requireActiveOrganization, requireMe } from '@/lib/api';
import { homePath } from '@/lib/navigation';

/** `/app` on its own goes to the member's start page, so a bare link or bookmark never dead-ends. */
export default async function AppIndex() {
  const me = await requireMe('/');
  const organization = await requireActiveOrganization(me);
  redirect(homePath(organization.membership.permissions));
}
