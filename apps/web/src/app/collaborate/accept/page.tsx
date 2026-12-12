import type { Metadata } from 'next';
import { getMe } from '@/lib/api';
import { CollaborateShell } from '../shell';
import { AcceptCollaboration } from './accept-collaboration';

export const metadata: Metadata = { title: 'Project invitation' };

export default async function AcceptCollaborationPage() {
  const me = await getMe();
  return (
    <CollaborateShell>
      <div className="rounded-lg border border-border bg-surface p-6">
        <AcceptCollaboration signedInEmail={me?.user.email ?? null} />
      </div>
    </CollaborateShell>
  );
}
