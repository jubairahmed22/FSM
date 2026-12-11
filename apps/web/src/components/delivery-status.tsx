import { Ban, CheckCircle2, Clock, XCircle } from 'lucide-react';
import type { NotificationMessage } from '@fsm/contracts';
import { StatusBadge, type StatusTone } from '@fsm/design-system';

const STATUS: Record<
  NotificationMessage['status'],
  { label: string; tone: StatusTone; icon: React.ReactNode }
> = {
  queued: { label: 'Queued', tone: 'info', icon: <Clock className="size-3.5" /> },
  sent: { label: 'Sent', tone: 'success', icon: <CheckCircle2 className="size-3.5" /> },
  failed: { label: 'Failed', tone: 'danger', icon: <XCircle className="size-3.5" /> },
  suppressed: { label: 'Not sent', tone: 'neutral', icon: <Ban className="size-3.5" /> },
};

const SUPPRESS_REASONS: Record<NonNullable<NotificationMessage['suppressReason']>, string> = {
  opted_out: 'Recipient turned these emails off',
  no_address: 'No email address',
  disabled_by_organization: 'Turned off for this organization',
};

/** What happened to an email (NOT-001), with the reason when it was not sent. */
export function DeliveryStatus({
  status,
  suppressReason,
}: {
  status: NotificationMessage['status'];
  suppressReason: NotificationMessage['suppressReason'];
}) {
  const s = STATUS[status] ?? STATUS.queued;
  return (
    <>
      <StatusBadge tone={s.tone} icon={s.icon}>
        {s.label}
      </StatusBadge>
      {suppressReason ? (
        <span className="block text-label text-secondary">{SUPPRESS_REASONS[suppressReason]}</span>
      ) : null}
    </>
  );
}
