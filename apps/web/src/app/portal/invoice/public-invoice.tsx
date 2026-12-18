'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { AlertTriangle, CheckCircle2, Clock } from 'lucide-react';
import type { PublicInvoice } from '@fsm/contracts';
import { InvoiceDocumentView } from '@/components/invoice-document';
import { PdfDownload } from '@/components/pdf-download';
import { formatMoney } from '@/components/ui';
import { sendJson } from '@/lib/client-api';
import { documentDates } from '@/lib/format';
import { PaymentReturn, PayOnlineButton, returningPaymentId, storedToken } from './online-payment';

type State =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'error' }
  | { kind: 'ready'; invoice: PublicInvoice };

const subscribe = (onChange: () => void) => {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
};
/** The fragment; on the return from a payment provider, the token saved before leaving. */
const readToken = () =>
  decodeURIComponent(window.location.hash.slice(1)) || storedToken(returningPaymentId());
/** The server never sees the fragment; null until the browser reads it. */
const serverToken = () => null;
const noPayment = () => null;

export function PublicInvoiceView() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const token = useSyncExternalStore(subscribe, readToken, serverToken);
  const paymentId = useSyncExternalStore(subscribe, returningPaymentId, noPayment);
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    // Put the token back in the fragment so a reload of the return page still works.
    if (token && !window.location.hash) {
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${window.location.search}#${token}`,
      );
    }
  }, [token]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    void sendJson<PublicInvoice>('/api/v1/public/invoices/view', { token }).then((r) => {
      if (cancelled) return;
      if (r.ok) setState({ kind: 'ready', invoice: r.data });
      else setState({ kind: r.status === 404 || r.status === 422 ? 'missing' : 'error' });
    });
    return () => {
      cancelled = true;
    };
  }, [token, reloads]);

  if (token === '' || state.kind === 'missing') {
    return (
      <Notice title="This link is not available">
        The link may have been replaced or turned off. Ask the business that sent it for a new one.
      </Notice>
    );
  }
  if (token === null || state.kind === 'loading') {
    return (
      <p role="status" className="text-body text-secondary">
        Loading your invoice…
      </p>
    );
  }
  if (state.kind === 'error') {
    return (
      <Notice title="Something went wrong">
        The invoice could not be loaded. Reload to try again.
      </Notice>
    );
  }
  const invoice = state.invoice;
  const d = invoice.document;
  const money = (v: string) => formatMoney(v, d.currency, d.locale);
  const date = (iso: string) => documentDates(d).day(iso, 'long');
  const banner =
    invoice.status === 'credited'
      ? {
          icon: <CheckCircle2 className="text-success" />,
          title: 'Nothing to pay',
          body: `${d.business.name} has credited this invoice in full.`,
          tone: 'border-border bg-surface',
        }
      : invoice.status === 'paid'
        ? {
            icon: <CheckCircle2 className="text-success" />,
            title: 'Paid in full',
            body: `Thank you. ${d.business.name} has received your payment.`,
            tone: 'border-success bg-success-subtle',
          }
        : invoice.status === 'overdue'
          ? {
              icon: <AlertTriangle className="text-danger" />,
              title: `${money(invoice.balance)} was due on ${date(d.dueDate)}`,
              body: `This invoice is overdue. Contact ${d.business.name} if you have already paid.`,
              tone: 'border-danger bg-surface',
            }
          : {
              icon: <Clock />,
              title: `${money(invoice.balance)} due by ${date(d.dueDate)}`,
              body:
                invoice.status === 'partially_paid'
                  ? `Invoice ${d.number} from ${d.business.name}. Thank you for your payment of ${money(invoice.paid)}.`
                  : `Invoice ${d.number} from ${d.business.name}.`,
              tone: 'border-border bg-surface',
            };
  return (
    <div className="grid gap-6">
      {paymentId ? (
        <PaymentReturn
          token={token}
          paymentId={paymentId}
          onSettled={() => setReloads((n) => n + 1)}
        />
      ) : null}
      <div
        role="status"
        data-testid="public-invoice-status"
        className={`flex gap-3 rounded-lg border p-4 ${banner.tone}`}
      >
        <span aria-hidden="true" className="mt-0.5 [&>svg]:size-5">
          {banner.icon}
        </span>
        <div>
          <h1 className="text-title-sm font-semibold">{banner.title}</h1>
          <p className="text-body text-secondary">{banner.body}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-start justify-end gap-3">
        <PdfDownload path="/api/v1/public/invoices/pdf" token={token} />
        {invoice.canPayOnline ? (
          <PayOnlineButton token={token} label={`Pay ${money(invoice.balance)} online`} />
        ) : null}
      </div>
      <InvoiceDocumentView
        document={d}
        paid={invoice.paid}
        balance={invoice.balance}
        credited={invoice.credited}
      />
      {invoice.creditNotes.length > 0 ? (
        <section
          aria-labelledby="credit-notes-heading"
          className="rounded-lg border border-border bg-surface p-6"
        >
          <h2 id="credit-notes-heading" className="mb-2 text-title-sm font-semibold">
            Credit notes
          </h2>
          <ul className="grid gap-2 text-body">
            {invoice.creditNotes.map((c) => (
              <li
                key={c.number}
                data-testid="public-credit-note"
                className="flex justify-between gap-4"
              >
                <span>
                  {c.number} · {date(c.issuedOn)}
                  <span className="block whitespace-pre-line text-label text-secondary">
                    {c.reason}
                  </span>
                </span>
                <span className="tabular-nums">−{money(c.amount)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {invoice.payments.length > 0 ? (
        <section
          aria-labelledby="payments-heading"
          className="rounded-lg border border-border bg-surface p-6"
        >
          <h2 id="payments-heading" className="mb-2 text-title-sm font-semibold">
            Payments received
          </h2>
          <ul className="grid gap-1 text-body">
            {invoice.payments.map((p, i) => (
              <li key={i} className="flex justify-between gap-4 tabular-nums">
                <span>{date(p.receivedOn)}</span>
                <span>{money(p.amount)}</span>
              </li>
            ))}
            {invoice.refunds.map((r, i) => (
              <li
                key={`r${i}`}
                data-testid="public-refund"
                className="flex justify-between gap-4 tabular-nums text-secondary"
              >
                <span>
                  {r.kind === 'refund' ? 'Refunded' : 'Payment reversed'} {date(r.refundedOn)}
                </span>
                <span>−{money(r.amount)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-xl rounded-lg border border-border bg-surface p-6">
      <h1 className="text-title-sm font-semibold">{title}</h1>
      <p className="mt-2 text-body text-secondary">{children}</p>
    </div>
  );
}
