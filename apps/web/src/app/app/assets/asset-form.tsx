'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { AssetDetail } from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
import { Field, FormAlert, PrimaryButton, Select, TextInput } from '@/components/form';
import { fieldErrors, sendJson } from '@/lib/client-api';

/** JOB-008: add or edit equipment. A new item is placed at one of the customer's locations. */
export function AssetForm({
  organizationId,
  asset,
  locations,
  defaultLocationId,
}: {
  organizationId: string;
  asset?: AssetDetail;
  /** For a new item: the customer's active locations. */
  locations?: { id: string; label: string }[];
  defaultLocationId?: string;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const e = (k: string) => errors[k];

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (k: string) => String(data.get(k) ?? '').trim();
    const dateOrNull = (k: string) => text(k) || null;
    const body = {
      name: text('name'),
      category: text('category'),
      manufacturer: text('manufacturer'),
      model: text('model'),
      serialNumber: text('serialNumber'),
      installedOn: dateOrNull('installedOn'),
      warrantyExpiresOn: dateOrNull('warrantyExpiresOn'),
      notes: text('notes'),
      ...(asset ? { version: asset.version } : { serviceLocationId: text('serviceLocationId') }),
    };
    setPending(true);
    setErrors({});
    setAlert(null);
    const result = await sendJson<AssetDetail>(
      asset ? `/api/v1/assets/${asset.id}` : '/api/v1/assets',
      body,
      { method: asset ? 'PATCH' : 'POST', organizationId },
    );
    setPending(false);
    if (result.ok) {
      toast(asset ? 'Equipment saved.' : `Added ${result.data.name}.`);
      router.push(`/app/assets/${result.data.id}`);
      router.refresh();
    } else if (result.status === 422) {
      setErrors(fieldErrors(result.problem));
      setAlert('Some fields need attention.');
    } else {
      setAlert(result.problem.detail ?? 'The equipment was not saved. Try again.');
    }
  }

  return (
    <form onSubmit={onSubmit} className="grid max-w-2xl gap-5" noValidate>
      {alert ? <FormAlert>{alert}</FormAlert> : null}
      {asset ? null : (
        <Field id="serviceLocationId" label="Service location" error={e('serviceLocationId')}>
          <Select id="serviceLocationId" defaultValue={defaultLocationId} required>
            {(locations ?? []).map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field id="name" label="Name" hint="For example: Upstairs boiler" error={e('name')}>
        <TextInput
          id="name"
          required
          maxLength={200}
          defaultValue={asset?.name}
          error={e('name')}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="category" label="Type (optional)" error={e('category')}>
          <TextInput
            id="category"
            maxLength={100}
            placeholder="Heating, cooling, plumbing…"
            defaultValue={asset?.category}
          />
        </Field>
        <Field id="manufacturer" label="Manufacturer (optional)" error={e('manufacturer')}>
          <TextInput id="manufacturer" maxLength={100} defaultValue={asset?.manufacturer} />
        </Field>
        <Field id="model" label="Model (optional)" error={e('model')}>
          <TextInput id="model" maxLength={100} defaultValue={asset?.model} />
        </Field>
        <Field id="serialNumber" label="Serial number (optional)" error={e('serialNumber')}>
          <TextInput id="serialNumber" maxLength={100} defaultValue={asset?.serialNumber} />
        </Field>
        <Field id="installedOn" label="Installed on (optional)" error={e('installedOn')}>
          <TextInput
            id="installedOn"
            type="date"
            defaultValue={asset?.installedOn ?? ''}
            error={e('installedOn')}
          />
        </Field>
        <Field
          id="warrantyExpiresOn"
          label="Warranty ends on (optional)"
          error={e('warrantyExpiresOn')}
        >
          <TextInput
            id="warrantyExpiresOn"
            type="date"
            defaultValue={asset?.warrantyExpiresOn ?? ''}
            error={e('warrantyExpiresOn')}
          />
        </Field>
      </div>
      <Field id="notes" label="Notes (optional)" error={e('notes')}>
        <textarea
          id="notes"
          name="notes"
          rows={3}
          maxLength={5000}
          defaultValue={asset?.notes}
          className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body"
        />
      </Field>
      <div>
        <PrimaryButton pending={pending}>
          {asset ? 'Save equipment' : 'Add equipment'}
        </PrimaryButton>
      </div>
    </form>
  );
}
