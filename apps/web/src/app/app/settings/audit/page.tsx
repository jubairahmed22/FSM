import type { Metadata } from 'next';
import Link from 'next/link';
import { History, ShieldAlert } from 'lucide-react';
import type { AuditEvent } from '@fsm/contracts';
import { auditActionLabel } from '@fsm/domain';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { formatterFor } from '@/lib/format';

export const metadata: Metadata = { title: 'Audit log' };

const FILTERS = [
  { value: '', label: 'All events' },
  { value: 'organization', label: 'Organization and settings' },
  { value: 'invitation', label: 'Invitations' },
  { value: 'membership', label: 'Team access' },
  { value: 'availability', label: 'Time off and blocks' },
];

/** Readable one-line summary of the metadata the API recorded; values are already safe to show. */
function details(event: AuditEvent): string {
  const m = event.metadata as Record<string, unknown>;
  if (Array.isArray(m.changed)) return `Changed: ${(m.changed as string[]).join(', ')}`;
  if (typeof m.reason === 'string' && Array.isArray(m.conflicts)) return `Reason: ${m.reason}`;
  if (typeof m.title === 'string' && typeof m.name === 'string') return `${m.name}: ${m.title}`;
  const parts: string[] = [];
  if (typeof m.email === 'string') parts.push(m.email);
  if (typeof m.roleName === 'string') parts.push(`as ${m.roleName}`);
  const from = m.from as { roleName?: string } | undefined;
  const to = m.to as { roleName?: string } | undefined;
  if (from?.roleName && to?.roleName) parts.push(`${from.roleName} → ${to.roleName}`);
  return parts.join(' ');
}

export default async function AuditLogPage({
  searchParams,
}: {
  searchParams: Promise<{ cursor?: string; action?: string }>;
}) {
  const me = await requireMe('/app/settings/audit');
  const organization = await requireActiveOrganization(me);
  if (!organization.membership.permissions.includes('audit.read')) {
    return (
      <>
        <PageHeader title="Audit log" />
        <EmptyState
          icon={<ShieldAlert className="size-8" />}
          title="You do not have access to the audit log"
        >
          Owners and admins can see who changed what in this organization.
        </EmptyState>
      </>
    );
  }

  const { cursor, action } = await searchParams;
  const query = new URLSearchParams({ limit: '50' });
  if (cursor) query.set('cursor', cursor);
  if (action) query.set('action', action);
  const { body } = await apiGet<{ data: AuditEvent[]; nextCursor: string | null }>(
    `/audit-events?${query}`,
    organization.id,
  );
  const fmt = formatterFor(organization);

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Who did what, and when. Entries cannot be edited or deleted."
      />
      <form className="flex flex-wrap items-end gap-3" action="/app/settings/audit">
        <label className="flex flex-col gap-1 text-label font-medium">
          Show
          <select
            name="action"
            defaultValue={action ?? ''}
            className="h-10 rounded-md border border-border-strong bg-surface px-3 text-body"
          >
            {FILTERS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          className="h-10 rounded-md border border-border px-4 text-label font-medium hover:bg-surface-muted"
        >
          Apply
        </button>
      </form>

      {!body ? (
        <p role="alert" className="text-danger">
          The audit log could not be loaded. Reload to try again.
        </p>
      ) : body.data.length === 0 ? (
        <EmptyState icon={<History className="size-8" />} title="No events match">
          Try showing all events.
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full text-left text-body">
            <caption className="sr-only">Audit events, newest first</caption>
            <thead className="text-label text-secondary">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  When
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Who
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  What
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Details
                </th>
              </tr>
            </thead>
            <tbody>
              {body.data.map((event) => (
                <tr
                  key={event.id}
                  data-testid="audit-row"
                  className="border-t border-border align-top"
                >
                  <td className="whitespace-nowrap px-4 py-2">
                    <time dateTime={event.occurredAt}>{fmt.dateTime(event.occurredAt)}</time>
                  </td>
                  <td className="px-4 py-2">
                    {event.actor.name ?? (event.actor.type === 'system' ? 'System' : 'Unknown')}
                  </td>
                  <td className="px-4 py-2">
                    {auditActionLabel(event.action)}
                    <span className="block font-mono text-caption text-secondary">
                      {event.action}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-label">{details(event)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex gap-3">
        {cursor ? (
          <Link
            href={`/app/settings/audit${action ? `?action=${action}` : ''}`}
            className="text-label font-medium text-brand underline"
          >
            Newest events
          </Link>
        ) : null}
        {body?.nextCursor ? (
          <Link
            href={`/app/settings/audit?${new URLSearchParams({ ...(action ? { action } : {}), cursor: body.nextCursor })}`}
            className="text-label font-medium text-brand underline"
          >
            Older events
          </Link>
        ) : null}
      </div>
    </>
  );
}
