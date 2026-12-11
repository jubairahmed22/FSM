import {
  AlarmClock,
  CheckCircle2,
  CircleDot,
  FileText,
  PhoneCall,
  Sparkles,
  ThumbsUp,
  XCircle,
} from 'lucide-react';
import type { RequestSummary } from '@fsm/contracts';
import { StatusBadge, type StatusTone } from '@fsm/design-system';

type Status = RequestSummary['status'];

export const REQUEST_STATUS_LABELS: Record<Status, string> = {
  new: 'New',
  contacted: 'Contacted',
  qualified: 'Qualified',
  quoted: 'Quoted',
  converted: 'Converted',
  declined: 'Declined',
  closed: 'Closed',
};

export const REQUEST_SOURCE_LABELS: Record<RequestSummary['source'], string> = {
  phone: 'Phone',
  email: 'Email',
  walk_in: 'Walk-in',
  website: 'Website',
  referral: 'Referral',
  public_form: 'Online form',
  other: 'Other',
};

export const WINDOW_LABELS: Record<RequestSummary['preferredWindow'], string> = {
  any: 'Any time',
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
};

const STYLE: Record<Status, { tone: StatusTone; icon: React.ReactNode }> = {
  new: { tone: 'info', icon: <Sparkles /> },
  contacted: { tone: 'neutral', icon: <PhoneCall /> },
  qualified: { tone: 'warning', icon: <ThumbsUp /> },
  quoted: { tone: 'info', icon: <FileText /> },
  converted: { tone: 'success', icon: <CheckCircle2 /> },
  declined: { tone: 'danger', icon: <XCircle /> },
  closed: { tone: 'neutral', icon: <CircleDot /> },
};

export function RequestStatusBadge({ status }: { status: Status }) {
  return (
    <StatusBadge tone={STYLE[status].tone} icon={STYLE[status].icon}>
      {REQUEST_STATUS_LABELS[status]}
    </StatusBadge>
  );
}

/** REQ-005: shown on open requests whose follow-up date has passed. */
export function FollowUpOverdueBadge() {
  return (
    <StatusBadge tone="danger" icon={<AlarmClock />}>
      Follow-up overdue
    </StatusBadge>
  );
}
