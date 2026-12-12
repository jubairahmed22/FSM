import { Suspense } from 'react';
import { PageHeader } from '@fsm/design-system';
import { InsightsNav } from './insights-nav';

export default function InsightsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Reports"
        description="Visits, jobs, quotes, invoices and job documentation for the dates you choose, in your organization's timezone."
      />
      <Suspense>
        <InsightsNav />
      </Suspense>
      {children}
    </div>
  );
}
