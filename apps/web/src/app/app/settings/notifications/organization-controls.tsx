'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { NotificationMessage, NotificationSettings } from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
import { secondaryButton } from '@/components/ui';
import { sendJson } from '@/lib/client-api';

/** NOT-002: organization switch for customer visit emails, and a delivery check. */
export function OrganizationControls({
  organizationId,
  initial,
}: {
  organizationId: string;
  initial: NotificationSettings;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [settings, setSettings] = useState(initial);
  const [busy, setBusy] = useState(false);

  async function save(customerVisitEmails: boolean) {
    // Show the choice at once; put it back if the save fails.
    setSettings({ customerVisitEmails });
    setBusy(true);
    const result = await sendJson<NotificationSettings>(
      '/api/v1/settings/notifications',
      { customerVisitEmails },
      { method: 'PUT', organizationId },
    );
    setBusy(false);
    if (!result.ok) {
      setSettings({ customerVisitEmails: !customerVisitEmails });
      return toast(result.problem.detail ?? 'Not saved. Try again.', 'error');
    }
    setSettings(result.data);
    toast(
      result.data.customerVisitEmails
        ? 'Customers will be emailed about their visits.'
        : 'Customers will no longer be emailed about their visits.',
    );
  }

  async function sendTest() {
    setBusy(true);
    const result = await sendJson<NotificationMessage>('/api/v1/notifications/test', undefined, {
      organizationId,
    });
    setBusy(false);
    if (!result.ok) return toast(result.problem.detail ?? 'Not sent. Try again.', 'error');
    toast(`Test email on its way to ${result.data.recipient.email ?? 'you'}.`);
    router.refresh();
  }

  return (
    <div className="grid gap-4">
      <label className="flex items-start gap-3 rounded-md border border-border bg-surface p-4">
        <input
          type="checkbox"
          className="mt-1 size-4"
          checked={settings.customerVisitEmails}
          disabled={busy}
          onChange={(e) => void save(e.currentTarget.checked)}
        />
        <span className="grid gap-0.5">
          <span className="text-body font-medium">Email customers about their visits</span>
          <span className="text-label text-secondary">
            When a visit is booked, moved or cancelled. Customers who asked not to get service
            emails are skipped. Quotes and invoices you send are not affected.
          </span>
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className={secondaryButton}
          disabled={busy}
          onClick={() => void sendTest()}
        >
          Send me a test email
        </button>
        <span className="text-label text-secondary">
          Checks that email from this organization reaches you.
        </span>
      </div>
    </div>
  );
}
