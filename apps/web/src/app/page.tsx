import { redirect } from 'next/navigation';
import { requireActiveOrganization, requireMe } from '@/lib/api';
import { homePath } from '@/lib/navigation';

/** The site root sends each member to where they work: the office overview, or Today for technicians. */
export default async function Home() {
  const me = await requireMe('/');
  const organization = await requireActiveOrganization(me);
  redirect(homePath(organization.membership.permissions));
}
