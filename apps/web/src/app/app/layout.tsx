import { Sidebar } from '@/components/sidebar';

/** Office workspace shell: navigation, top bar and content region (PRD 4.3). */
export default function OfficeLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2"
      >
        Skip to content
      </a>
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center gap-3 border-b border-border bg-surface px-4 md:px-6">
          <span className="font-semibold text-brand md:hidden">FSM</span>
          <p className="ml-auto text-label text-secondary">
            Sign-in and workspaces arrive in the next release.
          </p>
        </header>
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 md:px-6">
          {children}
        </main>
      </div>
    </div>
  );
}
