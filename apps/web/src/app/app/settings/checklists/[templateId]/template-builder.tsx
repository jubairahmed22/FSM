'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import type { ChecklistFieldInput, ChecklistTemplate } from '@fsm/contracts';
import { Field, FormAlert, Select, TextInput } from '@/components/form';
import { useFeedback } from '@/components/feedback';
import { useDisplayFormat } from '@/components/display-format';
import { primaryButton, secondaryButton } from '@/components/ui';
import { fieldErrors, sendJson } from '@/lib/client-api';

type FieldType = ChecklistFieldInput['type'];

const TYPE_LABELS: Record<FieldType, string> = {
  instruction: 'Instruction (no answer)',
  yes_no: 'Yes / no',
  text: 'Short text',
  long_text: 'Long text',
  number: 'Number',
  single_select: 'Choose one',
  multi_select: 'Choose any',
  date: 'Date',
  photo: 'Photo evidence',
};

type Draft = ChecklistFieldInput & { uid: string };

let uidCounter = 0;
const nextUid = () => `f${++uidCounter}`;

function keyFor(label: string, taken: Set<string>): string {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^[^a-z]+/, '')
      .replace(/_+$/, '')
      .slice(0, 32) || 'field';
  let key = base;
  for (let n = 2; taken.has(key); n++) key = `${base}_${n}`;
  return key;
}

export function TemplateBuilder({
  organizationId,
  initial,
}: {
  organizationId: string;
  initial: ChecklistTemplate;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const dates = useDisplayFormat();
  const [template, setTemplate] = useState(initial);
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [fields, setFields] = useState<Draft[]>(() =>
    initial.fields.map((f) => ({ ...f, uid: nextUid() })),
  );
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const archived = template.archivedAt !== null;

  function change(next: Draft[]) {
    setFields(next);
    setDirty(true);
  }
  function update(uid: string, patch: Partial<Draft>) {
    change(fields.map((f) => (f.uid === uid ? { ...f, ...patch } : f)));
  }
  function move(index: number, by: number) {
    const next = [...fields];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item!);
    change(next);
  }
  function add() {
    change([
      ...fields,
      {
        uid: nextUid(),
        key: '',
        type: 'yes_no',
        label: '',
        help: '',
        required: true,
        options: [],
        minPhotos: 1,
      },
    ]);
  }

  async function call(
    path: string,
    body: unknown,
    method = 'POST',
  ): Promise<ChecklistTemplate | null> {
    setPending(true);
    setError(null);
    const result = await sendJson<ChecklistTemplate>(path, body, { method, organizationId });
    setPending(false);
    if (result.ok) {
      setErrors({});
      setTemplate(result.data);
      return result.data;
    }
    const found = fieldErrors(result.problem);
    setErrors(found);
    setError(
      result.status === 409 && result.problem.code === 'version_conflict'
        ? 'Someone else changed this checklist. Reload to see their changes.'
        : (result.problem.detail ?? 'The change could not be saved.'),
    );
    return null;
  }

  async function save(): Promise<ChecklistTemplate | null> {
    const taken = new Set(fields.map((f) => f.key).filter(Boolean));
    const keyed = fields.map((f) => {
      if (f.key) return f;
      const key = keyFor(f.label, taken);
      taken.add(key);
      return { ...f, key };
    });
    setFields(keyed);
    const saved = await call(
      `/api/v1/checklist-templates/${template.id}`,
      {
        name,
        description,
        fields: keyed.map(({ uid: _uid, ...f }) => ({
          ...f,
          options: f.type === 'single_select' || f.type === 'multi_select' ? f.options : [],
        })),
        version: template.version,
      },
      'PATCH',
    );
    if (saved) {
      setDirty(false);
      router.refresh();
    }
    return saved;
  }

  async function publish() {
    let current: ChecklistTemplate | null = template;
    if (dirty) current = await save();
    if (!current) return;
    const done = await call(`/api/v1/checklist-templates/${current.id}/publish`, {
      version: current.version,
    });
    if (done) {
      toast(`Version ${done.publishedVersion} published`);
      router.refresh();
    }
  }

  async function archiveOrRestore() {
    const done = await call(
      `/api/v1/checklist-templates/${template.id}/${archived ? 'restore' : 'archive'}`,
      { version: template.version },
    );
    if (done) {
      toast(archived ? 'Checklist restored' : 'Checklist archived');
      router.refresh();
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {error ? <FormAlert>{error}</FormAlert> : null}
      {errors.fields ? <FormAlert>{errors.fields}</FormAlert> : null}
      <section className="grid gap-4 rounded-lg border border-border bg-surface p-4 sm:grid-cols-2">
        <Field id="checklist-name" label="Name" error={errors.name}>
          <TextInput
            id="checklist-name"
            value={name}
            maxLength={120}
            disabled={archived}
            error={errors.name}
            onChange={(e) => {
              setName(e.target.value);
              setDirty(true);
            }}
          />
        </Field>
        <Field id="checklist-description" label="Description">
          <TextInput
            id="checklist-description"
            value={description}
            maxLength={1000}
            disabled={archived}
            onChange={(e) => {
              setDescription(e.target.value);
              setDirty(true);
            }}
          />
        </Field>
      </section>

      <section aria-labelledby="fields-heading" className="flex flex-col gap-3">
        <h2 id="fields-heading" className="text-heading-sm font-semibold">
          Fields
        </h2>
        {fields.length === 0 ? (
          <p className="text-secondary">No fields yet. Add the first step below.</p>
        ) : null}
        <ol className="flex flex-col gap-3">
          {fields.map((f, i) => {
            const n = i + 1;
            const err = errors[`fields.${i}`] ?? errors[`fields.${i}.label`];
            const id = `field-${f.uid}`;
            return (
              <li
                key={f.uid}
                aria-label={`Field ${n}`}
                className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
              >
                <div className="grid gap-3 sm:grid-cols-[1fr_14rem]">
                  <Field id={`${id}-label`} label={`Field ${n} label`} error={err}>
                    <TextInput
                      id={`${id}-label`}
                      value={f.label}
                      maxLength={200}
                      disabled={archived}
                      error={err}
                      onChange={(e) => update(f.uid, { label: e.target.value })}
                    />
                  </Field>
                  <Field id={`${id}-type`} label={`Field ${n} type`}>
                    <Select
                      id={`${id}-type`}
                      value={f.type}
                      disabled={archived}
                      onChange={(e) => update(f.uid, { type: e.target.value as FieldType })}
                    >
                      {Object.entries(TYPE_LABELS).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
                <Field id={`${id}-help`} label="Help text (optional)">
                  <TextInput
                    id={`${id}-help`}
                    value={f.help}
                    maxLength={500}
                    disabled={archived}
                    onChange={(e) => update(f.uid, { help: e.target.value })}
                  />
                </Field>
                {f.type === 'single_select' || f.type === 'multi_select' ? (
                  <Field
                    id={`${id}-options`}
                    label="Choices, one per line"
                    hint="Up to 30 choices."
                  >
                    <textarea
                      id={`${id}-options`}
                      rows={3}
                      disabled={archived}
                      className="rounded-md border border-border-strong bg-surface px-3 py-2"
                      value={f.options.join('\n')}
                      onChange={(e) =>
                        update(f.uid, {
                          options: e.target.value.split('\n').map((o) => o.trimStart()),
                        })
                      }
                      onBlur={() =>
                        update(f.uid, { options: f.options.map((o) => o.trim()).filter(Boolean) })
                      }
                    />
                  </Field>
                ) : null}
                {f.type === 'photo' ? (
                  <Field id={`${id}-min`} label="Photos needed">
                    <TextInput
                      id={`${id}-min`}
                      type="number"
                      min={1}
                      max={20}
                      value={f.minPhotos}
                      disabled={archived}
                      onChange={(e) =>
                        update(f.uid, { minPhotos: Math.max(1, Number(e.target.value) || 1) })
                      }
                    />
                  </Field>
                ) : null}
                <div className="flex flex-wrap items-center gap-3">
                  {f.type !== 'instruction' ? (
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={f.required}
                        disabled={archived}
                        onChange={(e) => update(f.uid, { required: e.target.checked })}
                      />
                      Required
                    </label>
                  ) : null}
                  <span className="flex-1" />
                  <button
                    type="button"
                    className={secondaryButton}
                    disabled={archived || i === 0}
                    aria-label={`Move field ${n} up`}
                    onClick={() => move(i, -1)}
                  >
                    <ArrowUp className="size-4" />
                  </button>
                  <button
                    type="button"
                    className={secondaryButton}
                    disabled={archived || i === fields.length - 1}
                    aria-label={`Move field ${n} down`}
                    onClick={() => move(i, 1)}
                  >
                    <ArrowDown className="size-4" />
                  </button>
                  <button
                    type="button"
                    className={secondaryButton}
                    disabled={archived}
                    aria-label={`Remove field ${n}`}
                    onClick={() => change(fields.filter((x) => x.uid !== f.uid))}
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
        {!archived ? (
          <button type="button" className={`${secondaryButton} self-start`} onClick={add}>
            <Plus className="size-4" /> Add field
          </button>
        ) : null}
      </section>

      <div className="flex flex-wrap gap-3">
        {!archived ? (
          <>
            <button
              type="button"
              className={secondaryButton}
              disabled={pending || !dirty}
              onClick={() => void save().then((t) => t && toast('Draft saved'))}
            >
              Save draft
            </button>
            <button
              type="button"
              className={primaryButton}
              disabled={
                pending ||
                (!dirty && !template.hasUnpublishedChanges && template.publishedVersion !== null)
              }
              onClick={() => void publish()}
            >
              Publish
            </button>
          </>
        ) : null}
        <button
          type="button"
          className={secondaryButton}
          disabled={pending}
          onClick={() => void archiveOrRestore()}
        >
          {archived ? 'Restore' : 'Archive'}
        </button>
      </div>

      {template.versions.length > 0 ? (
        <section aria-labelledby="versions-heading">
          <h2 id="versions-heading" className="mb-2 text-heading-sm font-semibold">
            Published versions
          </h2>
          <ul className="text-label text-secondary">
            {template.versions.map((v) => (
              <li key={v.id}>
                Version {v.number} · {dates.dateTime(v.publishedAt)}
                {v.publishedBy ? ` · ${v.publishedBy.name}` : ''}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
