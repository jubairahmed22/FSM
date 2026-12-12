import type { Metadata } from 'next';
import Link from 'next/link';
import type { CollaborationSummary } from '@fsm/contracts';
import { apiGet, requireMe } from '@/lib/api';
import { OnboardingForm } from './onboarding-form';

export const metadata: Metadata = { title: 'Set up your workspace' };

export default async function OnboardingPage() {
  const me = await requireMe('/onboarding');
  // VIS-020: someone invited to a single project needs no workspace of their own.
  const shared =
    (await apiGet<{ data: CollaborationSummary[] }>('/collaborations')).body?.data ?? [];
  return (
    <main id="main" className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-lg">
        <p className="mb-6 text-center text-title font-semibold text-brand">FSM</p>
        {shared.length > 0 ? (
          <p className="mb-4 rounded-lg border border-border bg-surface p-4 text-body">
            {shared.length === 1 ? 'A project is' : `${shared.length} projects are`} shared with
            you.{' '}
            <Link href="/collaborate" className="font-medium text-brand underline">
              Open shared projects
            </Link>
          </p>
        ) : null}
        <div className="rounded-lg border border-border bg-surface p-6">
          <OnboardingForm
            firstName={me.user.name.split(' ')[0] ?? me.user.name}
            hasWorkspaces={me.memberships.length > 0}
          />
        </div>
      </div>
    </main>
  );
}
