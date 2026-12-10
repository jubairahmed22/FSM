import type { Metadata } from 'next';
import { PublicShareView } from './public-share';

export const metadata: Metadata = {
  title: 'Shared with you',
  robots: { index: false, follow: false },
  // The token lives in the URL fragment; never leak this page's URL to other sites.
  referrer: 'no-referrer',
};

/** VIS-019: a shared report or set of photos. No sign-in; the link token is the credential. */
export default function SharePage() {
  return (
    <main id="main" className="flex min-h-dvh justify-center px-4 py-10">
      <div className="w-full max-w-4xl">
        <PublicShareView />
      </div>
    </main>
  );
}
