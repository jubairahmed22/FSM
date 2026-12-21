import type { Metadata, Viewport } from 'next';
import { DialogFocusReturn } from '@/components/dialog-focus-return';
import { HydrationGate } from '@/components/hydration-gate';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'FSM', template: '%s · FSM' },
  description: 'Field service management: requests, quotes, scheduling, field work and invoicing.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f6f7f9' },
    { media: '(prefers-color-scheme: dark)', color: '#0f1216' },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-dvh bg-background text-primary">
        <HydrationGate>{children}</HydrationGate>
        <DialogFocusReturn />
      </body>
    </html>
  );
}
