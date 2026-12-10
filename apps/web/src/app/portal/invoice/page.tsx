import type { Metadata } from 'next';
import { PublicInvoiceView } from './public-invoice';

export const metadata: Metadata = {
  title: 'Your invoice',
  robots: { index: false, follow: false },
  // The token lives in the URL fragment; never leak this page's URL to other sites.
  referrer: 'no-referrer',
};

/** CUS-002: the customer's invoice page. No sign-in; the link token is the credential. */
export default function PublicInvoicePage() {
  return (
    <main id="main" className="flex min-h-dvh justify-center px-4 py-10">
      <div className="w-full max-w-4xl">
        <PublicInvoiceView />
      </div>
    </main>
  );
}
