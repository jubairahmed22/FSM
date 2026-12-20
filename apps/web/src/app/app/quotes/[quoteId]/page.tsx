import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Eye, Pencil } from 'lucide-react';
import type { Customer, Quote, QuoteRevisionSummary } from '@fsm/contracts';
import { checkQuoteAction } from '@fsm/domain';
import { PageHeader } from '@fsm/design-system';
import { formatMoney, secondaryButton } from '@/components/ui';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { ITEM_TYPE_LABELS, QuoteStatusBadge } from '../status';
import { LinkedJobs } from '../../jobs/linked-jobs';
import { ConvertToJobAction } from './convert-action';
import { ApprovalPanel } from './approval-panel';
import { DepositPanel } from './deposit-panel';
import { SharingActions } from './sharing-actions';
import { VoidQuoteAction } from './void-action';
import { displayFormatOf } from '@/lib/format';
import { formatterFor } from '@/lib/format';
import { instantToWallTime } from '@fsm/domain';

export const metadata: Metadata = { title: 'Quote' };

/** The current date in a time zone; evaluated per request. */
function todayIn(timeZone: string) {
  return instantToWallTime(Date.now(), timeZone).date;
}

export default async function QuotePage({ params }: { params: Promise<{ quoteId: string }> }) {
  const { quoteId } = await params;
  const me = await requireMe(`/app/quotes/${quoteId}`);
  const organization = await requireActiveOrganization(me);
  const permissions = organization.membership.permissions;
  const [{ body: q }, revisions] = await Promise.all([
    apiGet<Quote>(`/quotes/${quoteId}`, organization.id),
    apiGet<{ data: QuoteRevisionSummary[] }>(`/quotes/${quoteId}/revisions`, organization.id),
  ]);
  if (!q) notFound();
  const customer = permissions.includes('customer.read')
    ? (await apiGet<Customer>(`/customers/${q.customer.id}`, organization.id)).body
    : null;
  const canEdit = q.status === 'draft' && permissions.includes('quote.create');
  const canVoid = permissions.includes('quote.void') && checkQuoteAction(q.status, 'void').ok;
  const money = (amount: string, unitPrice = false) =>
    formatMoney(amount, q.currency, organization.locale, { unitPrice });
  const dates = formatterFor(organization);
  const date = (iso: string) => dates.day(iso);
  const fmt = (iso: string) => dates.dateTime(iso);
  const showCost = q.lines.some((l) => l.unitCost);
  const canApprove = permissions.includes('quote.approve_internal');
  const approval = q.internalApproval;
  const showApproval = approval.required && checkQuoteAction(q.status, 'send').ok;
  const awaitingApproval = showApproval && !approval.approved;

  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-2 text-label">
        <Link href="/app/quotes" className="text-brand underline">
          Quotes
        </Link>
      </nav>
      <PageHeader
        title={`${q.number} · ${q.title}`}
        actions={
          <div className="flex flex-wrap justify-end gap-2">
            {q.status === 'approved' && permissions.includes('job.create') ? (
              <ConvertToJobAction organizationId={organization.id} quote={q} />
            ) : null}
            <SharingActions
              organizationId={organization.id}
              quote={q}
              customerEmail={customer?.email ?? null}
              canSend={permissions.includes('quote.send')}
              sendBlocked={awaitingApproval && !canApprove}
              canRevise={permissions.includes('quote.create')}
            />
            {q.status === 'draft' ? (
              <Link href={`/app/quotes/${q.id}/preview`} className={secondaryButton}>
                <Eye aria-hidden="true" className="size-4" />
                Preview
              </Link>
            ) : null}
            {canEdit ? (
              <Link href={`/app/quotes/${q.id}/edit`} className={secondaryButton}>
                <Pencil aria-hidden="true" className="size-4" />
                Edit
              </Link>
            ) : null}
            {canVoid ? <VoidQuoteAction organizationId={organization.id} quote={q} /> : null}
          </div>
        }
      />
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <span data-testid="quote-status">
          <QuoteStatusBadge status={q.status} />
        </span>
        <span className="text-label text-secondary">since {fmt(q.statusChangedAt)}</span>
        {q.status === 'draft' ? (
          <span className="text-label text-secondary">
            · Drafts are not visible to the customer until you send them.
          </span>
        ) : null}
      </div>
      {showApproval && approval.threshold ? (
        <ApprovalPanel
          organizationId={organization.id}
          quote={q}
          thresholdText={money(approval.threshold)}
          approvedAtText={approval.approvedAt ? fmt(approval.approvedAt) : null}
          requestedAtText={approval.requestedAt ? fmt(approval.requestedAt) : null}
          canApprove={canApprove}
          canRequest={permissions.includes('quote.create')}
        />
      ) : null}
      {q.voidReason ? (
        <p className="mb-6 rounded-md border border-border bg-surface-muted p-3 text-body">
          <span className="font-medium">Voided:</span> {q.voidReason}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="grid content-start gap-6">
          <section
            aria-labelledby="lines-heading"
            className="overflow-x-auto rounded-lg border border-border bg-surface"
          >
            <h2 id="lines-heading" className="px-4 pt-3 text-title-sm font-semibold">
              Line items
            </h2>
            {q.lines.length === 0 ? (
              <p className="px-4 py-3 text-body text-secondary">No lines yet.</p>
            ) : (
              <table className="w-full text-left text-body">
                <caption className="sr-only">Line items</caption>
                <thead className="text-label text-secondary">
                  <tr>
                    <th scope="col" className="px-4 py-2 font-medium">
                      Item
                    </th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">
                      Qty
                    </th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">
                      Unit price
                    </th>
                    {showCost ? (
                      <th
                        scope="col"
                        className="hidden px-4 py-2 text-right font-medium md:table-cell"
                      >
                        Unit cost
                      </th>
                    ) : null}
                    <th scope="col" className="px-4 py-2 text-right font-medium">
                      Amount
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {q.lines.map((l) => (
                    <tr
                      key={l.id}
                      data-testid="quote-line"
                      className="border-t border-border align-top"
                    >
                      <td className="px-4 py-2">
                        <span className="font-medium">{l.name}</span>
                        <span className="ml-2 text-caption text-secondary">
                          {l.optional ? 'Optional · ' : ''}
                          {ITEM_TYPE_LABELS[l.itemType]}
                          {l.taxTreatment === 'exempt' ? ' · tax exempt' : ''}
                          {l.priceBook ? ` · price book: ${l.priceBook.name}` : ''}
                        </span>
                        {l.description ? (
                          <span className="block whitespace-pre-line text-label text-secondary">
                            {l.description}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {l.quantity} {l.unit !== 'each' ? l.unit : ''}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {money(l.unitPrice, true)}
                      </td>
                      {showCost ? (
                        <td className="hidden px-4 py-2 text-right tabular-nums text-secondary md:table-cell">
                          {l.unitCost ? money(l.unitCost, true) : '—'}
                        </td>
                      ) : null}
                      <td className="px-4 py-2 text-right tabular-nums">
                        {l.optional ? `+${money(l.lineTotal)}` : money(l.lineTotal)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <dl
              aria-label="Totals"
              data-testid="quote-totals"
              className="ml-auto grid max-w-xs grid-cols-[1fr_auto] gap-x-4 gap-y-1 border-t border-border px-4 py-3 text-body tabular-nums"
            >
              <dt className="text-secondary">Subtotal</dt>
              <dd className="text-right">{money(q.totals.subtotal)}</dd>
              {/^0(\.0+)?$/.test(q.totals.discount) ? null : (
                <>
                  <dt className="text-secondary">Discounts</dt>
                  <dd className="text-right">−{money(q.totals.discount)}</dd>
                </>
              )}
              <dt className="text-secondary">Tax ({q.taxRate}%)</dt>
              <dd className="text-right">{money(q.totals.tax)}</dd>
              <dt className="font-semibold">
                {q.lines.some((l) => l.optional) ? 'Total without options' : 'Total'}
              </dt>
              <dd className="text-right font-semibold" data-testid="quote-total">
                {money(q.totals.total)}
              </dd>
            </dl>
          </section>
          {q.status === 'converted' && permissions.includes('job.read') ? (
            <section aria-labelledby="job-heading">
              <h2 id="job-heading" className="mb-2 text-title-sm font-semibold">
                Job
              </h2>
              <LinkedJobs
                organizationId={organization.id}
                format={displayFormatOf(organization)}
                filter={{ quoteId: q.id }}
                emptyText="The job created from this quote appears here."
              />
            </section>
          ) : null}
          {q.message || q.terms ? (
            <section
              aria-labelledby="terms-heading"
              className="grid gap-3 rounded-lg border border-border bg-surface p-4"
            >
              <h2 id="terms-heading" className="text-title-sm font-semibold">
                Message and terms
              </h2>
              {q.message ? <p className="whitespace-pre-line text-body">{q.message}</p> : null}
              {q.terms ? (
                <p className="whitespace-pre-line text-label text-secondary">{q.terms}</p>
              ) : null}
            </section>
          ) : null}
          {q.internalNotes ? (
            <section
              aria-labelledby="internal-heading"
              className="rounded-lg border border-dashed border-border-strong bg-surface-muted p-4"
            >
              <h2 id="internal-heading" className="text-title-sm font-semibold">
                Internal notes
              </h2>
              <p className="mb-1 text-caption text-secondary">Never shown to the customer.</p>
              <p className="whitespace-pre-line text-body">{q.internalNotes}</p>
            </section>
          ) : null}
        </div>
        <div className="grid content-start gap-6">
          <dl className="grid content-start grid-cols-[7rem_1fr] gap-x-3 gap-y-2 rounded-lg border border-border bg-surface p-4 text-label">
            <dt className="text-secondary">Customer</dt>
            <dd>
              <Link
                href={`/app/customers/${q.customer.id}`}
                className="font-medium text-brand underline"
              >
                {q.customer.name}
              </Link>
            </dd>
            <dt className="text-secondary">Location</dt>
            <dd>{q.serviceLocation.label}</dd>
            {q.request ? (
              <>
                <dt className="text-secondary">Request</dt>
                <dd>
                  <Link href={`/app/requests/${q.request.id}`} className="text-brand underline">
                    {q.request.number}
                  </Link>
                </dd>
              </>
            ) : null}
            <dt className="text-secondary">Issue date</dt>
            <dd>{date(q.issueDate)}</dd>
            <dt className="text-secondary">Valid until</dt>
            <dd>{date(q.expiryDate)}</dd>
            <dt className="text-secondary">Currency</dt>
            <dd>{q.currency}</dd>
            <dt className="text-secondary">Created</dt>
            <dd>
              {fmt(q.createdAt)}
              {q.createdBy ? ` by ${q.createdBy.name}` : ''}
            </dd>
            {q.issuedRevision > 0 ? (
              <>
                <dt className="text-secondary">Customer link</dt>
                <dd data-testid="quote-link-state">
                  {q.link
                    ? `Active since ${fmt(q.link.createdAt)}`
                    : 'Off — share a new link to let the customer answer'}
                </dd>
                <dt className="text-secondary">Viewed</dt>
                <dd data-testid="quote-viewed">
                  {q.firstViewedAt
                    ? `First ${fmt(q.firstViewedAt)}${
                        q.lastViewedAt && q.lastViewedAt !== q.firstViewedAt
                          ? ` · last ${fmt(q.lastViewedAt)}`
                          : ''
                      }`
                    : 'Not yet'}
                </dd>
              </>
            ) : null}
          </dl>
          <DepositPanel
            organizationId={organization.id}
            locale={organization.locale}
            today={todayIn(organization.timezone)}
            quote={q}
            canRecord={permissions.includes('payment.record')}
            receivedOnText={
              q.depositStatus.received ? date(q.depositStatus.received.receivedOn) : null
            }
          />
          {q.responses.length > 0 ? (
            <section
              aria-labelledby="responses-heading"
              className="rounded-lg border border-border bg-surface p-4"
            >
              <h2 id="responses-heading" className="mb-2 text-title-sm font-semibold">
                Customer answers
              </h2>
              <ol className="grid gap-3 text-label" data-testid="quote-responses">
                {q.responses.map((r) => (
                  <li key={`${r.revision}-${r.at}`}>
                    <p className="font-medium">
                      {RESPONSE_LABELS[r.action]} revision {r.revision}
                    </p>
                    <p className="text-secondary">
                      {r.signerName} · {fmt(r.at)}
                    </p>
                    {r.comment ? <p className="whitespace-pre-line">“{r.comment}”</p> : null}
                    {r.acceptedTotal !== null ? (
                      <p data-testid="accepted-total">
                        Accepted total {money(r.acceptedTotal)}
                        {r.selectedOptions.length === 0
                          ? ', no options'
                          : // The working lines match the approved revision until it is revised.
                            r.revision === q.issuedRevision && q.status !== 'draft'
                            ? `, with ${r.selectedOptions.map((i) => q.lines[i]?.name ?? `item ${i + 1}`).join(', ')}`
                            : `, with ${r.selectedOptions.length} options`}
                      </p>
                    ) : null}
                    {r.depositDue !== null ? <p>Deposit due {money(r.depositDue)}</p> : null}
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
          {revisions.body && revisions.body.data.length > 0 ? (
            <section
              aria-labelledby="revisions-heading"
              className="rounded-lg border border-border bg-surface p-4"
            >
              <h2 id="revisions-heading" className="mb-2 text-title-sm font-semibold">
                Issued revisions
              </h2>
              <ul className="grid gap-2 text-label">
                {revisions.body.data.map((r) => (
                  <li key={r.revision} className="flex justify-between gap-2">
                    <Link
                      href={`/app/quotes/${q.id}/revisions/${r.revision}`}
                      className="whitespace-nowrap text-brand underline"
                    >
                      Revision {r.revision}
                    </Link>
                    <span className="text-secondary">
                      {fmt(r.issuedAt)} · <span className="tabular-nums">{money(r.total)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </div>
    </>
  );
}

const RESPONSE_LABELS: Record<Quote['responses'][number]['action'], string> = {
  approved: 'Approved',
  changes_requested: 'Asked for changes to',
  declined: 'Declined',
};
