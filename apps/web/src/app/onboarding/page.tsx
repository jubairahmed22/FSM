import type { Metadata } from 'next';
import { requireMe } from '@/lib/api';
import { OnboardingForm } from './onboarding-form';

export const metadata: Metadata = { title: 'Set up your workspace' };

export default async function OnboardingPage() {
  const me = await requireMe('/onboarding');
  return (
    <main id="main" className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-lg">
        <p className="mb-6 text-center text-title font-semibold text-brand">FSM</p>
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
