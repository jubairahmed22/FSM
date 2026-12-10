'use client';

import { useState } from 'react';
import type { NotificationPreference } from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
import { sendJson } from '@/lib/client-api';

/** NOT-001: the current member's own staff emails. Each switch saves on change. */
export function MyPreferences({
  organizationId,
  initial,
}: {
  organizationId: string;
  initial: NotificationPreference[];
}) {
  const { toast } = useFeedback();
  const [preferences, setPreferences] = useState(initial);
  const [saving, setSaving] = useState<string | null>(null);

  const set = (category: NotificationPreference['category'], email: boolean) =>
    setPreferences((current) =>
      current.map((p) => (p.category === category ? { ...p, email } : p)),
    );

  async function change(category: NotificationPreference['category'], email: boolean) {
    // Show the choice at once; put it back if the save fails.
    set(category, email);
    setSaving(category);
    const result = await sendJson<{ preferences: NotificationPreference[] }>(
      '/api/v1/me/notification-preferences',
      { preferences: [{ category, email }] },
      { method: 'PUT', organizationId },
    );
    setSaving(null);
    if (!result.ok) {
      set(category, !email);
      return toast(result.problem.detail ?? 'Not saved. Try again.', 'error');
    }
    setPreferences(result.data.preferences);
    toast(email ? 'Emails turned on.' : 'Emails turned off.');
  }

  return (
    <fieldset className="grid gap-3">
      <legend className="sr-only">Emails I receive</legend>
      {preferences.map((p) => (
        <label
          key={p.category}
          className="flex items-start gap-3 rounded-md border border-border bg-surface p-4"
        >
          <input
            type="checkbox"
            className="mt-1 size-4"
            checked={p.email}
            disabled={saving === p.category}
            onChange={(e) => void change(p.category, e.currentTarget.checked)}
          />
          <span className="grid gap-0.5">
            <span className="text-body font-medium">{p.label}</span>
            <span className="text-label text-secondary">{p.description}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
