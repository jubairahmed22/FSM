import type { ReactNode } from 'react';

export type StatusTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

const TONE_CLASSES: Record<StatusTone, string> = {
  neutral: 'bg-surface-muted text-secondary border-border',
  success: 'bg-success-subtle text-success border-success/40',
  warning: 'bg-warning-subtle text-warning border-warning/40',
  danger: 'bg-danger-subtle text-danger border-danger/40',
  info: 'bg-info-subtle text-info border-info/40',
};

/** Status is conveyed by label + icon, with color as reinforcement only (PRD 13.2, 13.5). */
export function StatusBadge({
  tone,
  icon,
  children,
}: {
  tone: StatusTone;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-sm border px-2 py-0.5 text-label font-medium ${TONE_CLASSES[tone]}`}
    >
      <span aria-hidden="true" className="inline-flex size-3.5 items-center">
        {icon}
      </span>
      {children}
    </span>
  );
}
