import { Ban, CheckCircle2, CircleDashed, History, Loader2, TriangleAlert } from 'lucide-react';
import type { ReportRevisionSummary } from '@fsm/contracts';
import { REPORT_TEMPLATE_LABELS } from '@fsm/domain';
import { StatusBadge } from '@fsm/design-system';

export { REPORT_TEMPLATE_LABELS };

/** A revision's review state, with the PDF state while it is pending review. */
export function RevisionBadge({
  state,
  pdfStatus,
}: Pick<ReportRevisionSummary, 'state' | 'pdfStatus'>) {
  if (state === 'approved') {
    return (
      <StatusBadge tone="success" icon={<CheckCircle2 />}>
        Approved
      </StatusBadge>
    );
  }
  if (state === 'superseded') {
    return (
      <StatusBadge tone="neutral" icon={<History />}>
        Superseded
      </StatusBadge>
    );
  }
  if (state === 'revoked') {
    return (
      <StatusBadge tone="danger" icon={<Ban />}>
        Withdrawn
      </StatusBadge>
    );
  }
  if (pdfStatus === 'pending') {
    return (
      <StatusBadge tone="info" icon={<Loader2 />}>
        Making PDF
      </StatusBadge>
    );
  }
  if (pdfStatus === 'failed') {
    return (
      <StatusBadge tone="danger" icon={<TriangleAlert />}>
        PDF failed
      </StatusBadge>
    );
  }
  return (
    <StatusBadge tone="warning" icon={<CircleDashed />}>
      Awaiting approval
    </StatusBadge>
  );
}
