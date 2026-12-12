'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Copy, KeyRound, Pause, Pencil, Play, Plus, Send, Webhook } from 'lucide-react';
import type { WebhookEndpoint, WebhookEndpointWithSecret } from '@fsm/contracts';
import {
  WEBHOOK_EVENT_LABELS,
  WEBHOOK_EVENT_TYPES,
  WEBHOOK_SECRET_OVERLAP_HOURS,
  type WebhookEventType,
} from '@fsm/domain';
import { StatusBadge } from '@fsm/design-system';
import { useDisplayFormat } from '@/components/display-format';
import { Field, FormAlert, TextInput } from '@/components/form';
import { useFeedback } from '@/components/feedback';
import { primaryButton, secondaryButton, textLink } from '@/components/ui';
import { fieldErrors, sendJson } from '@/lib/client-api';
import { DeliveryStatusBadge } from './delivery-status';

const dialogClass =
  'm-auto w-full max-w-xl rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40';

/** VIS-032: add, edit, pause, test and rotate the secrets of webhook endpoints. */
export function WebhookManager({
  organizationId,
  endpoints,
}: {
  organizationId: string;
  endpoints: WebhookEndpoint[];
}) {
  const router = useRouter();
  const { toast, confirm } = useFeedback();
  const format = useDisplayFormat();
  const [editing, setEditing] = useState<WebhookEndpoint | 'new' | null>(null);
  const [revealed, setRevealed] = useState<{ url: string; secret: string } | null>(null);

  async function act(
    endpoint: WebhookEndpoint,
    path: string,
    body: unknown,
    method: string,
    done: string,
  ) {
    const r = await sendJson<unknown>(`/api/v1/webhooks/${endpoint.id}${path}`, body, {
      method,
      organizationId,
    });
    if (r.ok) {
      toast(done);
      router.refresh();
    } else toast(r.problem.detail ?? 'Not saved.', 'error');
    return r;
  }

  async function rotate(endpoint: WebhookEndpoint) {
    const ok = await confirm({
      title: 'Rotate the signing secret?',
      body: `A new secret is shown once. The current one keeps signing alongside it for ${WEBHOOK_SECRET_OVERLAP_HOURS} hours, so you can update your endpoint without missing events.`,
      confirmLabel: 'Rotate secret',
    });
    if (!ok) return;
    const r = await act(endpoint, '/rotate-secret', undefined, 'POST', 'New secret created.');
    if (r.ok) {
      const data = r.data as WebhookEndpointWithSecret;
      setRevealed({ url: data.endpoint.url, secret: data.secret });
    }
  }

  return (
    <section className="grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => setEditing('new')} className={primaryButton}>
          <Plus aria-hidden="true" className="size-4" />
          Add endpoint
        </button>
        <Link href="/app/settings/webhooks/deliveries" className={textLink}>
          Delivery log
        </Link>
      </div>
      {revealed ? <SecretPanel {...revealed} onDone={() => setRevealed(null)} /> : null}
      {endpoints.length === 0 ? (
        <p className="text-body text-secondary">
          No endpoints yet. Add one to send events such as “Invoice issued” to your accounting or
          reporting system.
        </p>
      ) : null}
      <ul className="grid gap-3">
        {endpoints.map((e) => (
          <li
            key={e.id}
            data-testid="webhook-endpoint"
            aria-label={e.url}
            className="grid gap-3 rounded-lg border border-border bg-surface p-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="grid min-w-0 gap-0.5">
                <span className="inline-flex items-center gap-2 font-medium">
                  <Webhook aria-hidden="true" className="size-4 shrink-0" />
                  <span className="break-all">{e.url}</span>
                </span>
                {e.description ? (
                  <span className="text-label text-secondary">{e.description}</span>
                ) : null}
                <span className="text-caption text-secondary">
                  Secret {e.secretHint}
                  {e.previousSecretExpiresAt
                    ? ` · previous secret also signs until ${format.dateTime(e.previousSecretExpiresAt)}`
                    : ''}
                </span>
              </div>
              {e.enabled ? (
                <StatusBadge tone="success" icon={<Play className="size-3.5" />}>
                  Active
                </StatusBadge>
              ) : (
                <StatusBadge tone="neutral" icon={<Pause className="size-3.5" />}>
                  Paused
                </StatusBadge>
              )}
            </div>
            <p className="text-label">
              <span className="font-medium">Events: </span>
              {e.eventTypes.map((t) => WEBHOOK_EVENT_LABELS[t as WebhookEventType] ?? t).join(', ')}
            </p>
            <p className="flex flex-wrap items-center gap-2 text-label text-secondary">
              {e.lastDelivery ? (
                <>
                  Last delivery <DeliveryStatusBadge status={e.lastDelivery.status} />
                  {format.dateTime(e.lastDelivery.at)}
                </>
              ) : (
                'Nothing sent yet'
              )}
              <span aria-hidden="true">·</span>
              <Link
                href={`/app/settings/webhooks/deliveries?endpointId=${e.id}`}
                className={textLink}
              >
                {e.deliveries.succeeded} delivered, {e.deliveries.pending} waiting
              </Link>
              {e.deliveries.failed > 0 ? (
                <Link
                  href={`/app/settings/webhooks/deliveries?endpointId=${e.id}&status=failed`}
                  className={`${textLink} text-danger`}
                >
                  {e.deliveries.failed} failed
                </Link>
              ) : null}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={secondaryButton}
                disabled={!e.enabled}
                onClick={() =>
                  void act(
                    e,
                    '/test',
                    undefined,
                    'POST',
                    'Test event queued. Check the delivery log.',
                  )
                }
              >
                <Send aria-hidden="true" className="size-4" />
                Send test event
              </button>
              <button type="button" className={secondaryButton} onClick={() => setEditing(e)}>
                <Pencil aria-hidden="true" className="size-4" />
                Edit
              </button>
              <button
                type="button"
                className={secondaryButton}
                onClick={() =>
                  void act(
                    e,
                    '',
                    { enabled: !e.enabled },
                    'PATCH',
                    e.enabled ? 'Endpoint paused.' : 'Endpoint resumed.',
                  )
                }
              >
                {e.enabled ? (
                  <Pause aria-hidden="true" className="size-4" />
                ) : (
                  <Play aria-hidden="true" className="size-4" />
                )}
                {e.enabled ? 'Pause' : 'Resume'}
              </button>
              <button type="button" className={secondaryButton} onClick={() => void rotate(e)}>
                <KeyRound aria-hidden="true" className="size-4" />
                Rotate secret
              </button>
            </div>
          </li>
        ))}
      </ul>
      {editing ? (
        <EndpointDialog
          organizationId={organizationId}
          endpoint={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(result) => {
            setEditing(null);
            if (result.secret) setRevealed({ url: result.url, secret: result.secret });
            toast(result.secret ? 'Endpoint added.' : 'Endpoint saved.');
            router.refresh();
          }}
        />
      ) : null}
    </section>
  );
}

function SecretPanel({ url, secret, onDone }: { url: string; secret: string; onDone: () => void }) {
  const { toast } = useFeedback();
  return (
    <div
      role="region"
      aria-label="Signing secret"
      className="grid gap-2 rounded-lg border border-warning/40 bg-warning-subtle p-4"
    >
      <p className="text-label font-medium">Copy the signing secret for {url} now</p>
      <p className="text-label text-secondary">
        It is shown only once. Use it to check the <code>FSM-Signature</code> header of each
        request.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <code
          data-testid="webhook-secret"
          className="break-all rounded-sm bg-surface px-2 py-1 text-label"
        >
          {secret}
        </code>
        <button
          type="button"
          className={secondaryButton}
          onClick={() =>
            void navigator.clipboard
              .writeText(secret)
              .then(() => toast('Secret copied.'))
              .catch(() => toast('Copy failed; select the secret and copy it.', 'error'))
          }
        >
          <Copy aria-hidden="true" className="size-4" />
          Copy
        </button>
        <button type="button" className={secondaryButton} onClick={onDone}>
          I have saved it
        </button>
      </div>
    </div>
  );
}

function EndpointDialog({
  organizationId,
  endpoint,
  onClose,
  onSaved,
}: {
  organizationId: string;
  endpoint: WebhookEndpoint | null;
  onClose: () => void;
  onSaved: (result: { url: string; secret: string | null }) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const selected = new Set(endpoint?.eventTypes ?? []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const body = {
      url: String(data.get('webhook-url') ?? '').trim(),
      description: String(data.get('webhook-description') ?? '').trim(),
      eventTypes: data.getAll('webhook-events').map(String),
    };
    setPending(true);
    const r = await sendJson<WebhookEndpointWithSecret | WebhookEndpoint>(
      endpoint ? `/api/v1/webhooks/${endpoint.id}` : '/api/v1/webhooks',
      body,
      { method: endpoint ? 'PATCH' : 'POST', organizationId },
    );
    setPending(false);
    if (r.ok) {
      return onSaved(
        'secret' in r.data
          ? { url: r.data.endpoint.url, secret: r.data.secret }
          : { url: r.data.url, secret: null },
      );
    }
    const fields = fieldErrors(r.problem);
    setErrors({ url: fields.url ?? '', eventTypes: fields.eventTypes ?? '' });
    setProblem(r.problem.detail ?? 'Not saved.');
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="webhook-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className={dialogClass}
    >
      <form onSubmit={submit} className="grid gap-4">
        <h2 id="webhook-title" className="text-title-sm font-semibold">
          {endpoint ? 'Edit endpoint' : 'Add endpoint'}
        </h2>
        {problem ? <FormAlert>{problem}</FormAlert> : null}
        <Field
          id="webhook-url"
          label="Endpoint URL"
          error={errors.url || undefined}
          hint="HTTPS address that accepts POST requests with a JSON body."
        >
          <TextInput
            id="webhook-url"
            type="url"
            required
            defaultValue={endpoint?.url ?? ''}
            placeholder="https://example.com/fsm-events"
            error={errors.url || undefined}
            hint="HTTPS address that accepts POST requests with a JSON body."
          />
        </Field>
        <Field id="webhook-description" label="Description (optional)">
          <TextInput
            id="webhook-description"
            maxLength={200}
            defaultValue={endpoint?.description ?? ''}
          />
        </Field>
        <fieldset
          className="grid gap-2"
          aria-describedby={errors.eventTypes ? 'webhook-events-error' : undefined}
        >
          <legend className="mb-1 text-label font-medium">Events to send</legend>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {WEBHOOK_EVENT_TYPES.map((type) => (
              <label key={type} className="flex items-center gap-2 text-body">
                <input
                  type="checkbox"
                  name="webhook-events"
                  value={type}
                  defaultChecked={selected.has(type)}
                  className="size-4"
                />
                {WEBHOOK_EVENT_LABELS[type]}
              </label>
            ))}
          </div>
          {errors.eventTypes ? (
            <p id="webhook-events-error" className="text-caption font-medium text-danger">
              {errors.eventTypes}
            </p>
          ) : null}
        </fieldset>
        <div className="flex justify-end gap-2">
          <button type="button" className={secondaryButton} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={primaryButton} disabled={pending}>
            {endpoint ? 'Save' : 'Add endpoint'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
