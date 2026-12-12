import { CheckCircle2, Clock, XCircle } from 'lucide-react';
import { StatusBadge } from '@fsm/design-system';
import type { WebhookDeliveryStatus } from '@fsm/domain';

export const DELIVERY_STATUS_LABELS: Record<WebhookDeliveryStatus, string> = {
  pending: 'Waiting',
  succeeded: 'Delivered',
  failed: 'Failed',
};

export function DeliveryStatusBadge({ status }: { status: WebhookDeliveryStatus }) {
  if (status === 'succeeded') {
    return (
      <StatusBadge tone="success" icon={<CheckCircle2 className="size-3.5" />}>
        {DELIVERY_STATUS_LABELS.succeeded}
      </StatusBadge>
    );
  }
  if (status === 'failed') {
    return (
      <StatusBadge tone="danger" icon={<XCircle className="size-3.5" />}>
        {DELIVERY_STATUS_LABELS.failed}
      </StatusBadge>
    );
  }
  return (
    <StatusBadge tone="info" icon={<Clock className="size-3.5" />}>
      {DELIVERY_STATUS_LABELS.pending}
    </StatusBadge>
  );
}
