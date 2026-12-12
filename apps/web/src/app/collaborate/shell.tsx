import type { ReactNode } from 'react';

/** The frame of the collaborator pages: no organization navigation, they are not members. */
export function CollaborateShell({
  children,
  wide = false,
}: {
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <main id="main" className="min-h-dvh px-4 py-8">
      <div className={`mx-auto w-full ${wide ? 'max-w-5xl' : 'max-w-md'}`}>
        <p className="mb-6 text-center text-title font-semibold text-brand">FSM</p>
        {children}
      </div>
    </main>
  );
}
