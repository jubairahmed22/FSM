'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import type { CustomField } from '@fsm/contracts';
import { CUSTOM_FIELD_TYPE_LABELS, CUSTOM_FIELD_TYPES, type CustomFieldType } from '@fsm/domain';
import { Field, FormAlert, Select, TextInput } from '@/components/form';
import { useFeedback } from '@/components/feedback';
import { primaryButton, secondaryButton } from '@/components/ui';
import { fieldErrors, sendJson } from '@/lib/client-api';

const ENTITIES = [
  { key: 'customer', label: 'Customer fields' },
  { key: 'job', label: 'Job fields' },
] as const;
type Entity = (typeof ENTITIES)[number]['key'];

type DraftOption = { key?: string; label: string; archived: boolean };

/** CFG-002: add, change, archive and restore custom fields on customers and jobs. */
export function CustomFieldManager({
  organizationId,
  fields,
}: {
  organizationId: string;
  fields: CustomField[];
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [editing, setEditing] = useState<{ entity: Entity; field: CustomField | null } | null>(
    null,
  );

  async function setStatus(field: CustomField, status: 'active' | 'archived') {
    const r = await sendJson(
      `/api/v1/custom-fields/${field.id}`,
      { status, version: field.version },
      { method: 'PATCH', organizationId },
    );
    if (r.ok) {
      toast(status === 'archived' ? `${field.label} archived.` : `${field.label} restored.`);
      router.refresh();
    } else toast(r.problem.detail ?? 'Not saved.', 'error');
  }

  return (
    <div className="grid gap-8">
      {ENTITIES.map(({ key, label }) => {
        const list = fields.filter((f) => f.entity === key);
        return (
          <section key={key} aria-labelledby={`${key}-fields`} className="grid gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id={`${key}-fields`} className="text-title-sm font-semibold">
                {label}
              </h2>
              <button
                type="button"
                onClick={() => setEditing({ entity: key, field: null })}
                className={secondaryButton}
              >
                <Plus aria-hidden="true" className="size-4" />
                Add {key} field
              </button>
            </div>
            {list.length === 0 ? (
              <p className="text-body text-secondary">No {key} fields yet.</p>
            ) : (
              <ul className="grid gap-2">
                {list.map((f) => (
                  <li
                    key={f.id}
                    data-testid="custom-field"
                    aria-label={f.label}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface p-3"
                  >
                    <div className="grid gap-0.5">
                      <span className="inline-flex flex-wrap items-center gap-2 font-medium">
                        {f.label}
                        {f.status === 'archived' ? (
                          <span className="rounded-full bg-surface-muted px-2 text-caption">
                            Archived
                          </span>
                        ) : null}
                      </span>
                      <span className="text-label text-secondary">
                        {[
                          CUSTOM_FIELD_TYPE_LABELS[f.type],
                          f.required ? 'Required' : 'Optional',
                          f.visibility === 'field' ? 'Shown to technicians' : 'Office only',
                          f.type === 'select'
                            ? f.options
                                .filter((o) => !o.archived)
                                .map((o) => o.label)
                                .join(', ')
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setEditing({ entity: key, field: f })}
                        className={secondaryButton}
                      >
                        Edit<span className="sr-only"> {f.label}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void setStatus(f, f.status === 'active' ? 'archived' : 'active')
                        }
                        className={secondaryButton}
                      >
                        {f.status === 'active' ? 'Archive' : 'Restore'}
                        <span className="sr-only"> {f.label}</span>
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
      {editing ? (
        <FieldDialog
          organizationId={organizationId}
          entity={editing.entity}
          field={editing.field}
          onClose={() => setEditing(null)}
          onSaved={(label) => {
            setEditing(null);
            toast(`${label} saved.`);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}

function FieldDialog({
  organizationId,
  entity,
  field,
  onClose,
  onSaved,
}: {
  organizationId: string;
  entity: Entity;
  field: CustomField | null;
  onClose: () => void;
  onSaved: (label: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const [type, setType] = useState<CustomFieldType>(field?.type ?? 'text');
  const [options, setOptions] = useState<DraftOption[]>(
    field?.options.length ? field.options : [{ label: '', archived: false }],
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const body: Record<string, unknown> = {
      label: String(data.get('cf-label') ?? '').trim(),
      helpText: String(data.get('cf-help') ?? '').trim(),
      required: data.get('cf-required') !== null,
      visibility: data.get('cf-visibility') !== null ? 'field' : 'office',
    };
    if (type === 'select') {
      // New options left blank are dropped; existing ones keep their key.
      body.options = options
        .filter((o) => o.key || o.label.trim())
        .map((o) => ({ ...o, label: o.label.trim() }));
    }
    setPending(true);
    const r = await sendJson<CustomField>(
      field ? `/api/v1/custom-fields/${field.id}` : '/api/v1/custom-fields',
      field ? { ...body, version: field.version } : { ...body, entity, type },
      { method: field ? 'PATCH' : 'POST', organizationId },
    );
    setPending(false);
    if (r.ok) return onSaved(r.data.label);
    const fields = fieldErrors(r.problem);
    setErrors({
      label: fields.label ?? '',
      options:
        Object.entries(fields).find(([k]) => k.startsWith('options'))?.[1] ?? fields.options ?? '',
    });
    setProblem(r.problem.detail ?? 'Not saved.');
  }

  const updateOption = (i: number, patch: Partial<DraftOption>) =>
    setOptions((os) => os.map((o, j) => (j === i ? { ...o, ...patch } : o)));

  return (
    <dialog
      ref={ref}
      aria-labelledby="cf-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="m-auto w-full max-w-lg rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40"
    >
      <form onSubmit={submit} className="grid gap-4">
        <h2 id="cf-title" className="text-title-sm font-semibold">
          {field ? `Edit ${field.label}` : `New ${entity} field`}
        </h2>
        {problem ? <FormAlert>{problem}</FormAlert> : null}
        <Field id="cf-label" label="Label" error={errors.label || undefined}>
          <TextInput
            id="cf-label"
            required
            maxLength={80}
            defaultValue={field?.label}
            error={errors.label || undefined}
          />
        </Field>
        <Field
          id="cf-type"
          label="Type"
          hint={field ? 'The type cannot change once a field exists.' : undefined}
        >
          <Select
            id="cf-type"
            value={type}
            disabled={Boolean(field)}
            onChange={(e) => setType(e.target.value as CustomFieldType)}
          >
            {CUSTOM_FIELD_TYPES.map((t) => (
              <option key={t} value={t}>
                {CUSTOM_FIELD_TYPE_LABELS[t]}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="cf-help" label="Help text (optional)">
          <TextInput id="cf-help" maxLength={200} defaultValue={field?.helpText} />
        </Field>
        {type === 'select' ? (
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-label font-medium">Options</legend>
            {errors.options ? (
              <p className="text-caption font-medium text-danger">{errors.options}</p>
            ) : null}
            {options.map((o, i) => (
              <div key={o.key ?? `new-${i}`} className="flex flex-wrap items-center gap-2">
                <input
                  aria-label={`Option ${i + 1}`}
                  value={o.label}
                  maxLength={80}
                  onChange={(e) => updateOption(i, { label: e.target.value })}
                  className="h-9 flex-1 rounded-md border border-border-strong bg-surface px-2 text-body"
                />
                {o.key ? (
                  <label className="flex items-center gap-1 text-label">
                    <input
                      type="checkbox"
                      checked={o.archived}
                      onChange={(e) => updateOption(i, { archived: e.target.checked })}
                      className="size-4"
                    />
                    Archived
                  </label>
                ) : (
                  <button
                    type="button"
                    onClick={() => setOptions((os) => os.filter((_, j) => j !== i))}
                    className={secondaryButton}
                  >
                    Remove<span className="sr-only"> option {i + 1}</span>
                  </button>
                )}
              </div>
            ))}
            <div>
              <button
                type="button"
                onClick={() => setOptions((os) => [...os, { label: '', archived: false }])}
                className={secondaryButton}
              >
                Add option
              </button>
            </div>
            <p className="text-caption text-secondary">
              Saved options are archived rather than removed, so records that use them keep their
              meaning.
            </p>
          </fieldset>
        ) : null}
        <label className="flex items-center gap-2 text-body">
          <input
            type="checkbox"
            name="cf-required"
            defaultChecked={field?.required}
            className="size-4"
          />
          Required on new {entity === 'customer' ? 'customers' : 'jobs'}
        </label>
        {entity === 'job' ? (
          <label className="flex items-center gap-2 text-body">
            <input
              type="checkbox"
              name="cf-visibility"
              defaultChecked={field?.visibility === 'field'}
              className="size-4"
            />
            Show to the technician on the visit
          </label>
        ) : null}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={secondaryButton}>
            Cancel
          </button>
          <button type="submit" disabled={pending} className={primaryButton}>
            Save field
          </button>
        </div>
      </form>
    </dialog>
  );
}
