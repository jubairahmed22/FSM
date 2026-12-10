import type { Metadata } from 'next';
import Link from 'next/link';
import { Ban, CheckCircle2, Clock, Mail, XCircle } from 'lucide-react';
import type {
  NotificationMessage,
  NotificationPreference,
  NotificationSettings,
} from '@fsm/contracts';
import { EmptyState, PageHeader, StatusBadge, type StatusTone } from '@fsm/design-system';
import { filterControl, secondaryButton, textLink } from '@/components/ui';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { OrganizationControls } from './organization-controls';
import { MyPreferences } from './preferences';

export const metadata: Metadata = { title: 'Notifications' };

const TEMPLATE_LABELS: Record<NotificationMessage['template'], string> = {
  invitation: 'Team invitation',
  quote: 'Quote',
  invoice: 'Invoice',
  share: 'Shared photos or report',
  visit_staff: 'Visit change (team)',
  visit_customer: 'Visit change (customer)',
  quote_response: 'Quote response',
  test: 'Test email',
};

const STATUS: Record<
  NotificationMessage['status'],
  { label: string; tone: StatusTone; icon: React.ReactNode }
> = {
  queued: { label: 'Queued', tone: 'info', icon: <Clock className="size-3.5" /> },
  sent: { label: 'Sent', tone: 'success', icon: <CheckCircle2 className="size-3.5" /> },
  failed: { label: 'Failed', tone: 'danger', icon: <XCircle className="size-3.5" /> },
  suppressed: { label: 'Not sent', tone: 'neutral', icon: <Ban className="size-3.5" /> },
};

const SUPPRESS_REASONS: Record<NonNullable<NotificationMessage['suppressReason']>, string> = {
  opted_out: 'Recipient turned these emails off',
  no_address: 'No email address',
  disabled_by_organization: 'Turned off for this organization',
};

const STATUS_FILTERS = [
  { value: '', label: 'All' },
  { value: 'queued', label: 'Queued' },
  { value: 'sent', label: 'Sent' },
  { value: 'failed', label: 'Failed' },
  { value: 'suppressed', label: 'Not sent' },
];

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ cursor?: string; status?: string }>;
}) {
  const me = await requireMe('/app/settings/notifications');
  const organization = await requireActiveOrganization(me);
  const manager = organization.membership.permissions.includes('organization.settings.manage');
  const { cursor, status } = await searchParams;

  const prefs = await apiGet<{ preferences: NotificationPreference[] }>(
    '/me/notification-preferences',
    organization.id,
  );
  let settings: NotificationSettings | null = null;
  let log: { data: NotificationMessage[]; nextCursor: string | null } | null = null;
  if (manager) {
    const query = new URLSearchParams({ limit: '50' });
    if (cursor) query.set('cursor', cursor);
    if (status) query.set('status', status);
    const [s, l] = await Promise.all([
      apiGet<NotificationSettings>('/settings/notifications', organization.id),
      apiGet<{ data: NotificationMessage[]; nextCursor: string | null }>(
        `/notifications?${query}`,
        organization.id,
      ),
    ]);
    settings = s.body;
    log = l.body;
  }
  const fmt = new Intl.DateTimeFormat(organization.locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: organization.timezone,
  });

  return (
    <>
      <PageHeader
        title="Notifications"
        description="Choose which emails you get. Messages are sent in the background and never hold up your work."
      />
      <section aria-labelledby="mine" className="grid max-w-2xl gap-3">
        <h2 id="mine" className="text-heading-sm font-semibold">
          My notifications
        </h2>
        {prefs.body ? (
          <MyPreferences organizationId={organization.id} initial={prefs.body.preferences} />
        ) : (
          <p role="alert" className="text-danger">
            Your preferences could not be loaded. Reload to try again.
          </p>
        )}
      </section>

      {manager && settings ? (
        <section aria-labelledby="organization" className="grid max-w-2xl gap-3">
          <h2 id="organization" className="text-heading-sm font-semibold">
            Customer emails
          </h2>
          <OrganizationControls organizationId={organization.id} initial={settings} />
        </section>
      ) : null}

      {manager ? (
        <section aria-labelledby="log" className="grid gap-3">
          <h2 id="log" className="text-heading-sm font-semibold">
            Delivery log
          </h2>
          <form className="flex flex-wrap items-end gap-3" action="/app/settings/notifications">
            <label className="flex flex-col gap-1 text-label font-medium">
              Status
              <select name="status" defaultValue={status ?? ''} className={filterControl}>
                {STATUS_FILTERS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className={secondaryButton}>
              Apply
            </button>
          </form>
          {!log ? (
            <p role="alert" className="text-danger">
              The delivery log could not be loaded. Reload to try again.
            </p>
          ) : log.data.length === 0 ? (
            <EmptyState icon={<Mail className="size-8" />} title="No emails yet">
              Emails your team and customers are sent will be listed here.
            </EmptyState>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border bg-surface">
              <table className="w-full text-left text-body">
                <caption className="sr-only">Emails, newest first</caption>
                <thead className="text-label text-secondary">
                  <tr>
                    <th scope="col" className="px-4 py-2 font-medium">
                      When
                    </th>
                    <th scope="col" className="px-4 py-2 font-medium">
                      Email
                    </th>
                    <th scope="col" className="px-4 py-2 font-medium">
                      To
                    </th>
                    <th scope="col" className="px-4 py-2 font-medium">
                      Status
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {log.data.map((m) => (
                    <tr
                      key={m.id}
                      data-testid="notification-row"
                      className="border-t border-border align-top"
                    >
                      <td className="whitespace-nowrap px-4 py-2">
                        <time dateTime={m.createdAt}>{fmt.format(new Date(m.createdAt))}</time>
                      </td>
                      <td className="px-4 py-2">{TEMPLATE_LABELS[m.template]}</td>
                      <td className="px-4 py-2">
                        {m.recipient.name ?? m.recipient.email ?? '—'}
                        {m.recipient.name && m.recipient.email ? (
                          <span className="block text-label text-secondary">
                            {m.recipient.email}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-4 py-2">
                        <StatusBadge tone={STATUS[m.status].tone} icon={STATUS[m.status].icon}>
                          {STATUS[m.status].label}
                        </StatusBadge>
                        {m.suppressReason ? (
                          <span className="block text-label text-secondary">
                            {SUPPRESS_REASONS[m.suppressReason]}
                          </span>
                        ) : null}
                        {m.status === 'failed' && m.lastError ? (
                          <span className="block text-label text-secondary">
                            {m.attempts} {m.attempts === 1 ? 'attempt' : 'attempts'}: {m.lastError}
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex gap-3">
            {cursor ? (
              <Link
                href={`/app/settings/notifications${status ? `?status=${status}` : ''}`}
                className={textLink}
              >
                Newest emails
              </Link>
            ) : null}
            {log?.nextCursor ? (
              <Link
                href={`/app/settings/notifications?${new URLSearchParams({ ...(status ? { status } : {}), cursor: log.nextCursor })}`}
                className={textLink}
              >
                Older emails
              </Link>
            ) : null}
          </div>
        </section>
      ) : null}
    </>
  );
}
