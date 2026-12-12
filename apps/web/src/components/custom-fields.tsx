import type { CustomField, CustomFieldValues } from '@fsm/contracts';
import { displayCustomValue } from '@fsm/domain';
import { Field, Select, TextInput } from '@/components/form';

/** CRM-006: the input name for a custom field in a form. */
const nameOf = (id: string) => `cf-${id}`;

const textArea =
  'min-h-20 rounded-md border border-border-strong bg-surface px-3 py-2 text-body text-primary aria-[invalid=true]:border-danger';

/**
 * CRM-006: inputs for an entity's active custom fields, uncontrolled so they sit inside the
 * existing forms. `errors` is keyed like `fieldErrors` output (`customFields.<id>`).
 */
export function CustomFieldInputs({
  fields,
  values = {},
  errors = {},
}: {
  fields: CustomField[];
  values?: CustomFieldValues;
  errors?: Record<string, string>;
}) {
  if (fields.length === 0) return null;
  return (
    <fieldset className="grid gap-4 sm:grid-cols-2" data-testid="custom-field-inputs">
      <legend className="mb-2 text-label font-semibold">More details</legend>
      {fields.map((f) => {
        const id = nameOf(f.id);
        const error = errors[`customFields.${f.id}`];
        const label = f.required && f.type !== 'checkbox' ? `${f.label} (required)` : f.label;
        const hint = f.helpText || undefined;
        const value = values[f.id];
        if (f.type === 'checkbox') {
          return (
            <div key={f.id} className="flex flex-col gap-1 sm:col-span-2">
              <label className="flex items-center gap-2 text-body">
                <input
                  type="checkbox"
                  id={id}
                  name={id}
                  defaultChecked={value === true}
                  className="size-4"
                />
                {f.label}
              </label>
              {hint ? <p className="text-caption text-secondary">{hint}</p> : null}
              {error ? <p className="text-caption font-medium text-danger">{error}</p> : null}
            </div>
          );
        }
        if (f.type === 'long_text') {
          return (
            <div key={f.id} className="sm:col-span-2">
              <Field id={id} label={label} error={error} hint={hint}>
                <textarea
                  id={id}
                  name={id}
                  maxLength={5000}
                  required={f.required}
                  defaultValue={typeof value === 'string' ? value : ''}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
                  className={textArea}
                />
              </Field>
            </div>
          );
        }
        if (f.type === 'select') {
          const current = typeof value === 'string' ? value : '';
          return (
            <Field key={f.id} id={id} label={label} error={error} hint={hint}>
              <Select id={id} defaultValue={current} required={f.required} error={error}>
                <option value="">Not set</option>
                {f.options
                  .filter((o) => !o.archived || o.key === current)
                  .map((o) => (
                    <option key={o.key} value={o.key}>
                      {o.label}
                    </option>
                  ))}
              </Select>
            </Field>
          );
        }
        return (
          <Field key={f.id} id={id} label={label} error={error} hint={hint}>
            <TextInput
              id={id}
              type={f.type === 'date' ? 'date' : 'text'}
              inputMode={f.type === 'number' ? 'decimal' : undefined}
              maxLength={f.type === 'text' ? 200 : undefined}
              required={f.required}
              defaultValue={typeof value === 'string' ? value : ''}
              error={error}
              hint={hint}
            />
          </Field>
        );
      })}
    </fieldset>
  );
}

/**
 * Reads the custom field inputs from a submitted form. With `original`, only changed fields are
 * returned (an emptied field becomes `null`, which clears it); without, every filled-in field.
 */
export function readCustomFields(
  data: FormData,
  fields: CustomField[],
  original?: CustomFieldValues,
): Record<string, string | boolean | null> {
  const out: Record<string, string | boolean | null> = {};
  for (const f of fields) {
    const name = nameOf(f.id);
    const before = original?.[f.id];
    if (f.type === 'checkbox') {
      const checked = data.get(name) !== null;
      if (original ? checked !== (before ?? false) : checked) out[f.id] = checked;
      continue;
    }
    const raw = String(data.get(name) ?? '').trim();
    if (original) {
      if (raw === '' && before !== undefined) out[f.id] = null;
      else if (raw !== '' && raw !== before) out[f.id] = raw;
    } else if (raw !== '') out[f.id] = raw;
  }
  return out;
}

/** CRM-006: filled-in custom fields as a read-only list, in the settings order. */
export function CustomFieldList({
  fields,
  values,
  formatDate,
}: {
  fields: CustomField[];
  values: CustomFieldValues;
  formatDate?: (isoDate: string) => string;
}) {
  const shown = fields.filter((f) => values[f.id] !== undefined);
  if (shown.length === 0) return null;
  return (
    <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2" data-testid="custom-field-values">
      {shown.map((f) => {
        const v = values[f.id]!;
        const text =
          f.type === 'date' && formatDate && typeof v === 'string'
            ? formatDate(v)
            : displayCustomValue({ type: f.type, options: f.options }, v);
        return (
          <div key={f.id} className="grid gap-0.5">
            <dt className="text-caption text-secondary">
              {f.label}
              {f.status === 'archived' ? ' (archived field)' : ''}
            </dt>
            <dd className="text-body whitespace-pre-wrap">{text}</dd>
          </div>
        );
      })}
    </dl>
  );
}
