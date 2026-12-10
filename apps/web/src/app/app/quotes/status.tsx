import {
  Ban,
  CheckCircle2,
  Clock,
  FilePen,
  MessageSquareWarning,
  Send,
  ThumbsUp,
  XCircle,
} from 'lucide-react';
import type { QuoteSummary } from '@fsm/contracts';
import { StatusBadge, type StatusTone } from '@fsm/design-system';

type Status = QuoteSummary['status'];

export const QUOTE_STATUS_LABELS: Record<Status, string> = {
  draft: 'Draft',
  sent: 'Sent',
  changes_requested: 'Changes requested',
  approved: 'Approved',
  declined: 'Declined',
  expired: 'Expired',
  converted: 'Converted',
  voided: 'Voided',
};

const STYLE: Record<Status, { tone: StatusTone; icon: React.ReactNode }> = {
  draft: { tone: 'neutral', icon: <FilePen /> },
  sent: { tone: 'info', icon: <Send /> },
  changes_requested: { tone: 'warning', icon: <MessageSquareWarning /> },
  approved: { tone: 'success', icon: <ThumbsUp /> },
  declined: { tone: 'danger', icon: <XCircle /> },
  expired: { tone: 'warning', icon: <Clock /> },
  converted: { tone: 'success', icon: <CheckCircle2 /> },
  voided: { tone: 'neutral', icon: <Ban /> },
};

export function QuoteStatusBadge({ status }: { status: Status }) {
  return (
    <StatusBadge tone={STYLE[status].tone} icon={STYLE[status].icon}>
      {QUOTE_STATUS_LABELS[status]}
    </StatusBadge>
  );
}

export const ITEM_TYPE_LABELS = {
  service: 'Service',
  material: 'Material',
  fee: 'Fee',
  discount: 'Discount',
} as const;
