/**
 * CRM-006 / CFG-002 (ADR-0004): custom field types and the one validation every write uses.
 * Values are stored on the record keyed by the definition id.
 */
export const CUSTOM_FIELD_ENTITIES = ['customer', 'job'] as const;
export type CustomFieldEntity = (typeof CUSTOM_FIELD_ENTITIES)[number];

export const CUSTOM_FIELD_TYPES = [
  'text',
  'long_text',
  'number',
  'date',
  'checkbox',
  'select',
] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

export const CUSTOM_FIELD_VISIBILITY = ['office', 'field'] as const;
export type CustomFieldVisibility = (typeof CUSTOM_FIELD_VISIBILITY)[number];

export const CUSTOM_FIELD_TYPE_LABELS: Record<CustomFieldType, string> = {
  text: 'Short text',
  long_text: 'Long text',
  number: 'Number',
  date: 'Date',
  checkbox: 'Yes / no',
  select: 'Choice from a list',
};

export const MAX_CUSTOM_FIELDS_PER_ENTITY = 50;
export const MAX_SELECT_OPTIONS = 50;
const MAX_TEXT = 200;
const MAX_LONG_TEXT = 5000;

export type CustomFieldValue = string | boolean;
export type CustomFieldValues = Record<string, CustomFieldValue>;

export interface SelectOption {
  key: string;
  label: string;
  archived: boolean;
}

export interface CustomFieldRule {
  id: string;
  label: string;
  type: CustomFieldType;
  required: boolean;
  status: 'active' | 'archived';
  options: SelectOption[];
}

export type CustomFieldProblem = { fieldId: string; code: string; message: string };

const DECIMAL = /^-?\d{1,15}(\.\d{1,6})?$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function validDate(value: string) {
  if (!ISO_DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Normalises one value or explains why it is not acceptable. `null` clears the field. */
export function checkCustomValue(
  rule: CustomFieldRule,
  raw: unknown,
  previous?: CustomFieldValue,
): { ok: true; value: CustomFieldValue | null } | { ok: false; code: string; message: string } {
  if (raw === null || raw === undefined || raw === '') {
    // Unticked is an answer for a yes/no field, so a required checkbox may be false.
    return { ok: true, value: null };
  }
  switch (rule.type) {
    case 'text':
    case 'long_text': {
      if (typeof raw !== 'string')
        return { ok: false, code: 'invalid_type', message: 'Enter text' };
      const value = raw.trim();
      const max = rule.type === 'text' ? MAX_TEXT : MAX_LONG_TEXT;
      if (value.length > max) {
        return { ok: false, code: 'too_long', message: `Use at most ${max} characters` };
      }
      return { ok: true, value: value === '' ? null : value };
    }
    case 'number': {
      const value =
        typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim() : '';
      if (!DECIMAL.test(value))
        return { ok: false, code: 'invalid_number', message: 'Enter a number' };
      return { ok: true, value };
    }
    case 'date': {
      if (typeof raw !== 'string' || !validDate(raw)) {
        return { ok: false, code: 'invalid_date', message: 'Enter a date' };
      }
      return { ok: true, value: raw };
    }
    case 'checkbox': {
      if (typeof raw !== 'boolean')
        return { ok: false, code: 'invalid_type', message: 'Choose yes or no' };
      return { ok: true, value: raw };
    }
    case 'select': {
      if (typeof raw !== 'string')
        return { ok: false, code: 'invalid_option', message: 'Choose an option' };
      const option = rule.options.find((o) => o.key === raw);
      // An archived option stays valid on records that already hold it.
      if (!option || (option.archived && previous !== raw)) {
        return { ok: false, code: 'invalid_option', message: 'Choose one of the listed options' };
      }
      return { ok: true, value: raw };
    }
  }
}

/**
 * Applies `input` (field id → value, `null` clears) to the record's stored values.
 * - Fields not mentioned keep their value, including values of archived or unknown fields.
 * - Writing to an archived or unknown field is refused.
 * - On create, every active required field needs a value; afterwards a required field that is
 *   written cannot be cleared, but older records are not forced to fill in a field that
 *   became required later.
 */
export function applyCustomValues(
  rules: readonly CustomFieldRule[],
  stored: CustomFieldValues,
  input: Record<string, unknown> | undefined,
  mode: 'create' | 'update',
): { ok: true; values: CustomFieldValues } | { ok: false; problems: CustomFieldProblem[] } {
  const byId = new Map(rules.map((r) => [r.id, r]));
  const values: CustomFieldValues = { ...stored };
  const problems: CustomFieldProblem[] = [];
  for (const [fieldId, raw] of Object.entries(input ?? {})) {
    const rule = byId.get(fieldId);
    if (!rule || rule.status !== 'active') {
      problems.push({ fieldId, code: 'unknown_field', message: 'This field is not available' });
      continue;
    }
    const checked = checkCustomValue(rule, raw, stored[fieldId]);
    if (!checked.ok) {
      problems.push({ fieldId, code: checked.code, message: checked.message });
      continue;
    }
    if (checked.value === null) {
      if (rule.required && rule.type !== 'checkbox') {
        problems.push({ fieldId, code: 'required', message: `${rule.label} is required` });
        continue;
      }
      delete values[fieldId];
    } else {
      values[fieldId] = checked.value;
    }
  }
  if (mode === 'create') {
    for (const rule of rules) {
      if (
        rule.status === 'active' &&
        rule.required &&
        rule.type !== 'checkbox' &&
        values[rule.id] === undefined &&
        !problems.some((p) => p.fieldId === rule.id)
      ) {
        problems.push({ fieldId: rule.id, code: 'required', message: `${rule.label} is required` });
      }
    }
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, values };
}

/** How a stored value reads, using the option's current label even when archived. */
export function displayCustomValue(
  rule: Pick<CustomFieldRule, 'type' | 'options'>,
  value: CustomFieldValue,
): string {
  if (rule.type === 'checkbox') return value === true ? 'Yes' : 'No';
  if (rule.type === 'select')
    return rule.options.find((o) => o.key === value)?.label ?? String(value);
  return String(value);
}

/**
 * Checks a change to a select field's options: keys stay unique and none disappear, so every
 * stored value keeps its meaning (archive an option instead of removing it).
 */
export function checkOptionChange(
  before: readonly SelectOption[],
  after: readonly SelectOption[],
): string | null {
  const keys = new Set<string>();
  for (const o of after) {
    if (keys.has(o.key)) return 'Option keys must be unique';
    keys.add(o.key);
    if (o.label.trim() === '') return 'Every option needs a label';
  }
  const removed = before.find((o) => !keys.has(o.key));
  if (removed) return `Archive “${removed.label}” instead of removing it; records may use it`;
  if (!after.some((o) => !o.archived)) return 'Keep at least one option available';
  return null;
}
