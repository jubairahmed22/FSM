'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { RequestForm, ServiceCategory } from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
import { primaryButton, secondaryButton } from '@/components/ui';
import { sendJson } from '@/lib/client-api';

/** REQ-004 form management: share link, enable/disable, rotate the token. */
export function RequestFormsManager({
  organizationId,
  forms,
  categories,
  origin,
}: {
  organizationId: string;
  forms: RequestForm[];
  categories: ServiceCategory[];
  origin: string;
}) {
  const router = useRouter();
  const { toast, confirm } = useFeedback();
  const [busy, setBusy] = useState(false);

  async function call(path: string, body: unknown, method: string, success: string) {
    setBusy(true);
    const result = await sendJson(path, body, { method, organizationId });
    setBusy(false);
    if (!result.ok) return toast(result.problem.detail ?? 'Not saved. Try again.', 'error');
    toast(success);
    router.refresh();
  }

  if (forms.length === 0) {
    return (
      <div className="grid max-w-xl gap-3 rounded-lg border border-border bg-surface p-6">
        <p className="text-body">
          Create a form to get a link customers can use to send you requests. Each request arrives
          in Requests as <strong>New</strong>, with the customer and address added for you.
        </p>
        <button
          type="button"
          disabled={busy}
          className={`${primaryButton} justify-self-start`}
          onClick={() => void call('/api/v1/request-forms', {}, 'POST', 'Online form created.')}
        >
          Create online form
        </button>
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      {forms.map((form) => {
        const url = `${origin}/portal/request/${form.token}`;
        const base = `/api/v1/request-forms/${form.id}`;
        return (
          <section
            key={form.id}
            aria-labelledby={`form-${form.id}`}
            className="grid max-w-3xl gap-4 rounded-lg border border-border bg-surface p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id={`form-${form.id}`} className="text-title-sm font-semibold">
                {form.name}
              </h2>
              <span
                data-testid="form-state"
                className={`text-label font-medium ${form.enabled ? 'text-success' : 'text-secondary'}`}
              >
                {form.enabled ? 'Accepting requests' : 'Turned off'}
              </span>
            </div>
            <div className="grid gap-1">
              <label htmlFor={`url-${form.id}`} className="text-label font-medium">
                Link to share
              </label>
              <div className="flex flex-wrap gap-2">
                <input
                  id={`url-${form.id}`}
                  readOnly
                  value={url}
                  onFocus={(e) => e.currentTarget.select()}
                  className="h-10 min-w-0 flex-1 rounded-md border border-border-strong bg-surface-muted px-3 font-mono text-label"
                />
                <button
                  type="button"
                  className={secondaryButton}
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(url)
                      .then(() => toast('Link copied.'))
                      .catch(() => toast('Copy the link from the field.', 'info'))
                  }
                >
                  Copy link
                </button>
                <a href={url} target="_blank" rel="noreferrer" className={secondaryButton}>
                  Open form
                </a>
              </div>
            </div>
            <label className="grid gap-1 text-label font-medium">
              Category for new requests
              <select
                defaultValue={form.serviceCategoryId ?? ''}
                disabled={busy}
                onChange={(e) =>
                  void call(
                    base,
                    { serviceCategoryId: e.target.value || null, version: form.version },
                    'PATCH',
                    'Form updated.',
                  )
                }
                className="h-10 max-w-xs rounded-md border border-border-strong bg-surface px-2 text-body font-normal"
              >
                <option value="">None</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                className={secondaryButton}
                onClick={() =>
                  void call(
                    base,
                    { enabled: !form.enabled, version: form.version },
                    'PATCH',
                    form.enabled ? 'Form turned off.' : 'Form turned on.',
                  )
                }
              >
                {form.enabled ? 'Turn off' : 'Turn on'}
              </button>
              <button
                type="button"
                disabled={busy}
                className={`${secondaryButton} text-danger`}
                onClick={async () => {
                  if (
                    await confirm({
                      title: 'Replace the link?',
                      body: 'The current link stops working at once. Update it wherever you have shared it.',
                      confirmLabel: 'Replace link',
                      destructive: true,
                    })
                  )
                    void call(
                      base,
                      { rotateToken: true, version: form.version },
                      'PATCH',
                      'New link created.',
                    );
                }}
              >
                Replace link
              </button>
            </div>
          </section>
        );
      })}
    </div>
  );
}
