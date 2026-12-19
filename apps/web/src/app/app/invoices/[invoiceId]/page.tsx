import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { FileText, Pencil } from 'lucide-react';
import type { Customer, Invoice, OnlinePayment } from '@fsm/contracts';
import { instantToWallTime } from '@fsm/domain';
import { PageHeader } from '@fsm/design-system';
import { PdfDownload } from '@/components/pdf-download';
import { formatMoney, secondaryButton } from '@/components/ui';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { ITEM_TYPE_LABELS } from '../../quotes/status';
import { InvoiceStatusBadge, PAYMENT_METHOD_LABELS } from '../status';
import { InvoiceActions } from './invoice-actions';
import { OnlinePayments } from './online-payments';
import { RefundPayment } from './refund-payment';
import { RefundRequestRows } from './refund-requests';
import { formatterFor } from '@/lib/format';

export const metadata: Metadata = { title: 'Invoice' };

/** The current date in a time zone; evaluated per request. */
function todayIn(timeZone: string) {
  return instantToWallTime(Date.now(), timeZone).date;
}

export default async function InvoicePage({ params }: { params: Promise<{ invoiceId: string }> }) {
  const { invoiceId } = await params;
  const me = await requireMe(`/app/invoices/${invoiceId}`);
  const organization = await requireActiveOrganization(me);
  const permissions = organization.membership.permissions;
  const { body: inv } = await apiGet<Invoice>(`/invoices/${invoiceId}`, organization.id);
  if (!inv) notFound();
  const customer = permissions.includes('customer.read')
    ? (await apiGet<Customer>(`/customers/${inv.customer.id}`, organization.id)).body
    : null;
  const canEdit = inv.allowedActions.includes('edit') && permissions.includes('invoice.create');
  const money = (amount: string, unitPrice = false) =>
    formatMoney(amount, inv.currency, organization.locale, { unitPrice });
  const dates = formatterFor(organization);
  const date = (iso: string) => dates.day(iso);
  const fmt = (iso: string) => dates.dateTime(iso);
  const showCost = inv.lines.some((l) => l.unitCost);
  const issued = inv.lifecycle === 'issued';
  const today = todayIn(organization.timezone);
  const canRefund = permissions.includes('payment.refund') && issued;
  const credited = !/^0(\.0+)?$/.test(inv.credited);
  const onlinePayments =
    permissions.includes('payment.read') && inv.lifecycle !== 'draft'
      ? ((
          await apiGet<{ items: OnlinePayment[] }>(
            `/invoices/${invoiceId}/online-payments`,
            organization.id,
          )
        ).body?.items ?? [])
      : [];

  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-2 text-label">
        <Link href="/app/invoices" className="text-brand underline">
          Invoices
        </Link>
      </nav>
      <PageHeader
        title={`${inv.number} · ${inv.title}`}
        actions={
          <div className="flex flex-wrap justify-end gap-2">
            <InvoiceActions
              organizationId={organization.id}
              locale={organization.locale}
              today={today}
              invoice={inv}
              customerEmail={customer?.email ?? null}
              canIssue={permissions.includes('invoice.issue')}
              canRecord={permissions.includes('payment.record')}
              canVoid={permissions.includes('invoice.void')}
            />
            <Link href={`/app/invoices/${inv.id}/document`} className={secondaryButton}>
              <FileText aria-hidden="true" className="size-4" />
              {inv.lifecycle === 'draft' ? 'Preview' : 'Document'}
            </Link>
            <PdfDownload
              path={`/api/v1/invoices/${inv.id}/pdf`}
              organizationId={organization.id}
              label="PDF"
            />
            {canEdit ? (
              <Link href={`/app/invoices/${inv.id}/edit`} className={secondaryButton}>
                <Pencil aria-hidden="true" className="size-4" />
                Edit
              </Link>
            ) : null}
          </div>
        }
      />
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <span data-testid="invoice-status">
          <InvoiceStatusBadge status={inv.status} />
        </span>
        {issued ? (
          <span className="text-label" data-testid="invoice-balance">
            <span className="text-secondary">Balance due </span>
            <span className="font-semibold tabular-nums">{money(inv.balance)}</span>
            <span className="text-secondary"> of {money(inv.total)}</span>
          </span>
        ) : inv.lifecycle === 'draft' ? (
          <span className="text-label text-secondary">
            Drafts are not visible to the customer until you issue them.
          </span>
        ) : null}
      </div>
      {inv.voidReason ? (
        <p className="mb-6 rounded-md border border-border bg-surface-muted p-3 text-body">
          <span className="font-medium">Voided:</span> {inv.voidReason}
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
            {inv.lines.length === 0 ? (
              <p className="px-4 py-3 text-body text-secondary">
                No lines yet. Add at least one before issuing.
              </p>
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
                  {inv.lines.map((l) => (
                    <tr
                      key={l.id}
                      data-testid="invoice-line"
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
              data-testid="invoice-totals"
              className="ml-auto grid max-w-xs grid-cols-[1fr_auto] gap-x-4 gap-y-1 border-t border-border px-4 py-3 text-body tabular-nums"
            >
              <dt className="text-secondary">Subtotal</dt>
              <dd className="text-right">{money(inv.totals.subtotal)}</dd>
              {/^0(\.0+)?$/.test(inv.totals.discount) ? null : (
                <>
                  <dt className="text-secondary">Discounts</dt>
                  <dd className="text-right">−{money(inv.totals.discount)}</dd>
                </>
              )}
              <dt className="text-secondary">Tax ({inv.taxRate}%)</dt>
              <dd className="text-right">{money(inv.totals.tax)}</dd>
              <dt className="font-semibold">Total</dt>
              <dd className="text-right font-semibold" data-testid="invoice-total">
                {money(inv.totals.total)}
              </dd>
              {issued ? (
                <>
                  {credited ? (
                    <>
                      <dt className="text-secondary">Credited</dt>
                      <dd className="text-right" data-testid="invoice-credited">
                        −{money(inv.credited)}
                      </dd>
                    </>
                  ) : null}
                  <dt className="text-secondary">Paid</dt>
                  <dd className="text-right">{money(inv.paid)}</dd>
                  <dt className="font-semibold">Balance due</dt>
                  <dd className="text-right font-semibold">{money(inv.balance)}</dd>
                </>
              ) : null}
            </dl>
          </section>

          {permissions.includes('payment.read') && inv.lifecycle !== 'draft' ? (
            <section
              aria-labelledby="payments-heading"
              className="overflow-x-auto rounded-lg border border-border bg-surface"
            >
              <h2 id="payments-heading" className="px-4 pt-3 text-title-sm font-semibold">
                Payments
              </h2>
              {inv.payments.length === 0 ? (
                <p className="px-4 py-3 text-body text-secondary">No payments recorded yet.</p>
              ) : (
                <table className="w-full text-left text-body">
                  <caption className="sr-only">Payments</caption>
                  <thead className="text-label text-secondary">
                    <tr>
                      <th scope="col" className="px-4 py-2 font-medium">
                        Received
                      </th>
                      <th scope="col" className="px-4 py-2 font-medium">
                        Method
                      </th>
                      <th scope="col" className="hidden px-4 py-2 font-medium md:table-cell">
                        Recorded by
                      </th>
                      <th scope="col" className="px-4 py-2 text-right font-medium">
                        Amount
                      </th>
                      {canRefund ? (
                        <th scope="col" className="px-4 py-2">
                          <span className="sr-only">Actions</span>
                        </th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody>
                    {inv.payments.map((p) => [
                      <tr
                        key={p.id}
                        data-testid="payment-row"
                        className="border-t border-border align-top"
                      >
                        <td className="px-4 py-2">{date(p.receivedOn)}</td>
                        <td className="px-4 py-2">
                          {PAYMENT_METHOD_LABELS[p.method]}
                          {p.reference ? (
                            <span className="block text-label text-secondary">{p.reference}</span>
                          ) : null}
                          {p.notes ? (
                            <span className="block whitespace-pre-line text-label text-secondary">
                              {p.notes}
                            </span>
                          ) : null}
                        </td>
                        <td className="hidden px-4 py-2 text-label text-secondary md:table-cell">
                          {p.recordedBy?.name ?? '—'} · {fmt(p.createdAt)}
                        </td>
                        <td className="px-4 py-2 text-right tabular-nums">{money(p.amount)}</td>
                        {canRefund ? (
                          <td className="px-4 py-2 text-right">
                            <RefundPayment
                              organizationId={organization.id}
                              locale={organization.locale}
                              today={today}
                              invoice={inv}
                              payment={p}
                              receivedOnText={date(p.receivedOn)}
                            />
                          </td>
                        ) : null}
                      </tr>,
                      ...p.refunds.map((r) => (
                        <tr
                          key={r.id}
                          data-testid="refund-row"
                          className="border-t border-dashed border-border align-top text-label"
                        >
                          <td className="px-4 py-2 pl-8 text-secondary">{date(r.refundedOn)}</td>
                          <td className="px-4 py-2">
                            {r.kind === 'refund'
                              ? `Refunded by ${PAYMENT_METHOD_LABELS[r.method ?? 'other'].toLowerCase()}`
                              : 'Reversed'}
                            <span className="block whitespace-pre-line text-secondary">
                              {r.reason}
                              {r.reference ? ` · ${r.reference}` : ''}
                            </span>
                          </td>
                          <td className="hidden px-4 py-2 text-secondary md:table-cell">
                            {r.recordedBy?.name ?? '—'} · {fmt(r.createdAt)}
                          </td>
                          <td className="px-4 py-2 text-right tabular-nums">−{money(r.amount)}</td>
                          {canRefund ? <td /> : null}
                        </tr>
                      )),
                      <RefundRequestRows
                        key={`${p.id}-requests`}
                        organizationId={organization.id}
                        locale={organization.locale}
                        invoice={inv}
                        requests={p.refundRequests}
                        when={Object.fromEntries(
                          p.refundRequests.map((r) => [r.id, fmt(r.createdAt)]),
                        )}
                        created={Object.fromEntries(
                          p.refundRequests.map((r) => [
                            r.id,
                            date(
                              instantToWallTime(Date.parse(r.createdAt), organization.timezone)
                                .date,
                            ),
                          ]),
                        )}
                        showActionsColumn={canRefund}
                      />,
                    ])}
                  </tbody>
                </table>
              )}
            </section>
          ) : null}

          {onlinePayments.length > 0 ? (
            <OnlinePayments
              organizationId={organization.id}
              invoiceId={inv.id}
              locale={organization.locale}
              items={onlinePayments}
              canCheck={permissions.includes('payment.record')}
              when={Object.fromEntries(onlinePayments.map((p) => [p.id, fmt(p.createdAt)]))}
            />
          ) : null}

          {inv.creditNotes.length > 0 ? (
            <section
              aria-labelledby="credit-notes-heading"
              className="grid gap-2 rounded-lg border border-border bg-surface p-4"
            >
              <h2 id="credit-notes-heading" className="text-title-sm font-semibold">
                Credit notes
              </h2>
              <ul className="grid gap-2">
                {inv.creditNotes.map((c) => (
                  <li
                    key={c.id}
                    data-testid="credit-note"
                    className="flex flex-wrap items-baseline justify-between gap-2 text-body"
                  >
                    <span>
                      <span className="font-medium">{c.number}</span> · {date(c.issuedOn)}
                      <span className="block whitespace-pre-line text-label text-secondary">
                        {c.reason}
                        {c.createdBy ? ` · ${c.createdBy.name}` : ''}
                      </span>
                    </span>
                    <span className="tabular-nums">−{money(c.amount)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {inv.message || inv.terms ? (
            <section
              aria-labelledby="terms-heading"
              className="grid gap-3 rounded-lg border border-border bg-surface p-4"
            >
              <h2 id="terms-heading" className="text-title-sm font-semibold">
                Message and terms
              </h2>
              {inv.message ? <p className="whitespace-pre-line text-body">{inv.message}</p> : null}
              {inv.terms ? (
                <p className="whitespace-pre-line text-label text-secondary">{inv.terms}</p>
              ) : null}
            </section>
          ) : null}
          {inv.internalNotes ? (
            <section
              aria-labelledby="internal-heading"
              className="rounded-lg border border-dashed border-border-strong bg-surface-muted p-4"
            >
              <h2 id="internal-heading" className="text-title-sm font-semibold">
                Internal notes
              </h2>
              <p className="mb-1 text-caption text-secondary">Never shown to the customer.</p>
              <p className="whitespace-pre-line text-body">{inv.internalNotes}</p>
            </section>
          ) : null}
        </div>
        <dl className="grid content-start grid-cols-[7rem_1fr] gap-x-3 gap-y-2 rounded-lg border border-border bg-surface p-4 text-label">
          <dt className="text-secondary">Customer</dt>
          <dd>
            <Link
              href={`/app/customers/${inv.customer.id}`}
              className="font-medium text-brand underline"
            >
              {inv.customer.name}
            </Link>
          </dd>
          <dt className="text-secondary">Location</dt>
          <dd>{inv.serviceLocation.label}</dd>
          {inv.job ? (
            <>
              <dt className="text-secondary">Job</dt>
              <dd>
                <Link href={`/app/jobs/${inv.job.id}`} className="text-brand underline">
                  {inv.job.number}
                </Link>
                {inv.visitId ? ' · one visit' : ''}
              </dd>
            </>
          ) : null}
          <dt className="text-secondary">Issue date</dt>
          <dd>{inv.issueDate ? date(inv.issueDate) : 'On issue'}</dd>
          <dt className="text-secondary">Due</dt>
          <dd data-testid="invoice-due" className={inv.overdue ? 'font-medium text-danger' : ''}>
            {date(inv.dueDate)}
            {inv.overdue ? ' · overdue' : ''}
          </dd>
          <dt className="text-secondary">Currency</dt>
          <dd>{inv.currency}</dd>
          <dt className="text-secondary">Created</dt>
          <dd>
            {fmt(inv.createdAt)}
            {inv.createdBy ? ` by ${inv.createdBy.name}` : ''}
          </dd>
          {inv.issuedAt ? (
            <>
              <dt className="text-secondary">Issued</dt>
              <dd>
                {fmt(inv.issuedAt)}
                {inv.issuedBy ? ` by ${inv.issuedBy.name}` : ''}
              </dd>
              <dt className="text-secondary">Customer link</dt>
              <dd data-testid="invoice-link-state">
                {inv.link
                  ? `Active since ${fmt(inv.link.createdAt)}`
                  : 'Off — share a new link to let the customer see it'}
              </dd>
              <dt className="text-secondary">Viewed</dt>
              <dd data-testid="invoice-viewed">
                {inv.firstViewedAt
                  ? `First ${fmt(inv.firstViewedAt)}${
                      inv.lastViewedAt && inv.lastViewedAt !== inv.firstViewedAt
                        ? ` · last ${fmt(inv.lastViewedAt)}`
                        : ''
                    }`
                  : 'Not yet'}
              </dd>
            </>
          ) : null}
        </dl>
      </div>
    </>
  );
}
