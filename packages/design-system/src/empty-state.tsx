import type { ReactNode } from 'react';

/** Every blank state explains why it is empty and offers at most one primary action (PRD 13.4). */
export function EmptyState({
  icon,
  title,
  children,
  action,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border-strong bg-surface px-6 py-12 text-center">
      <span aria-hidden="true" className="text-secondary">
        {icon}
      </span>
      <h2 className="text-title-sm font-semibold text-primary">{title}</h2>
      <div className="max-w-prose text-body text-secondary">{children}</div>
      {action}
    </section>
  );
}
