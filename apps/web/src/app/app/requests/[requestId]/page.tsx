import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Briefcase, FileText, Pencil } from 'lucide-react';
import type { Request } from '@fsm/contracts';
import { PageHeader } from '@fsm/design-system';
import { DeliveryStatus } from '@/components/delivery-status';
import { primaryButton, secondaryButton } from '@/components/ui';
import { LinkedJobs } from '../../jobs/linked-jobs';
import { LinkedQuotes } from '../../quotes/linked-quotes';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import {
  FollowUpOverdueBadge,
  REQUEST_SOURCE_LABELS,
  RequestStatusBadge,
  WINDOW_LABELS,
} from '../status';
import { StatusActions } from './status-actions';
import { displayFormatOf } from '@/lib/format';
import { formatterFor } from '@/lib/format';

export const metadata: Metadata = { title: 'Request' };

export default async function RequestPage({ params }: { params: Promise<{ requestId: string }> }) {
  const { requestId } = await params;
  const me = await requireMe(`/app/requests/${requestId}`);
  const organization = await requireActiveOrganization(me);
  const { body: r } = await apiGet<Request>(`/requests/${requestId}`, organization.id);
  if (!r) notFound();
  const permissions = organization.membership.permissions;
  const canUpdate = permissions.includes('request.update');
  // REQ-003: the quote path; quoting is open while the request is still open (C-5).
  const canQuote =
    permissions.includes('quote.create') &&
    permissions.includes('request.convert') &&
    ['new', 'contacted', 'qualified', 'quoted'].includes(r.status);
  // REQ-003: the job path converts the request.
  const canCreateJob =
    permissions.includes('job.create') &&
    permissions.includes('request.convert') &&
    ['new', 'contacted', 'qualified', 'quoted'].includes(r.status);
  const dates = formatterFor(organization);
  const fmt = (iso: string) => dates.dateTime(iso);
  const preferred = r.preferredDate ? dates.day(r.preferredDate, 'full') : null;

  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-2 text-label">
        <Link href="/app/requests" className="text-brand underline">
          Requests
        </Link>
      </nav>
      <PageHeader
        title={`${r.number} · ${r.title}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {canQuote ? (
              <Link href={`/app/quotes/new?requestId=${r.id}`} className={primaryButton}>
                <FileText aria-hidden="true" className="size-4" />
                Create quote
              </Link>
            ) : null}
            {canCreateJob ? (
              <Link
                href={`/app/jobs/new?requestId=${r.id}`}
                className={canQuote ? secondaryButton : primaryButton}
              >
                <Briefcase aria-hidden="true" className="size-4" />
                Create job
              </Link>
            ) : null}
            {canUpdate && r.status !== 'converted' ? (
              <Link href={`/app/requests/${r.id}/edit`} className={secondaryButton}>
                <Pencil aria-hidden="true" className="size-4" />
                Edit
              </Link>
            ) : null}
          </div>
        }
      />
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <span data-testid="request-status">
          <RequestStatusBadge status={r.status} />
        </span>
        <span className="text-label text-secondary">since {fmt(r.statusChangedAt)}</span>
        {r.followUpOverdue ? <FollowUpOverdueBadge /> : null}
      </div>
      {canUpdate ? (
        <section aria-label="Status actions" className="mb-6">
          <StatusActions
            organizationId={organization.id}
            request={r}
            canReopen={permissions.includes('request.reopen')}
          />
        </section>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <section
          aria-labelledby="details-heading"
          className="rounded-lg border border-border bg-surface p-4"
        >
          <h2 id="details-heading" className="mb-2 text-title-sm font-semibold">
            Details
          </h2>
          <p className="whitespace-pre-line text-body">
            {r.description || <span className="text-secondary">No details yet.</span>}
          </p>
          {r.serviceLocation ? (
            <div className="mt-4 border-t border-border pt-3 text-body">
              <h3 className="text-label font-medium text-secondary">Service location</h3>
              <p>{r.serviceLocation.label}</p>
              {r.serviceLocation.accessInstructions ? (
                <p className="mt-1 text-label">Access: {r.serviceLocation.accessInstructions}</p>
              ) : null}
            </div>
          ) : null}
        </section>
        <dl className="grid content-start grid-cols-[8rem_1fr] gap-x-3 gap-y-2 rounded-lg border border-border bg-surface p-4 text-label">
          <dt className="text-secondary">Customer</dt>
          <dd>
            <Link
              href={`/app/customers/${r.customer.id}`}
              className="font-medium text-brand underline"
            >
              {r.customer.name}
            </Link>
          </dd>
          <dt className="text-secondary">Assigned to</dt>
          <dd data-testid="request-assignee">{r.assignee?.name ?? 'Unassigned'}</dd>
          <dt className="text-secondary">Category</dt>
          <dd>{r.serviceCategory?.name ?? '—'}</dd>
          <dt className="text-secondary">Preferred</dt>
          <dd>
            {preferred ?? 'No date'} · {WINDOW_LABELS[r.preferredWindow]}
          </dd>
          <dt className="text-secondary">Follow up</dt>
          <dd data-testid="request-follow-up">
            {r.followUpOn ? dates.day(r.followUpOn, 'full') : 'Not set'}
          </dd>
          <dt className="text-secondary">Source</dt>
          <dd>{REQUEST_SOURCE_LABELS[r.source]}</dd>
          <dt className="text-secondary">Received</dt>
          <dd>
            {fmt(r.createdAt)}
            {r.createdBy ? ` by ${r.createdBy.name}` : ''}
          </dd>
          {r.acknowledgement ? (
            <>
              <dt className="text-secondary">Receipt email</dt>
              <dd data-testid="request-acknowledgement">
                <DeliveryStatus
                  status={r.acknowledgement.status}
                  suppressReason={r.acknowledgement.suppressReason}
                />
                {r.acknowledgement.sentAt ? (
                  <span className="block text-label text-secondary">
                    {fmt(r.acknowledgement.sentAt)}
                  </span>
                ) : null}
              </dd>
            </>
          ) : null}
        </dl>
      </div>
      {permissions.includes('quote.read') ? (
        <section aria-labelledby="quotes-heading" className="mt-6">
          <h2 id="quotes-heading" className="mb-2 text-title-sm font-semibold">
            Quotes
          </h2>
          <LinkedQuotes
            organizationId={organization.id}
            locale={organization.locale}
            filter={{ requestId: r.id }}
            emptyText="Quotes created from this request appear here."
          />
        </section>
      ) : null}
      {permissions.includes('job.read') ? (
        <section aria-labelledby="jobs-heading" className="mt-6">
          <h2 id="jobs-heading" className="mb-2 text-title-sm font-semibold">
            Jobs
          </h2>
          <LinkedJobs
            organizationId={organization.id}
            format={displayFormatOf(organization)}
            filter={{ requestId: r.id }}
            emptyText="Jobs created from this request appear here."
          />
        </section>
      ) : null}
    </>
  );
}
