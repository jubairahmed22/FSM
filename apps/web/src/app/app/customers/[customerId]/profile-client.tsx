'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { CustomerContact, ServiceLocation } from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
import { Field, FormAlert, PrimaryButton, TextInput } from '@/components/form';
import { fieldErrors, sendJson } from '@/lib/client-api';

const secondary =
  'inline-flex h-9 items-center rounded-md border border-border bg-surface px-3 text-label font-medium hover:bg-surface-muted disabled:opacity-60';

function useAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(
    path: string,
    body: unknown,
    init: { method?: string; organizationId: string },
  ) {
    setBusy(true);
    setError(null);
    const result = await sendJson(path, body, init);
    setBusy(false);
    if (!result.ok) setError(result.problem.detail ?? 'That did not work. Try again.');
    router.refresh();
    return result;
  }
  return { busy, error, run };
}

export function ArchiveButton({
  organizationId,
  customerId,
  archived,
}: {
  organizationId: string;
  customerId: string;
  archived: boolean;
}) {
  const { busy, error, run } = useAction();
  const { confirm } = useFeedback();
  return (
    <div>
      <button
        type="button"
        disabled={busy}
        className={`${secondary} h-10 px-4 ${archived ? '' : 'text-danger'}`}
        onClick={async () => {
          if (
            !archived &&
            !(await confirm({
              title: 'Archive this customer?',
              body: 'Their history is kept and you can restore them at any time.',
              confirmLabel: 'Archive',
              destructive: true,
            }))
          )
            return;
          void run(
            `/api/v1/customers/${customerId}/${archived ? 'restore' : 'archive'}`,
            {},
            { organizationId },
          );
        }}
      >
        {archived ? 'Restore' : 'Archive'}
      </button>
      {error ? (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function ContactActions({
  organizationId,
  customerId,
  contact,
}: {
  organizationId: string;
  customerId: string;
  contact: CustomerContact;
}) {
  const { busy, error, run } = useAction();
  const { confirm } = useFeedback();
  const base = `/api/v1/customers/${customerId}/contacts/${contact.id}`;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {!contact.isPrimary ? (
        <button
          type="button"
          disabled={busy}
          className={secondary}
          onClick={() => run(base, { isPrimary: true }, { method: 'PATCH', organizationId })}
        >
          Make primary<span className="sr-only"> contact: {contact.name}</span>
        </button>
      ) : null}
      <button
        type="button"
        disabled={busy}
        className={`${secondary} text-danger`}
        onClick={async () => {
          if (
            await confirm({
              title: `Remove ${contact.name}?`,
              confirmLabel: 'Remove',
              destructive: true,
            })
          )
            void run(base, undefined, { method: 'DELETE', organizationId });
        }}
      >
        Remove<span className="sr-only"> contact {contact.name}</span>
      </button>
      {error ? (
        <p role="alert" className="w-full text-caption text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function LocationStatusButton({
  organizationId,
  location,
}: {
  organizationId: string;
  location: ServiceLocation;
}) {
  const { busy, error, run } = useAction();
  const next = location.status === 'active' ? 'inactive' : 'active';
  return (
    <div className="mt-2">
      <button
        type="button"
        disabled={busy}
        className={secondary}
        onClick={() =>
          run(
            `/api/v1/locations/${location.id}`,
            { version: location.version, status: next },
            { method: 'PATCH', organizationId },
          )
        }
      >
        {next === 'inactive' ? 'Deactivate' : 'Reactivate'}
        <span className="sr-only"> location {location.name ?? location.line1}</span>
      </button>
      {error ? (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function useForm() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<string | null>(null);
  async function submit(
    event: FormEvent<HTMLFormElement>,
    path: string,
    body: unknown,
    organizationId: string,
  ) {
    event.preventDefault();
    const form = event.currentTarget;
    setPending(true);
    setErrors({});
    setAlert(null);
    const result = await sendJson(path, body, { organizationId });
    setPending(false);
    if (result.ok) {
      form.reset();
      setOpen(false);
      router.refresh();
    } else if (result.status === 422) {
      setErrors(fieldErrors(result.problem));
    } else {
      setAlert(result.problem.detail ?? 'That was not saved. Try again.');
    }
    return result.ok;
  }
  return { open, setOpen, pending, errors, alert, submit };
}

const value = (form: HTMLFormElement, name: string) =>
  String(new FormData(form).get(name) ?? '').trim();

/** A blank box means "not recorded"; anything else goes to the API to be checked. */
function coordinate(form: HTMLFormElement, name: string): number | string | null {
  const raw = value(form, name);
  if (raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : raw;
}

export function AddContactForm({
  organizationId,
  customerId,
}: {
  organizationId: string;
  customerId: string;
}) {
  const { open, setOpen, pending, errors, alert, submit } = useForm();
  if (!open) {
    return (
      <button type="button" className={secondary} onClick={() => setOpen(true)}>
        Add contact
      </button>
    );
  }
  return (
    <form
      className="grid gap-3 rounded-md border border-border p-3"
      aria-label="Add contact"
      onSubmit={(ev) =>
        submit(
          ev,
          `/api/v1/customers/${customerId}/contacts`,
          {
            name: value(ev.currentTarget, 'contactName'),
            jobTitle: value(ev.currentTarget, 'jobTitle'),
            email: value(ev.currentTarget, 'contactEmail'),
            phone: value(ev.currentTarget, 'contactPhone'),
            isPrimary: new FormData(ev.currentTarget).get('isPrimary') === 'on',
          },
          organizationId,
        )
      }
    >
      {alert ? <FormAlert>{alert}</FormAlert> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="contactName" label="Name" error={errors.name}>
          <TextInput id="contactName" required error={errors.name} />
        </Field>
        <Field id="jobTitle" label="Role or title (optional)">
          <TextInput id="jobTitle" />
        </Field>
        <Field id="contactEmail" label="Email (optional)" error={errors.email}>
          <TextInput id="contactEmail" type="email" error={errors.email} />
        </Field>
        <Field id="contactPhone" label="Phone (optional)" error={errors.phone}>
          <TextInput id="contactPhone" type="tel" error={errors.phone} />
        </Field>
      </div>
      <label className="inline-flex items-center gap-2 text-label">
        <input type="checkbox" name="isPrimary" className="size-4" /> Primary contact
      </label>
      <div className="flex gap-2">
        <PrimaryButton pending={pending}>Save contact</PrimaryButton>
        <button type="button" className={secondary} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function AddLocationForm({
  organizationId,
  customerId,
  defaultCountry,
}: {
  organizationId: string;
  customerId: string;
  defaultCountry: string;
}) {
  const { open, setOpen, pending, errors, alert, submit } = useForm();
  if (!open) {
    return (
      <button type="button" className={secondary} onClick={() => setOpen(true)}>
        Add service location
      </button>
    );
  }
  return (
    <form
      className="grid gap-3 rounded-md border border-border p-3"
      aria-label="Add service location"
      onSubmit={(ev) => {
        const f = ev.currentTarget;
        return submit(
          ev,
          `/api/v1/customers/${customerId}/locations`,
          {
            name: value(f, 'locName'),
            line1: value(f, 'locLine1'),
            line2: value(f, 'locLine2'),
            city: value(f, 'locCity'),
            region: value(f, 'locRegion'),
            postalCode: value(f, 'locPostal'),
            countryCode: value(f, 'locCountry').toUpperCase(),
            accessInstructions: value(f, 'locAccess'),
            latitude: coordinate(f, 'locLat'),
            longitude: coordinate(f, 'locLng'),
          },
          organizationId,
        );
      }}
    >
      {alert ? <FormAlert>{alert}</FormAlert> : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field id="locName" label="Location name (optional)">
          <TextInput id="locName" />
        </Field>
        <Field id="locLine1" label="Street address" error={errors.line1}>
          <TextInput id="locLine1" required error={errors.line1} />
        </Field>
        <Field id="locLine2" label="Address line 2 (optional)">
          <TextInput id="locLine2" />
        </Field>
        <Field id="locCity" label="City" error={errors.city}>
          <TextInput id="locCity" required error={errors.city} />
        </Field>
        <Field id="locRegion" label="State or region (optional)">
          <TextInput id="locRegion" />
        </Field>
        <Field id="locPostal" label="Postal code (optional)">
          <TextInput id="locPostal" />
        </Field>
        <Field id="locCountry" label="Country code" error={errors.countryCode}>
          <TextInput
            id="locCountry"
            maxLength={2}
            defaultValue={defaultCountry}
            error={errors.countryCode}
          />
        </Field>
        <div className="sm:col-span-2">
          <Field id="locAccess" label="Access instructions (optional)">
            <TextInput id="locAccess" />
          </Field>
        </div>
        <Field
          id="locLat"
          label="Latitude (optional)"
          hint="Decimal degrees, for the map"
          error={errors.latitude}
        >
          <TextInput
            id="locLat"
            inputMode="decimal"
            hint="Decimal degrees, for the map"
            error={errors.latitude}
          />
        </Field>
        <Field
          id="locLng"
          label="Longitude (optional)"
          hint="Decimal degrees, for the map"
          error={errors.longitude}
        >
          <TextInput
            id="locLng"
            inputMode="decimal"
            hint="Decimal degrees, for the map"
            error={errors.longitude}
          />
        </Field>
      </div>
      <div className="flex gap-2">
        <PrimaryButton pending={pending}>Save location</PrimaryButton>
        <button type="button" className={secondary} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function NoteForm({
  organizationId,
  customerId,
}: {
  organizationId: string;
  customerId: string;
}) {
  const { pending, errors, alert, submit } = useForm();
  return (
    <form
      aria-label="Add note"
      className="grid gap-2 rounded-lg border border-border bg-surface p-4"
      onSubmit={(ev) =>
        submit(
          ev,
          `/api/v1/customers/${customerId}/notes`,
          { body: value(ev.currentTarget, 'note') },
          organizationId,
        )
      }
    >
      {alert ? <FormAlert>{alert}</FormAlert> : null}
      <Field id="note" label="Add an internal note" error={errors.body}>
        <textarea
          id="note"
          name="note"
          rows={3}
          required
          className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body"
        />
      </Field>
      <div>
        <PrimaryButton pending={pending}>Add note</PrimaryButton>
      </div>
    </form>
  );
}

/** SCH-006 / VIS-014: record or clear where an existing location sits on the map. */
export function LocationCoordinatesForm({
  organizationId,
  location,
}: {
  organizationId: string;
  location: ServiceLocation;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<string | null>(null);
  const label = location.name ?? location.line1;
  if (!open) {
    return (
      <button type="button" className={`${secondary} mt-2`} onClick={() => setOpen(true)}>
        {location.latitude === null ? 'Set map position' : 'Change map position'}
        <span className="sr-only"> for {label}</span>
      </button>
    );
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = event.currentTarget;
    setPending(true);
    setErrors({});
    setAlert(null);
    const result = await sendJson(
      `/api/v1/locations/${location.id}`,
      {
        version: location.version,
        latitude: coordinate(f, 'lat'),
        longitude: coordinate(f, 'lng'),
      },
      { method: 'PATCH', organizationId },
    );
    setPending(false);
    if (result.ok) {
      setOpen(false);
      router.refresh();
    } else if (result.status === 422) {
      setErrors(fieldErrors(result.problem));
    } else {
      setAlert(result.problem.detail ?? 'That was not saved. Try again.');
    }
  }
  const latId = `lat-${location.id}`;
  const lngId = `lng-${location.id}`;
  return (
    <form
      className="mt-2 grid gap-2 rounded-md border border-border p-2"
      aria-label={`Map position for ${label}`}
      onSubmit={save}
    >
      {alert ? <FormAlert>{alert}</FormAlert> : null}
      <p className="text-caption text-secondary">Leave both blank to remove it from the map.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field id={latId} label="Latitude" error={errors.latitude}>
          <TextInput
            id={latId}
            name="lat"
            inputMode="decimal"
            defaultValue={location.latitude ?? ''}
            error={errors.latitude}
          />
        </Field>
        <Field id={lngId} label="Longitude" error={errors.longitude}>
          <TextInput
            id={lngId}
            name="lng"
            inputMode="decimal"
            defaultValue={location.longitude ?? ''}
            error={errors.longitude}
          />
        </Field>
      </div>
      <div className="flex gap-2">
        <PrimaryButton pending={pending}>Save position</PrimaryButton>
        <button type="button" className={secondary} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
