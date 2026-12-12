import type { Metadata } from 'next';
import { primaryButton } from '@/components/ui';

export const metadata: Metadata = {
  title: 'Sign in',
  robots: { index: false, follow: false },
  // The sign-in token is in this page's address; never pass it on to other sites.
  referrer: 'no-referrer',
};

/**
 * CUS-005: the page a sign-in link opens. Signing in needs a button press, so a mail
 * scanner that follows the link does not use it up.
 */
export default async function PortalVerifyPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ token?: string }>;
}) {
  const { slug } = await params;
  const { token } = await searchParams;
  return (
    <main id="main" className="flex min-h-dvh items-start justify-center px-4 py-16">
      <div className="w-full max-w-sm rounded-lg border border-border bg-surface p-6">
        <h1 className="text-title font-semibold">Sign in to your account</h1>
        {token ? (
          <form
            method="post"
            action={`/portal/account/${encodeURIComponent(slug)}/session`}
            className="mt-4 grid gap-3"
          >
            <input type="hidden" name="token" value={token} />
            <p className="text-body text-secondary">
              Continue to see your appointments and service history.
            </p>
            <button type="submit" className={primaryButton}>
              Continue
            </button>
          </form>
        ) : (
          <p role="alert" className="mt-4 text-body text-danger">
            This link is incomplete. Open the link from your email again, or ask for a new one.
          </p>
        )}
      </div>
    </main>
  );
}
