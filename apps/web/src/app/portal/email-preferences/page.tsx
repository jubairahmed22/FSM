import type { Metadata } from 'next';
import { EmailPreferences } from './email-preferences';

export const metadata: Metadata = {
  title: 'Email preferences',
  robots: { index: false, follow: false },
  // The token lives in the URL fragment; never leak this page's URL to other sites.
  referrer: 'no-referrer',
};

/** CRM-005: where a customer turns service emails off or back on. No sign-in; the link is the key. */
export default function EmailPreferencesPage() {
  return (
    <main id="main" className="flex min-h-dvh justify-center px-4 py-10">
      <div className="w-full max-w-xl">
        <EmailPreferences />
      </div>
    </main>
  );
}
