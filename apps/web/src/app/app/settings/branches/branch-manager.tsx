'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Building2, Plus } from 'lucide-react';
import type { Branch } from '@fsm/contracts';
import type { BusinessDay } from '@fsm/domain';
import { Field, FormAlert, Select, TextInput } from '@/components/form';
import { useFeedback } from '@/components/feedback';
import { primaryButton, secondaryButton } from '@/components/ui';
import { fieldErrors, sendJson } from '@/lib/client-api';

const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const timeZones = Intl.supportedValuesOf('timeZone');
const hoursInput = 'h-9 rounded-md border border-border-strong bg-surface px-2 text-body';

/** ORG-005: add, edit, archive and restore branches. */
export function BranchManager({
  organizationId,
  branches,
  defaultTimezone,
  businessHours,
}: {
  organizationId: string;
  branches: Branch[];
  defaultTimezone: string;
  businessHours: BusinessDay[];
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [editing, setEditing] = useState<Branch | 'new' | null>(null);

  async function setStatus(branch: Branch, status: 'active' | 'archived') {
    const r = await sendJson(
      `/api/v1/branches/${branch.id}`,
      { status, version: branch.version },
      { method: 'PATCH', organizationId },
    );
    if (r.ok) {
      toast(status === 'archived' ? `${branch.name} archived.` : `${branch.name} restored.`);
      router.refresh();
    } else toast(r.problem.detail ?? 'Not saved.', 'error');
  }

  return (
    <section className="grid gap-4">
      <div>
        <button type="button" onClick={() => setEditing('new')} className={primaryButton}>
          <Plus aria-hidden="true" className="size-4" />
          New branch
        </button>
      </div>
      <ul className="grid gap-3">
        {branches.map((b) => (
          <li
            key={b.id}
            data-testid="branch"
            aria-label={b.name}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface p-4"
          >
            <div className="grid gap-0.5">
              <span className="inline-flex items-center gap-2 font-medium">
                <Building2 aria-hidden="true" className="size-4" />
                {b.name}
                {b.isDefault ? (
                  <span className="rounded-full bg-brand-subtle px-2 text-caption text-brand">
                    Default
                  </span>
                ) : null}
                {b.status === 'archived' ? (
                  <span className="rounded-full bg-surface-muted px-2 text-caption">Archived</span>
                ) : null}
              </span>
              <span className="text-label text-secondary">
                {[addressOf(b), b.timezone].filter(Boolean).join(' · ')}
              </span>
              <span className="text-caption text-secondary">
                {b.workingHours ? 'Own working hours' : 'Business hours'}
                {b.scopedMembers > 0
                  ? ` · ${b.scopedMembers} team member${b.scopedMembers === 1 ? '' : 's'} limited to it`
                  : ''}
              </span>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => setEditing(b)} className={secondaryButton}>
                Edit<span className="sr-only"> {b.name}</span>
              </button>
              {b.isDefault ? null : (
                <button
                  type="button"
                  onClick={() => void setStatus(b, b.status === 'active' ? 'archived' : 'active')}
                  className={secondaryButton}
                >
                  {b.status === 'active' ? 'Archive' : 'Restore'}
                  <span className="sr-only"> {b.name}</span>
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {editing ? (
        <BranchDialog
          organizationId={organizationId}
          branch={editing === 'new' ? null : editing}
          defaultTimezone={defaultTimezone}
          businessHours={businessHours}
          onClose={() => setEditing(null)}
          onSaved={(name) => {
            setEditing(null);
            toast(`${name} saved.`);
            router.refresh();
          }}
        />
      ) : null}
    </section>
  );
}

function addressOf(b: Branch) {
  return [b.line1, b.city, b.postalCode].filter(Boolean).join(', ');
}

function BranchDialog({
  organizationId,
  branch,
  defaultTimezone,
  businessHours,
  onClose,
  onSaved,
}: {
  organizationId: string;
  branch: Branch | null;
  defaultTimezone: string;
  businessHours: BusinessDay[];
  onClose: () => void;
  onSaved: (name: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const [ownHours, setOwnHours] = useState(branch?.workingHours != null);
  const [week, setWeek] = useState<BusinessDay[]>(
    (branch?.workingHours as BusinessDay[] | null) ?? businessHours,
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const text = (k: string) => String(data.get(k) ?? '').trim() || null;
    const body = {
      name: String(data.get('branch-name') ?? '').trim(),
      timezone: String(data.get('branch-timezone')),
      line1: text('branch-line1'),
      line2: text('branch-line2'),
      city: text('branch-city'),
      region: text('branch-region'),
      postalCode: text('branch-postal'),
      countryCode: text('branch-country'),
      workingHours: ownHours ? week : null,
    };
    setPending(true);
    const r = await sendJson<Branch>(
      branch ? `/api/v1/branches/${branch.id}` : '/api/v1/branches',
      branch ? { ...body, version: branch.version } : body,
      { method: branch ? 'PATCH' : 'POST', organizationId },
    );
    setPending(false);
    if (r.ok) return onSaved(r.data.name);
    const fields = fieldErrors(r.problem);
    setErrors({
      'branch-name': fields.name ?? '',
      'branch-country': fields.countryCode ?? '',
    });
    setProblem(r.problem.detail ?? 'Not saved.');
  }

  const update = (i: number, patch: Partial<BusinessDay>) =>
    setWeek((w) => w.map((d, j) => (j === i ? { ...d, ...patch } : d)));

  return (
    <dialog
      ref={ref}
      aria-labelledby="branch-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="m-auto w-full max-w-xl rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40"
    >
      <form onSubmit={submit} className="grid gap-4">
        <h2 id="branch-title" className="text-title-sm font-semibold">
          {branch ? `Edit ${branch.name}` : 'New branch'}
        </h2>
        {problem ? <FormAlert>{problem}</FormAlert> : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="branch-name" label="Name" error={errors['branch-name'] || undefined}>
            <TextInput
              id="branch-name"
              required
              maxLength={120}
              defaultValue={branch?.name}
              error={errors['branch-name'] || undefined}
            />
          </Field>
          <Field id="branch-timezone" label="Time zone">
            <Select id="branch-timezone" defaultValue={branch?.timezone ?? defaultTimezone}>
              {timeZones.map((tz) => (
                <option key={tz}>{tz}</option>
              ))}
            </Select>
          </Field>
          <Field id="branch-line1" label="Address line 1">
            <TextInput id="branch-line1" maxLength={200} defaultValue={branch?.line1 ?? ''} />
          </Field>
          <Field id="branch-line2" label="Address line 2">
            <TextInput id="branch-line2" maxLength={200} defaultValue={branch?.line2 ?? ''} />
          </Field>
          <Field id="branch-city" label="Town or city">
            <TextInput id="branch-city" maxLength={100} defaultValue={branch?.city ?? ''} />
          </Field>
          <Field id="branch-region" label="County, state or region">
            <TextInput id="branch-region" maxLength={100} defaultValue={branch?.region ?? ''} />
          </Field>
          <Field id="branch-postal" label="Postcode">
            <TextInput id="branch-postal" maxLength={20} defaultValue={branch?.postalCode ?? ''} />
          </Field>
          <Field
            id="branch-country"
            label="Country code"
            hint="Two letters, e.g. GB"
            error={errors['branch-country'] || undefined}
          >
            <TextInput
              id="branch-country"
              maxLength={2}
              defaultValue={branch?.countryCode ?? ''}
              hint="Two letters, e.g. GB"
              error={errors['branch-country'] || undefined}
            />
          </Field>
        </div>
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-label font-medium">Working hours</legend>
          <label className="flex items-center gap-2 text-body">
            <input
              type="radio"
              name="branchHours"
              checked={!ownHours}
              onChange={() => setOwnHours(false)}
              className="size-4"
            />
            Same as business hours
          </label>
          <label className="flex items-center gap-2 text-body">
            <input
              type="radio"
              name="branchHours"
              checked={ownHours}
              onChange={() => setOwnHours(true)}
              className="size-4"
            />
            This branch keeps its own hours
          </label>
          {ownHours ? (
            <div className="grid gap-1">
              {week.map((d, i) => (
                <div key={d.day} className="flex flex-wrap items-center gap-2 text-body">
                  <label className="flex w-32 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={d.open}
                      onChange={(e) => update(i, { open: e.target.checked })}
                      className="size-4"
                    />
                    {DAY_NAMES[i]}
                  </label>
                  <input
                    type="time"
                    aria-label={`${DAY_NAMES[i]} opens`}
                    value={d.start}
                    disabled={!d.open}
                    onChange={(e) => update(i, { start: e.target.value })}
                    className={hoursInput}
                  />
                  <span aria-hidden="true">–</span>
                  <input
                    type="time"
                    aria-label={`${DAY_NAMES[i]} closes`}
                    value={d.end}
                    disabled={!d.open}
                    onChange={(e) => update(i, { end: e.target.value })}
                    className={hoursInput}
                  />
                </div>
              ))}
            </div>
          ) : null}
        </fieldset>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={secondaryButton}>
            Cancel
          </button>
          <button type="submit" disabled={pending} className={primaryButton}>
            Save branch
          </button>
        </div>
      </form>
    </dialog>
  );
}
