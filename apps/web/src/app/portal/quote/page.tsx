import type { Metadata } from 'next';
import { PublicQuoteView } from './public-quote';

export const metadata: Metadata = {
  title: 'Your quote',
  robots: { index: false, follow: false },
  // The token lives in the URL fragment; never leak this page's URL to other sites.
  referrer: 'no-referrer',
};

/** QUO-003/004: the customer's quote page. No sign-in; the link token is the credential. */
export default function PublicQuotePage() {
  return (
    <main id="main" className="flex min-h-dvh justify-center px-4 py-10">
      <div className="w-full max-w-4xl">
        <PublicQuoteView />
      </div>
    </main>
  );
}
