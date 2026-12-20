'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { NotificationMessage, NotificationSettings } from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
import { Field, Select, TextInput } from '@/components/form';
import { secondaryButton } from '@/components/ui';
import { sendJson } from '@/lib/client-api';

const REVIEW_DELAYS = [0, 1, 2, 3, 5, 7, 14] as const;

/** "as soon as a job is completed", "1 day after a job is completed", … */
function delayPhrase(days: number) {
  if (days === 0) return 'as soon as a job is completed';
  return `${days} ${days === 1 ? 'day' : 'days'} after a job is completed`;
}

/** NOT-002 / REQ-006: organization switches for customer emails, and a delivery check. */
export function OrganizationControls({
  organizationId,
  initial,
  portalPath,
}: {
  organizationId: string;
  initial: NotificationSettings;
  /** CUS-005: where customers sign in, once the portal is on. */
  portalPath: string;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [settings, setSettings] = useState(initial);
  const [busy, setBusy] = useState(false);

  type Switch = Exclude<keyof NotificationSettings, 'reviewUrl' | 'reviewRequestDelayDays'>;
  const MESSAGES: Record<Switch, [on: string, off: string]> = {
    customerVisitEmails: [
      'Customers will be emailed about their visits.',
      'Customers will no longer be emailed about their visits.',
    ],
    customerRequestEmails: [
      'Customers will get a receipt for web requests.',
      'Customers will no longer get a receipt for web requests.',
    ],
    customerPortal: [
      'Customers can now sign in to the portal.',
      'The customer portal is off. Signed-in customers lose access at their next visit.',
    ],
  };

  async function save(key: Switch, value: boolean) {
    // Show the choice at once; put it back if the save fails.
    const before = settings;
    setSettings({ ...settings, [key]: value });
    setBusy(true);
    const result = await sendJson<NotificationSettings>(
      '/api/v1/settings/notifications',
      { [key]: value },
      { method: 'PUT', organizationId },
    );
    setBusy(false);
    if (!result.ok) {
      setSettings(before);
      return toast(result.problem.detail ?? 'Not saved. Try again.', 'error');
    }
    setSettings(result.data);
    toast(MESSAGES[key][result.data[key] ? 0 : 1]);
  }

  const [reviewUrl, setReviewUrl] = useState(initial.reviewUrl ?? '');
  const [reviewError, setReviewError] = useState<string | undefined>();

  async function saveReviewUrl(e: React.FormEvent) {
    e.preventDefault();
    const value = reviewUrl.trim() || null;
    setBusy(true);
    setReviewError(undefined);
    const result = await sendJson<NotificationSettings>(
      '/api/v1/settings/notifications',
      { reviewUrl: value },
      { method: 'PUT', organizationId },
    );
    setBusy(false);
    if (!result.ok) {
      const detail = result.problem.errors?.[0]?.message ?? result.problem.detail;
      setReviewError(detail ?? 'Not saved. Try again.');
      return;
    }
    setSettings(result.data);
    setReviewUrl(result.data.reviewUrl ?? '');
    toast(
      result.data.reviewUrl
        ? 'Review link saved. Completed jobs can now ask for a review.'
        : 'Review link removed. Review requests are off.',
    );
  }

  async function saveReviewDelay(raw: string) {
    const value = raw === '' ? null : Number(raw);
    const before = settings;
    setSettings({ ...settings, reviewRequestDelayDays: value });
    setBusy(true);
    const result = await sendJson<NotificationSettings>(
      '/api/v1/settings/notifications',
      { reviewRequestDelayDays: value },
      { method: 'PUT', organizationId },
    );
    setBusy(false);
    if (!result.ok) {
      setSettings(before);
      return toast(result.problem.detail ?? 'Not saved. Try again.', 'error');
    }
    setSettings(result.data);
    const days = result.data.reviewRequestDelayDays;
    toast(
      days === null
        ? 'Automatic review requests are off. Staff can still ask from the job page.'
        : `Customers will be asked ${delayPhrase(days)}, starting with jobs completed from now on.`,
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
      <Toggle
        checked={settings.customerVisitEmails}
        disabled={busy}
        onChange={(v) => void save('customerVisitEmails', v)}
        title="Email customers about their visits"
        hint="When a visit is booked, moved or cancelled, and a reminder the day before. Customers who asked not to get service emails are skipped. Quotes and invoices you send are not affected."
      />
      <Toggle
        checked={settings.customerRequestEmails}
        disabled={busy}
        onChange={(v) => void save('customerRequestEmails', v)}
        title="Send a receipt for web requests"
        hint="Emails the request number to whoever sends your request form, once. Customers who asked not to get service emails are skipped."
      />
      <Toggle
        checked={settings.customerPortal}
        disabled={busy}
        onChange={(v) => void save('customerPortal', v)}
        title="Let customers sign in to the customer portal"
        hint="Customers enter their email and get a single-use sign-in link if the address is on their record (theirs or a contact's). They see their upcoming appointments, completed visits and invoices, nothing else."
      />
      {settings.customerPortal ? (
        <p className="text-label text-secondary">
          Portal address:{' '}
          <a href={portalPath} target="_blank" rel="noreferrer" className="text-brand underline">
            {portalPath}
          </a>
        </p>
      ) : null}
      <form
        onSubmit={(e) => void saveReviewUrl(e)}
        className="grid gap-3 rounded-md border border-border bg-surface p-4"
        aria-labelledby="review-link-title"
      >
        <span className="grid gap-0.5">
          <span id="review-link-title" className="text-body font-medium">
            Review requests
          </span>
          <span className="text-label text-secondary">
            After a completed job, the customer can be emailed this link once, by staff from the job
            page or automatically. Every customer gets the same link, whatever their experience;
            customers who turned service emails off are skipped. Leave it empty to turn review
            requests off.
          </span>
        </span>
        <Field id="review-url" label="Review page link" error={reviewError}>
          <TextInput
            id="review-url"
            type="url"
            inputMode="url"
            placeholder="https://"
            maxLength={500}
            value={reviewUrl}
            error={reviewError}
            onChange={(e) => setReviewUrl(e.currentTarget.value)}
          />
        </Field>
        <div>
          <button
            type="submit"
            className={secondaryButton}
            disabled={busy || reviewUrl.trim() === (settings.reviewUrl ?? '')}
          >
            Save review link
          </button>
        </div>
        <Field
          id="review-delay"
          label="Ask automatically"
          hint={
            settings.reviewUrl
              ? 'Only jobs completed after you turn this on. Staff can still ask sooner from the job page, and nobody is asked twice.'
              : 'Save a review page link first.'
          }
        >
          <Select
            id="review-delay"
            aria-describedby="review-delay-hint"
            value={settings.reviewRequestDelayDays ?? ''}
            disabled={busy || !settings.reviewUrl}
            onChange={(e) => void saveReviewDelay(e.currentTarget.value)}
          >
            <option value="">Off: staff ask from the job page</option>
            {[
              ...new Set([
                ...REVIEW_DELAYS,
                // A value set through the API that is not a preset still shows as chosen.
                ...(settings.reviewRequestDelayDays === null
                  ? []
                  : [settings.reviewRequestDelayDays]),
              ]),
            ]
              .sort((a, b) => a - b)
              .map((d) => (
                <option key={d} value={d}>
                  {delayPhrase(d).replace(/^./, (c) => c.toUpperCase())}
                </option>
              ))}
          </Select>
        </Field>
      </form>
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

function Toggle({
  checked,
  disabled,
  onChange,
  title,
  hint,
}: {
  checked: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
  title: string;
  hint: string;
}) {
  return (
    <label className="flex items-start gap-3 rounded-md border border-border bg-surface p-4">
      <input
        type="checkbox"
        className="mt-1 size-4"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.currentTarget.checked)}
      />
      <span className="grid gap-0.5">
        <span className="text-body font-medium">{title}</span>
        <span className="text-label text-secondary">{hint}</span>
      </span>
    </label>
  );
}
