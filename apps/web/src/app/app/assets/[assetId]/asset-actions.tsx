'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { AssetDetail } from '@fsm/contracts';
import { ASSET_EVENT_TYPES } from '@fsm/domain';
import { useFeedback } from '@/components/feedback';
import { Field, FormAlert, PrimaryButton, Select, TextInput } from '@/components/form';
import { secondaryButton } from '@/components/ui';
import { fieldErrors, sendJson } from '@/lib/client-api';
import { ASSET_EVENT_LABELS } from '../status';

/** JOB-008: record maintenance, a repair, an inspection or a note against the equipment. */
export function RecordEventForm({
  organizationId,
  asset,
  today,
  jobs,
}: {
  organizationId: string;
  asset: AssetDetail;
  today: string;
  /** Jobs linked to this equipment, newest first. */
  jobs: { id: string; number: string }[];
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (k: string) => String(data.get(k) ?? '').trim();
    setPending(true);
    setErrors({});
    setAlert(null);
    const result = await sendJson<AssetDetail>(
      `/api/v1/assets/${asset.id}/events`,
      {
        type: text('eventType'),
        occurredOn: text('occurredOn'),
        description: text('description'),
        jobId: text('eventJobId') || null,
      },
      { organizationId },
    );
    setPending(false);
    if (result.ok) {
      form.reset();
      toast('Service recorded.');
      router.refresh();
    } else if (result.status === 422) {
      const raw = fieldErrors(result.problem);
      setErrors({
        eventType: raw.type ?? '',
        occurredOn: raw.occurredOn ?? '',
        description: raw.description ?? '',
        eventJobId: raw.jobId ?? '',
      });
      setAlert('Some fields need attention.');
    } else {
      setAlert(result.problem.detail ?? 'The service was not recorded. Try again.');
    }
  }

  const e = (k: string) => errors[k] || undefined;
  return (
    <form
      onSubmit={onSubmit}
      aria-labelledby="record-heading"
      className="grid gap-3 rounded-lg border border-border bg-surface p-4"
      noValidate
    >
      <h2 id="record-heading" className="text-title-sm font-semibold">
        Record service
      </h2>
      {alert ? <FormAlert>{alert}</FormAlert> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="eventType" label="What was done" error={e('eventType')}>
          <Select id="eventType" defaultValue="maintenance">
            {ASSET_EVENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {ASSET_EVENT_LABELS[t]}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="occurredOn" label="Date" error={e('occurredOn')}>
          <TextInput
            id="occurredOn"
            type="date"
            max={today}
            defaultValue={today}
            error={e('occurredOn')}
          />
        </Field>
      </div>
      {jobs.length > 0 ? (
        <Field id="eventJobId" label="On job (optional)" error={e('eventJobId')}>
          <Select id="eventJobId" defaultValue="">
            <option value="">Not tied to a job</option>
            {jobs.map((j) => (
              <option key={j.id} value={j.id}>
                {j.number}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      <Field id="description" label="Details" error={e('description')}>
        <textarea
          id="description"
          name="description"
          rows={3}
          required
          maxLength={2000}
          aria-invalid={e('description') ? true : undefined}
          className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body"
        />
      </Field>
      <p className="text-caption text-secondary">Recorded service cannot be edited later.</p>
      <div>
        <PrimaryButton pending={pending}>Record service</PrimaryButton>
      </div>
    </form>
  );
}

/** Archive hides equipment that was removed or replaced; restore brings it back. */
export function ArchiveAssetButton({
  organizationId,
  asset,
}: {
  organizationId: string;
  asset: AssetDetail;
}) {
  const router = useRouter();
  const { toast, confirm } = useFeedback();
  const [busy, setBusy] = useState(false);
  const archiving = asset.status === 'active';

  async function run() {
    if (archiving) {
      const ok = await confirm({
        title: `Archive ${asset.name}?`,
        body: 'Use this when the equipment was removed or replaced. Its history is kept.',
        confirmLabel: 'Archive',
      });
      if (!ok) return;
    }
    setBusy(true);
    const result = await sendJson(
      `/api/v1/assets/${asset.id}`,
      { version: asset.version, status: archiving ? 'archived' : 'active' },
      { method: 'PATCH', organizationId },
    );
    setBusy(false);
    if (result.ok) toast(archiving ? 'Equipment archived.' : 'Equipment restored.');
    else toast(result.problem.detail ?? 'Nothing was changed.', 'error');
    router.refresh();
  }

  return (
    <button type="button" disabled={busy} onClick={() => void run()} className={secondaryButton}>
      {archiving ? 'Archive' : 'Restore'}
    </button>
  );
}
