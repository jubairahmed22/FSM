import Link from 'next/link';
import { Compass } from 'lucide-react';
import { EmptyState } from '@fsm/design-system';

export default function NotFound() {
  return (
    <main className="mx-auto max-w-xl p-8">
      <EmptyState
        icon={<Compass className="size-8" />}
        title="Page not found"
        action={
          <Link
            className="rounded-md bg-brand px-4 py-2 font-medium text-brand-contrast hover:bg-brand-hover"
            href="/app/overview"
          >
            Go to overview
          </Link>
        }
      >
        The address may be mistyped, or the page may have moved.
      </EmptyState>
    </main>
  );
}
