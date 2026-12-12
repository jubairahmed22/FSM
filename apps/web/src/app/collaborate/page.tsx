import type { Metadata } from 'next';
import Link from 'next/link';
import type { CollaborationSummary } from '@fsm/contracts';
import { apiGet, requireMe } from '@/lib/api';
import { CollaborateShell } from './shell';

export const metadata: Metadata = { title: 'Projects shared with you' };

export default async function CollaborationsPage() {
  const me = await requireMe('/collaborate');
  const { body } = await apiGet<{ data: CollaborationSummary[] }>('/collaborations');
  const shared = body?.data ?? [];
  return (
    <CollaborateShell>
      <div className="grid gap-4 rounded-lg border border-border bg-surface p-6">
        <h1 className="text-title font-semibold">Projects shared with you</h1>
        <p className="text-caption text-secondary">Signed in as {me.user.email}</p>
        {shared.length === 0 ? (
          <p className="text-body text-secondary">No projects are shared with you at the moment.</p>
        ) : (
          <ul className="grid gap-2">
            {shared.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/collaborate/${c.id}`}
                  className="grid gap-0.5 rounded-md border border-border p-3 hover:bg-surface-muted"
                >
                  <span className="font-medium">{c.projectName}</span>
                  <span className="text-caption text-secondary">{c.organizationName}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {me.memberships.length > 0 ? (
          <Link href="/app/overview" className="text-label font-medium text-brand underline">
            Go to your workspace
          </Link>
        ) : null}
      </div>
    </CollaborateShell>
  );
}
