import { DisplayFormatProvider } from '@/components/display-format';
import { FeedbackProvider } from '@/components/feedback';
import { HydrationGate } from '@/components/hydration-gate';
import { Sidebar } from '@/components/sidebar';
import { TopBar } from '@/components/top-bar';
import { requireActiveOrganization, requireMe } from '@/lib/api';
import { displayFormatOf } from '@/lib/format';

/** Office workspace shell: navigation, top bar and content region (PRD 4.3). Requires sign-in. */
export default async function OfficeLayout({ children }: { children: React.ReactNode }) {
  const me = await requireMe('/app/overview');
  const organization = await requireActiveOrganization(me);

  return (
    <DisplayFormatProvider value={displayFormatOf(organization)}>
      <FeedbackProvider>
        <div className="flex min-h-dvh">
          <a
            href="#main"
            className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2"
          >
            Skip to content
          </a>
          <Sidebar />
          <div className="flex min-w-0 flex-1 flex-col">
            <TopBar
              me={me}
              activeOrganizationId={organization.id}
              roleName={organization.membership.role.name}
              permissions={organization.membership.permissions}
            />
            <main
              id="main"
              tabIndex={-1}
              className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 md:px-6"
            >
              <HydrationGate>{children}</HydrationGate>
            </main>
          </div>
        </div>
      </FeedbackProvider>
    </DisplayFormatProvider>
  );
}
