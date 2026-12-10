import { AlertTriangle, Ban, CheckCircle2, CircleDollarSign, FilePen, Send } from 'lucide-react';
import type { InvoiceSummary } from '@fsm/contracts';
import { StatusBadge, type StatusTone } from '@fsm/design-system';

type Status = InvoiceSummary['status'];

export const INVOICE_STATUS_LABELS: Record<Status, string> = {
  draft: 'Draft',
  issued: 'Issued',
  partially_paid: 'Partially paid',
  paid: 'Paid',
  overdue: 'Overdue',
  void: 'Void',
};

const STYLE: Record<Status, { tone: StatusTone; icon: React.ReactNode }> = {
  draft: { tone: 'neutral', icon: <FilePen /> },
  issued: { tone: 'info', icon: <Send /> },
  partially_paid: { tone: 'warning', icon: <CircleDollarSign /> },
  paid: { tone: 'success', icon: <CheckCircle2 /> },
  overdue: { tone: 'danger', icon: <AlertTriangle /> },
  void: { tone: 'neutral', icon: <Ban /> },
};

/** FIN-004: the status is derived from lifecycle, payments and due date; never set by hand. */
export function InvoiceStatusBadge({ status }: { status: Status }) {
  return (
    <StatusBadge tone={STYLE[status].tone} icon={STYLE[status].icon}>
      {INVOICE_STATUS_LABELS[status]}
    </StatusBadge>
  );
}

export const PAYMENT_METHOD_LABELS = {
  cash: 'Cash',
  check: 'Check',
  bank_transfer: 'Bank transfer',
  card: 'Card',
  other: 'Other',
} as const;
