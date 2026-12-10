import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Pencil } from 'lucide-react';
import type { Quote } from '@fsm/contracts';
import { checkQuoteAction } from '@fsm/domain';
import { PageHeader } from '@fsm/design-system';
import { formatMoney, secondaryButton } from '@/components/ui';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { ITEM_TYPE_LABELS, QuoteStatusBadge } from '../status';
import { VoidQuoteAction } from './void-action';

export const metadata: Metadata = { title: 'Quote' };

export default async function QuotePage({ params }: { params: Promise<{ quoteId: string }> }) {
  const { quoteId } = await params;
  const me = await requireMe(`/app/quotes/${quoteId}`);
  const organization = await requireActiveOrganization(me);
  const { body: q } = await apiGet<Quote>(`/quotes/${quoteId}`, organization.id);
  if (!q) notFound();
  const permissions = organization.membership.permissions;
  const canEdit = q.status === 'draft' && permissions.includes('quote.create');
  const canVoid = permissions.includes('quote.void') && checkQuoteAction(q.status, 'void').ok;
  const money = (amount: string, unitPrice = false) =>
    formatMoney(amount, q.currency, organization.locale, { unitPrice });
  const date = (iso: string) =>
    new Intl.DateTimeFormat(organization.locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(
      new Date(`${iso}T00:00:00Z`),
    );
  const fmt = (iso: string) =>
    new Intl.DateTimeFormat(organization.locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: organization.timezone,
    }).format(new Date(iso));
  const showCost = q.lines.some((l) => l.unitCost);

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
          canEdit || canVoid ? (
            <div className="flex flex-wrap gap-2">
              {canEdit ? (
                <Link href={`/app/quotes/${q.id}/edit`} className={secondaryButton}>
                  <Pencil aria-hidden="true" className="size-4" />
                  Edit
                </Link>
              ) : null}
              {canVoid ? <VoidQuoteAction organizationId={organization.id} quote={q} /> : null}
            </div>
          ) : null
        }
      />
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <span data-testid="quote-status">
          <QuoteStatusBadge status={q.status} />
        </span>
        <span className="text-label text-secondary">since {fmt(q.statusChangedAt)}</span>
        {q.status === 'draft' ? (
          <span className="text-label text-secondary">
            · Drafts are not visible to the customer. Sending and online approval arrive in the next
            release.
          </span>
        ) : null}
      </div>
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
                          {ITEM_TYPE_LABELS[l.itemType]}
                          {l.taxTreatment === 'exempt' ? ' · tax exempt' : ''}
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
                      <td className="px-4 py-2 text-right tabular-nums">{money(l.lineTotal)}</td>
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
              <dt className="font-semibold">Total</dt>
              <dd className="text-right font-semibold" data-testid="quote-total">
                {money(q.totals.total)}
              </dd>
            </dl>
          </section>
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
        </dl>
      </div>
    </>
  );
}
