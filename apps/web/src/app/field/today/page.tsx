import type { Metadata } from 'next';
import { CalendarCheck } from 'lucide-react';
import { EmptyState } from '@fsm/design-system';

export const metadata: Metadata = { title: 'Today' };

export default function FieldTodayPage() {
  return (
    <>
      <h1 className="mb-4 text-title font-semibold">Today</h1>
      <EmptyState icon={<CalendarCheck className="size-8" />} title="No visits assigned">
        Your assigned visits for today will appear here in order, with directions, customer contact
        and checklists. Technician sign-in arrives in the next release.
      </EmptyState>
    </>
  );
}
