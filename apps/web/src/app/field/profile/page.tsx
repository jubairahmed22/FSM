import type { Metadata } from 'next';
import Link from 'next/link';
import { ChevronRight, Monitor, RefreshCw } from 'lucide-react';
import type { NotificationPreference } from '@fsm/contracts';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { hasOfficeAccess } from '@/lib/navigation';
import { MyPreferences } from '../../app/settings/notifications/preferences';
import { FieldSignOut } from '../field-runtime';
import { WorkspaceSwitcher } from './workspace-switcher';

export const metadata: Metadata = { title: 'Profile' };

const row =
  'flex min-h-[var(--fsm-touch-target)] items-center gap-3 rounded-md border border-border bg-surface px-4 py-3 hover:border-brand';

/** PRD 14.1 Profile tab: who is signed in, which emails they get, this device, and sign out. */
export default async function FieldProfilePage() {
  const me = await requireMe('/field/profile');
  const organization = await requireActiveOrganization(me);
  const prefs = await apiGet<{ preferences: NotificationPreference[] }>(
    '/me/notification-preferences',
    organization.id,
  );
  const office = hasOfficeAccess(organization.membership.permissions);

  return (
    <div className="grid gap-6">
      <h1 className="text-title font-semibold">Profile</h1>

      <section
        aria-labelledby="account"
        className="grid gap-1 rounded-lg border border-border bg-surface p-4"
      >
        <h2 id="account" className="sr-only">
          Account
        </h2>
        <p className="text-body font-semibold" data-testid="profile-name">
          {me.user.name}
        </p>
        <p className="break-all text-label text-secondary">{me.user.email}</p>
        <p className="text-label text-secondary">
          {organization.membership.role.name} at {organization.displayName}
        </p>
        {me.memberships.length > 1 ? (
          <WorkspaceSwitcher
            current={organization.id}
            options={me.memberships.map((m) => ({ id: m.organizationId, name: m.displayName }))}
          />
        ) : null}
      </section>

      <section aria-labelledby="emails" className="grid gap-3">
        <h2 id="emails" className="text-heading-sm font-semibold">
          Email me about
        </h2>
        {prefs.body ? (
          <MyPreferences organizationId={organization.id} initial={prefs.body.preferences} />
        ) : (
          <p role="alert" className="text-danger">
            Your email choices could not be loaded. Reload to try again.
          </p>
        )}
        <p className="text-label text-secondary">
          Alerts in the app always show, whatever you choose here.
        </p>
      </section>

      <section aria-labelledby="device" className="grid gap-2">
        <h2 id="device" className="text-heading-sm font-semibold">
          This device
        </h2>
        <Link href="/field/sync" className={row}>
          <RefreshCw aria-hidden="true" className="size-5 text-secondary" />
          <span className="flex-1 font-medium">Sync status</span>
          <ChevronRight aria-hidden="true" className="size-5 text-secondary" />
        </Link>
        {office ? (
          <Link href="/app/overview" className={row}>
            <Monitor aria-hidden="true" className="size-5 text-secondary" />
            <span className="flex-1 font-medium">Open the office app</span>
            <ChevronRight aria-hidden="true" className="size-5 text-secondary" />
          </Link>
        ) : null}
      </section>

      <FieldSignOut />
    </div>
  );
}
