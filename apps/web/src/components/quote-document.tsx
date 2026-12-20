import type { QuoteDocument } from '@fsm/contracts';
import {
  computeTotals,
  currencyMinorDigits,
  depositMinor,
  formatTotals,
  fromMinor,
  toMinor,
} from '@fsm/domain';
import { formatMoney } from './ui';
import { documentDates } from '@/lib/format';

const isZero = (amount: string) => /^0(\.0+)?$/.test(amount);

/**
 * The customer-facing quote (QUO-003). Staff preview, issued revisions and the customer page
 * render the same component from the same document, so what staff check is what customers see.
 */
export function QuoteDocumentView({
  document: d,
  chosen,
  onToggle,
}: {
  document: QuoteDocument;
  /** QUO-006: optional lines (by index) the customer chose or is choosing. */
  chosen?: ReadonlySet<number>;
  /** Given while the customer can still choose options. */
  onToggle?: (index: number) => void;
}) {
  const money = (amount: string, unitPrice = false) =>
    formatMoney(amount, d.currency, d.locale, { unitPrice });
  const hasOptions = d.lines.some((l) => l.optional);
  // With options chosen, the totals are recomputed by the same function the server uses.
  const recomputed =
    hasOptions && chosen && chosen.size > 0
      ? computeTotals(
          d.lines.map((l, i) => ({ ...l, included: chosen.has(i) })),
          d.taxRate,
          currencyMinorDigits(d.currency),
        )
      : null;
  const totals =
    recomputed?.ok === true
      ? formatTotals(recomputed.totals, currencyMinorDigits(d.currency))
      : d.totals;
  // QUO-007: the deposit is worked out on the total shown, as the server does at approval.
  const digits = currencyMinorDigits(d.currency);
  const deposit = depositMinor(d.deposit, toMinor(totals.total, digits), digits);
  const totalLabel = !hasOptions
    ? 'Total'
    : chosen && chosen.size > 0
      ? 'Total with chosen options'
      : 'Total without options';
  const date = (iso: string) => documentDates(d).day(iso, 'long');
  const address = d.business.address;
  return (
    <article
      aria-label={`Quote ${d.number}`}
      data-testid="quote-document"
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
          <p className="text-title font-semibold">Quote {d.number}</p>
          {d.revision ? (
            <p className="text-label text-secondary">Revision {d.revision}</p>
          ) : (
            <p className="text-label font-medium text-warning">Preview — not yet sent</p>
          )}
          <dl className="mt-2 grid grid-cols-[auto_auto] justify-end gap-x-3 text-label">
            <dt className="text-secondary">Issued</dt>
            <dd>{date(d.issueDate)}</dd>
            <dt className="text-secondary">Valid until</dt>
            <dd>{date(d.expiryDate)}</dd>
          </dl>
        </div>
      </header>

      <section aria-label="Prepared for" className="grid gap-1 py-6">
        <p className="text-label text-secondary">Prepared for</p>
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
              <tr
                key={i}
                className="border-b border-border align-top"
                data-testid={l.optional ? 'optional-line' : undefined}
              >
                <td className="py-2 pr-3">
                  <span className="font-medium">{l.name}</span>
                  {l.optional ? (
                    <span className="ml-2 rounded-sm border border-border px-1.5 text-caption text-secondary">
                      Optional
                    </span>
                  ) : null}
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
                  {l.optional && onToggle ? (
                    <label className="mt-1 flex items-center gap-2 text-label font-medium">
                      <input
                        type="checkbox"
                        className="size-4"
                        checked={chosen?.has(i) ?? false}
                        onChange={() => onToggle(i)}
                      />
                      Add {l.name}
                    </label>
                  ) : l.optional && chosen ? (
                    <span className="block text-label">
                      {chosen.has(i) ? 'Included' : 'Not included'}
                    </span>
                  ) : null}
                </td>
                <td className="hidden px-3 py-2 text-right tabular-nums sm:table-cell">
                  {l.quantity}
                  {l.unit !== 'each' ? ` ${l.unit}` : ''}
                </td>
                <td className="hidden px-3 py-2 text-right tabular-nums sm:table-cell">
                  {money(l.unitPrice, true)}
                </td>
                <td className="py-2 pl-3 text-right tabular-nums">
                  {l.optional ? `+${money(l.lineTotal)}` : money(l.lineTotal)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="ml-auto mt-4 grid max-w-xs grid-cols-[1fr_auto] gap-x-4 gap-y-1 tabular-nums">
        <dt className="text-secondary">Subtotal</dt>
        <dd className="text-right">{money(totals.subtotal)}</dd>
        {isZero(totals.discount) ? null : (
          <>
            <dt className="text-secondary">Discounts</dt>
            <dd className="text-right">−{money(totals.discount)}</dd>
          </>
        )}
        <dt className="text-secondary">Tax ({d.taxRate}%)</dt>
        <dd className="text-right">{money(totals.tax)}</dd>
        <dt className="border-t border-border pt-1 font-semibold">{totalLabel}</dt>
        <dd
          className="border-t border-border pt-1 text-right font-semibold"
          data-testid="document-total"
          aria-live="polite"
        >
          {money(totals.total)}
        </dd>
        {deposit !== null ? (
          <>
            <dt className="text-secondary">
              Deposit due on approval
              {d.deposit.type === 'percent' ? ` (${d.deposit.percent}%)` : ''}
            </dt>
            <dd className="text-right" data-testid="document-deposit" aria-live="polite">
              {money(fromMinor(deposit, digits))}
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
