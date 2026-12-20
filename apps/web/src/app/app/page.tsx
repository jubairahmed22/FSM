import { redirect } from 'next/navigation';

/** `/app` on its own goes to the overview, so a bare link or bookmark never dead-ends. */
export default function AppIndex() {
  redirect('/app/overview');
}
