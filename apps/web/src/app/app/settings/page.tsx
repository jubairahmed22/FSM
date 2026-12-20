import { redirect } from 'next/navigation';

/** Settings opens on the business profile, so a bare link or bookmark never dead-ends. */
export default function Index() {
  redirect('/app/settings/business');
}
