import type { Metadata } from 'next';
import { SandboxCheckoutView } from './sandbox-checkout';

export const metadata: Metadata = {
  title: 'Sandbox payment',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

/**
 * FIN-006: the simulated payment provider's page, for development and tests only. The API
 * refuses these requests unless the sandbox provider is configured, which production refuses.
 */
export default function SandboxCheckoutPage() {
  return (
    <main id="main" className="flex min-h-dvh justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <SandboxCheckoutView />
      </div>
    </main>
  );
}
