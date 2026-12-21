import type { Metadata } from 'next';
import Link from 'next/link';
import { Bell } from 'lucide-react';
import type { AlertList } from '@fsm/contracts';
import { EmptyState } from '@fsm/design-system';
import { AlertFeed } from '@/components/alerts';
import { textLink } from '@/components/ui';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';

export const metadata: Metadata = { title: 'Alerts' };

/** PRD 14.1 Notifications tab: changes to the technician's visits, each opening the visit. */
export default async function FieldAlertsPage() {
  const me = await requireMe('/field/notifications');
  const organization = await requireActiveOrganization(me);
  const { body } = await apiGet<AlertList>('/me/alerts?limit=30', organization.id);
  return (
    <>
      <h1 className="mb-4 text-title font-semibold">Alerts</h1>
      {!body ? (
        <p role="alert" className="text-body text-danger">
          Your alerts could not be loaded. Check your connection and reload.
        </p>
      ) : body.data.length === 0 ? (
        <EmptyState icon={<Bell className="size-8" />} title="You're all caught up">
          When a visit of yours is booked, moved or cancelled, it shows up here.
        </EmptyState>
      ) : (
        <AlertFeed organizationId={organization.id} locale={organization.locale} initial={body} />
      )}
      <p className="mt-6 text-label text-secondary">
        Choose which of these also come by email in{' '}
        <Link href="/field/profile" className={textLink}>
          Profile
        </Link>
        .
      </p>
    </>
  );
}
