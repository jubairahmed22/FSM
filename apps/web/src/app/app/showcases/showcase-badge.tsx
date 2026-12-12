import { CircleDashed, Globe } from 'lucide-react';
import { StatusBadge } from '@fsm/design-system';

/** VIS-029: whether a showcase's public page is live. */
export function ShowcaseBadge({ status }: { status: 'draft' | 'published' }) {
  return status === 'published' ? (
    <StatusBadge tone="success" icon={<Globe className="size-3.5" />}>
      Published
    </StatusBadge>
  ) : (
    <StatusBadge tone="neutral" icon={<CircleDashed className="size-3.5" />}>
      Draft
    </StatusBadge>
  );
}
