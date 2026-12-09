import type { Metadata } from 'next';
import { connection } from 'next/server';
import { CircleAlert, CircleCheck, CircleX, LayoutDashboard } from 'lucide-react';
import { EmptyState, PageHeader, StatusBadge } from '@fsm/design-system';
import { getApiReadiness } from '@/lib/api';

export const metadata: Metadata = { title: 'Overview' };

export default async function OverviewPage() {
  await connection();
  const readiness = await getApiReadiness();

  return (
    <>
      <PageHeader
        title="Overview"
        description="What needs attention now across your service business."
      />
      <div className="grid gap-6">
        <EmptyState icon={<LayoutDashboard className="size-8" />} title="No workspace data yet">
          Today&apos;s jobs, unassigned work, quotes awaiting response and overdue invoices will
          appear here once your workspace is set up. Every figure will come from your own records.
        </EmptyState>

        <section
          aria-labelledby="system-status"
          className="rounded-lg border border-border bg-surface p-4"
        >
          <h2 id="system-status" className="text-title-sm font-semibold">
            System status
          </h2>
          <dl className="mt-3 flex flex-wrap items-center gap-3 text-body">
            <dt className="text-secondary">API</dt>
            <dd data-testid="api-status">
              {readiness.state === 'ready' ? (
                <StatusBadge tone="success" icon={<CircleCheck className="size-3.5" />}>
                  Connected
                </StatusBadge>
              ) : readiness.state === 'not_ready' ? (
                <StatusBadge tone="warning" icon={<CircleAlert className="size-3.5" />}>
                  Running, database unavailable
                </StatusBadge>
              ) : (
                <StatusBadge tone="danger" icon={<CircleX className="size-3.5" />}>
                  Unreachable
                </StatusBadge>
              )}
            </dd>
          </dl>
        </section>
      </div>
    </>
  );
}
