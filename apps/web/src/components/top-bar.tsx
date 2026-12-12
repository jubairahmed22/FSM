'use client';

import { useRouter } from 'next/navigation';
import { Building2, LogOut } from 'lucide-react';
import type { Me } from '@fsm/contracts';
import { sendJson, setActiveOrganization } from '@/lib/client-api';
import { clearFieldCache } from '@/lib/field-cache';
import { QuickCreate } from './quick-create';

/** Organization switcher and account actions (PRD 4.3 top bar). */
export function TopBar({
  me,
  activeOrganizationId,
  roleName,
  permissions,
}: {
  me: Me;
  activeOrganizationId: string;
  roleName: string;
  permissions: readonly string[];
}) {
  const router = useRouter();

  function switchOrganization(value: string) {
    if (value === '__new') {
      router.push('/onboarding');
      return;
    }
    setActiveOrganization(value);
    router.refresh();
  }

  async function signOut() {
    await sendJson('/api/auth/sign-out', {});
    await clearFieldCache();
    router.push('/sign-in');
    router.refresh();
  }

  return (
    <header className="flex h-14 items-center gap-3 border-b border-border bg-surface px-4 md:px-6">
      <span className="font-semibold text-brand md:hidden">FSM</span>
      <label className="flex min-w-0 items-center gap-2">
        <Building2 aria-hidden="true" className="size-4 shrink-0 text-secondary" />
        <span className="sr-only">Workspace</span>
        <select
          data-testid="org-switcher"
          value={activeOrganizationId}
          onChange={(e) => switchOrganization(e.target.value)}
          className="h-9 min-w-0 max-w-56 truncate rounded-md border border-border bg-surface px-2 text-label font-medium"
        >
          {me.memberships.map((m) => (
            <option key={m.organizationId} value={m.organizationId}>
              {m.displayName}
            </option>
          ))}
          <option value="__new">+ New workspace</option>
        </select>
      </label>
      <div className="ml-auto flex items-center gap-3">
        <QuickCreate permissions={permissions} />
        <p className="hidden text-right text-label leading-tight sm:block">
          <span className="block font-medium" data-testid="user-name">
            {me.user.name}
          </span>
          <span className="block text-caption text-secondary">{roleName}</span>
        </p>
        <button
          type="button"
          onClick={signOut}
          className="inline-flex h-9 items-center gap-2 rounded-md border border-border px-3 text-label font-medium hover:bg-surface-muted"
        >
          <LogOut aria-hidden="true" className="size-4" />
          Sign out
        </button>
      </div>
    </header>
  );
}
