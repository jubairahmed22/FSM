import { redirect } from 'next/navigation';

/** Photo reports live on their project; the bare path goes to Reports, so a bare link or bookmark never dead-ends. */
export default function Index() {
  redirect('/app/insights');
}
