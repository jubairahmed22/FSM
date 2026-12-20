import { redirect } from 'next/navigation';

/** The field app opens on today's work, so a bare link or bookmark never dead-ends. */
export default function Index() {
  redirect('/field/today');
}
