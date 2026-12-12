import type { Metadata } from 'next';
import Link from 'next/link';
import type { Collaboration } from '@fsm/contracts';
import { apiGet, requireMe } from '@/lib/api';
import { CollaborateShell } from '../shell';
import { CollaborationView } from './collaboration-view';

export const metadata: Metadata = { title: 'Shared project' };

export default async function CollaborationPage({
  params,
}: {
  params: Promise<{ collaborationId: string }>;
}) {
  const { collaborationId } = await params;
  await requireMe(`/collaborate/${collaborationId}`);
  const { body } = await apiGet<Collaboration>(`/collaborations/${collaborationId}`);
  if (!body) {
    return (
      <CollaborateShell>
        <div className="grid gap-3 rounded-lg border border-border bg-surface p-6">
          <h1 className="text-title font-semibold">Project not available</h1>
          <p className="text-body text-secondary">
            This project is no longer shared with you. Ask the person who invited you if you think
            this is a mistake.
          </p>
          <Link href="/collaborate" className="text-label font-medium text-brand underline">
            Projects shared with you
          </Link>
        </div>
      </CollaborateShell>
    );
  }
  return (
    <CollaborateShell wide>
      <CollaborationView initial={body} />
    </CollaborateShell>
  );
}
