import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Pencil } from 'lucide-react';
import type { AssetDetail } from '@fsm/contracts';
import { instantToWallTime } from '@fsm/domain';
import { PageHeader } from '@fsm/design-system';
import { secondaryButton } from '@/components/ui';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { formatterFor } from '@/lib/format';
import { JobStatusBadge } from '../../jobs/status';
import { ASSET_EVENT_LABELS, WarrantyBadge } from '../status';
import { ArchiveAssetButton, RecordEventForm } from './asset-actions';

export const metadata: Metadata = { title: 'Equipment' };

/** The current date in a time zone; evaluated per request. */
function todayIn(timeZone: string) {
  return instantToWallTime(Date.now(), timeZone).date;
}

export default async function AssetPage({ params }: { params: Promise<{ assetId: string }> }) {
  const { assetId } = await params;
  const me = await requireMe(`/app/assets/${assetId}`);
  const organization = await requireActiveOrganization(me);
  const can = (p: string) => organization.membership.permissions.includes(p);
  const { body: a } = await apiGet<AssetDetail>(`/assets/${assetId}`, organization.id);
  if (!a) notFound();
  const dates = formatterFor(organization);
  const day = (iso: string) => dates.day(iso);
  const canEdit = can('customer.update');
  const linkedJobs = a.history.flatMap((h) =>
    h.kind === 'job' ? [{ id: h.job.id, number: h.job.number }] : [],
  );
  const facts: [string, string][] = [
    ['Customer', a.customer.name],
    ['Location', a.serviceLocation.label],
    ['Type', a.category],
    ['Manufacturer', a.manufacturer],
    ['Model', a.model],
    ['Serial number', a.serialNumber],
    ['Installed', a.installedOn ? day(a.installedOn) : ''],
    ['Warranty ends', a.warrantyExpiresOn ? day(a.warrantyExpiresOn) : ''],
    ['Last serviced', a.lastServicedOn ? day(a.lastServicedOn) : 'Not yet'],
  ];

  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-2 text-label">
        <Link
          href={`/app/customers/${a.customer.id}?tab=equipment`}
          className="text-brand underline"
        >
          {a.customer.name}
        </Link>
      </nav>
      <PageHeader
        title={a.name}
        actions={
          canEdit ? (
            <div className="flex flex-wrap justify-end gap-2">
              {a.status === 'active' ? (
                <Link href={`/app/assets/${a.id}/edit`} className={secondaryButton}>
                  <Pencil aria-hidden="true" className="size-4" />
                  Edit
                </Link>
              ) : null}
              <ArchiveAssetButton organizationId={organization.id} asset={a} />
            </div>
          ) : null
        }
      />
      <div className="mb-6" data-testid="asset-warranty">
        <WarrantyBadge asset={a} />
      </div>
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <section aria-labelledby="history-heading" className="grid content-start gap-3">
          <h2 id="history-heading" className="text-title-sm font-semibold">
            Service history
          </h2>
          {a.history.length === 0 ? (
            <p className="text-secondary">
              Jobs that work on this equipment, and service recorded on it, appear here.
            </p>
          ) : (
            <ol className="grid gap-3" aria-label="Service history, newest first">
              {a.history.map((h) => (
                <li
                  key={h.kind === 'job' ? `job-${h.job.id}` : h.id}
                  data-testid="asset-history-entry"
                  className="rounded-md border border-border bg-surface p-3"
                >
                  <p className="text-label text-secondary">
                    <time dateTime={h.on}>{day(h.on)}</time>
                    {h.kind === 'event' ? ` · ${ASSET_EVENT_LABELS[h.type]}` : ' · Job'}
                    {h.kind === 'event' && h.recordedBy ? ` · ${h.recordedBy.name}` : ''}
                  </p>
                  {h.kind === 'job' ? (
                    <p className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/app/jobs/${h.job.id}`}
                        className="font-medium text-brand underline"
                      >
                        {h.job.number} · {h.job.title}
                      </Link>
                      <JobStatusBadge status={h.job.status} />
                    </p>
                  ) : (
                    <>
                      <p className="whitespace-pre-wrap text-body">{h.description}</p>
                      {h.job ? (
                        <p className="text-label">
                          On{' '}
                          <Link href={`/app/jobs/${h.job.id}`} className="text-brand underline">
                            {h.job.number}
                          </Link>
                        </p>
                      ) : null}
                    </>
                  )}
                </li>
              ))}
            </ol>
          )}
        </section>
        <div className="grid content-start gap-6">
          <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-2 rounded-lg border border-border bg-surface p-4 text-label">
            {facts
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-secondary">{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
          </dl>
          {a.notes ? (
            <section
              aria-labelledby="notes-heading"
              className="rounded-lg border border-border bg-surface p-4"
            >
              <h2 id="notes-heading" className="text-title-sm font-semibold">
                Notes
              </h2>
              <p className="whitespace-pre-wrap text-body">{a.notes}</p>
            </section>
          ) : null}
          {canEdit && a.status === 'active' ? (
            <RecordEventForm
              organizationId={organization.id}
              asset={a}
              today={todayIn(organization.timezone)}
              jobs={linkedJobs}
            />
          ) : null}
        </div>
      </div>
    </>
  );
}
