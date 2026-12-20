import type { InvoiceDocument } from '@fsm/contracts';
import { formatMoney } from './ui';
import { documentDates } from '@/lib/format';

const isZero = (amount: string) => /^0(\.0+)?$/.test(amount);

/**
 * The customer-facing invoice (FIN-002, CUS-002). The staff preview and the customer page render
 * the same component from the same document, so what staff check is what customers see.
 */
export function InvoiceDocumentView({
  document: d,
  paid,
  balance,
  credited,
}: {
  document: InvoiceDocument;
  /** Shown under the total once payments exist. */
  paid?: string;
  balance?: string;
  /** FIN-007: the sum of the credit notes, shown under the total when there are any. */
  credited?: string;
}) {
  const money = (amount: string, unitPrice = false) =>
    formatMoney(amount, d.currency, d.locale, { unitPrice });
  const date = (iso: string) => documentDates(d).day(iso, 'long');
  const address = d.business.address;
  return (
    <article
      aria-label={`Invoice ${d.number}`}
      data-testid="invoice-document"
      className="rounded-lg border border-border bg-surface p-6 text-body sm:p-8"
    >
      <header className="flex flex-wrap items-start justify-between gap-6 border-b border-border pb-6">
        <div>
          {d.business.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- short-lived presigned URL
            <img
              src={d.business.logoUrl}
              alt=""
              className="mb-3 max-h-14 max-w-48 object-contain"
            />
          ) : null}
          <p className="text-title-sm font-semibold">{d.business.name}</p>
          {address ? (
            <p className="text-label text-secondary">
              {[address.line1, address.line2, address.city, address.region, address.postalCode]
                .filter(Boolean)
                .join(', ')}
            </p>
          ) : null}
          <p className="text-label text-secondary">
            {[d.business.email, d.business.phone].filter(Boolean).join(' · ')}
          </p>
          {d.business.taxRegistrationNumber ? (
            <p className="text-label text-secondary">
              Tax number {d.business.taxRegistrationNumber}
            </p>
          ) : null}
        </div>
        <div className="text-right">
          <p className="text-title font-semibold">Invoice {d.number}</p>
          {d.issued ? null : (
            <p className="text-label font-medium text-warning">Preview — not yet issued</p>
          )}
          <dl className="mt-2 grid grid-cols-[auto_auto] justify-end gap-x-3 text-label">
            <dt className="text-secondary">Issued</dt>
            <dd>{date(d.issueDate)}</dd>
            <dt className="text-secondary">Due</dt>
            <dd>{date(d.dueDate)}</dd>
            {d.jobNumber ? (
              <>
                <dt className="text-secondary">Job</dt>
                <dd>{d.jobNumber}</dd>
              </>
            ) : null}
          </dl>
        </div>
      </header>

      <section aria-label="Bill to" className="grid gap-1 py-6">
        <p className="text-label text-secondary">Bill to</p>
        <p className="font-medium">{d.customer.name}</p>
        <p className="text-label">{d.customer.location}</p>
        <h2 className="mt-4 text-title-sm font-semibold">{d.title}</h2>
        {d.message ? <p className="whitespace-pre-line">{d.message}</p> : null}
      </section>

      <div className="overflow-x-auto">
        <table className="w-full text-left">
          <caption className="sr-only">Items</caption>
          <thead className="border-b border-border text-label text-secondary">
            <tr>
              <th scope="col" className="py-2 pr-3 font-medium">
                Description
              </th>
              <th scope="col" className="hidden px-3 py-2 text-right font-medium sm:table-cell">
                Qty
              </th>
              <th scope="col" className="hidden px-3 py-2 text-right font-medium sm:table-cell">
                Price
              </th>
              <th scope="col" className="py-2 pl-3 text-right font-medium">
                Amount
              </th>
            </tr>
          </thead>
          <tbody>
            {d.lines.map((l, i) => (
              <tr key={i} className="border-b border-border align-top">
                <td className="py-2 pr-3">
                  <span className="font-medium">{l.name}</span>
                  {l.taxTreatment === 'exempt' ? (
                    <span className="ml-2 text-caption text-secondary">no tax</span>
                  ) : null}
                  {l.description ? (
                    <span className="block whitespace-pre-line text-label text-secondary">
                      {l.description}
                    </span>
                  ) : null}
                  {/* On a phone the quantity and price columns fold in here. */}
                  <span className="block text-label tabular-nums text-secondary sm:hidden">
                    {l.quantity}
                    {l.unit !== 'each' ? ` ${l.unit}` : ''} × {money(l.unitPrice, true)}
                  </span>
                </td>
                <td className="hidden px-3 py-2 text-right tabular-nums sm:table-cell">
                  {l.quantity}
                  {l.unit !== 'each' ? ` ${l.unit}` : ''}
                </td>
                <td className="hidden px-3 py-2 text-right tabular-nums sm:table-cell">
                  {money(l.unitPrice, true)}
                </td>
                <td className="py-2 pl-3 text-right tabular-nums">{money(l.lineTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="ml-auto mt-4 grid max-w-xs grid-cols-[1fr_auto] gap-x-4 gap-y-1 tabular-nums">
        <dt className="text-secondary">Subtotal</dt>
        <dd className="text-right">{money(d.totals.subtotal)}</dd>
        {isZero(d.totals.discount) ? null : (
          <>
            <dt className="text-secondary">Discounts</dt>
            <dd className="text-right">−{money(d.totals.discount)}</dd>
          </>
        )}
        <dt className="text-secondary">Tax ({d.taxRate}%)</dt>
        <dd className="text-right">{money(d.totals.tax)}</dd>
        <dt className="border-t border-border pt-1 font-semibold">Total</dt>
        <dd
          className="border-t border-border pt-1 text-right font-semibold"
          data-testid="document-total"
        >
          {money(d.totals.total)}
        </dd>
        {credited !== undefined && !isZero(credited) ? (
          <>
            <dt className="text-secondary">Credited</dt>
            <dd className="text-right" data-testid="document-credited">
              −{money(credited)}
            </dd>
          </>
        ) : null}
        {(paid !== undefined && !isZero(paid)) || (credited !== undefined && !isZero(credited)) ? (
          <>
            {paid !== undefined && !isZero(paid) ? (
              <>
                <dt className="text-secondary">Paid</dt>
                <dd className="text-right">−{money(paid)}</dd>
              </>
            ) : null}
            <dt className="font-semibold">Balance due</dt>
            <dd className="text-right font-semibold" data-testid="document-balance">
              {money(balance ?? '0')}
            </dd>
          </>
        ) : null}
      </dl>
      {d.terms ? (
        <section aria-label="Terms" className="mt-6 border-t border-border pt-4">
          <h3 className="text-label font-semibold">Terms</h3>
          <p className="whitespace-pre-line text-label text-secondary">{d.terms}</p>
        </section>
      ) : null}
      {d.business.footer ? (
        <footer className="mt-6 border-t border-border pt-4 text-caption text-secondary">
          <p className="whitespace-pre-line">{d.business.footer}</p>
        </footer>
      ) : null}
    </article>
  );
}
