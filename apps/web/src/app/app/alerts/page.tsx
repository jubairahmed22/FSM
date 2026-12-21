import type { Metadata } from 'next';
import { Bell } from 'lucide-react';
import type { AlertList } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { AlertFeed } from '@/components/alerts';
import { textLink } from '@/components/ui';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Alerts' };

/** The signed-in member's alerts: what happened that concerns them, each opening where to act. */
export default async function AlertsPage() {
  const me = await requireMe('/app/alerts');
  const organization = await requireActiveOrganization(me);
  const { body } = await apiGet<AlertList>('/me/alerts?limit=30', organization.id);

  return (
    <>
      <PageHeader
        title="Alerts"
        description="Updates that need you: answers to quotes, new requests, payments and visit changes."
      />
      {!body ? (
        <p role="alert" className="text-danger">
          Your alerts could not be loaded. Reload to try again.
        </p>
      ) : body.data.length === 0 ? (
        <EmptyState icon={<Bell className="size-8" />} title="You're all caught up">
          New requests, quote answers, payments and visit changes for you will appear here.
        </EmptyState>
      ) : (
        <AlertFeed organizationId={organization.id} locale={organization.locale} initial={body} />
      )}
      <p className="mt-6 text-label text-secondary">
        Choose which of these also come by email under{' '}
        <Link href="/app/settings/notifications" className={textLink}>
          My notifications
        </Link>
        .
      </p>
    </>
  );
}
