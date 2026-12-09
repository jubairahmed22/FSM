import type { Metadata } from 'next';
import { getMe } from '@/lib/api';
import { AcceptInvitation } from './accept-invitation';

export const metadata: Metadata = { title: 'Join a team' };

export default async function InvitePage() {
  const me = await getMe();
  return (
    <main id="main" className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <p className="mb-6 text-center text-title font-semibold text-brand">FSM</p>
        <div className="rounded-lg border border-border bg-surface p-6">
          <AcceptInvitation signedInEmail={me?.user.email ?? null} />
        </div>
      </div>
    </main>
  );
}
