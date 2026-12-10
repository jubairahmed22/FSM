/**
 * Reusable checklists (PRD v1.1 C.5.6, VIS-016, JOB-004/005). A template is edited as a draft
 * and published as an immutable numbered version; a run on a job or visit always points at the
 * version it was started from, so editing the template never changes work already recorded.
 * Required fields block submission until answered with valid values and the required photo
 * evidence, or until someone allowed to override records an exception with a reason.
 */

export const CHECKLIST_FIELD_TYPES = [
  'instruction',
  'yes_no',
  'text',
  'long_text',
  'number',
  'single_select',
  'multi_select',
  'date',
  'photo',
] as const;
export type ChecklistFieldType = (typeof CHECKLIST_FIELD_TYPES)[number];

export const CHECKLIST_RUN_STATUSES = ['open', 'submitted', 'cancelled'] as const;
export type ChecklistRunStatus = (typeof CHECKLIST_RUN_STATUSES)[number];

export const MAX_CHECKLIST_FIELDS = 100;
export const MAX_CHECKLIST_OPTIONS = 30;
export const MAX_EVIDENCE_PHOTOS = 20;
const TEXT_MAX = { text: 500, long_text: 5000 } as const;

export interface ChecklistField {
  /** Stable within a template's versions; responses are keyed by it. */
  key: string;
  type: ChecklistFieldType;
  label: string;
  help: string;
  required: boolean;
  /** Choices for single and multi select. */
  options: string[];
  /** Photos needed when the field is required (photo fields only). */
  minPhotos: number;
}

/** A response as stored: a value and/or evidence, or an audited exception. */
export interface ChecklistAnswer {
  value: unknown;
  mediaIds: readonly string[];
  exceptionReason: string | null;
}

export type ChecklistFieldIssue = { index: number; message: string };

const KEY = /^[a-z][a-z0-9_]{0,39}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Problems that stop a draft from being published. */
export function checkTemplateFields(fields: readonly ChecklistField[]): ChecklistFieldIssue[] {
  const issues: ChecklistFieldIssue[] = [];
  if (fields.length === 0) issues.push({ index: -1, message: 'Add at least one field' });
  if (fields.length > MAX_CHECKLIST_FIELDS) {
    issues.push({ index: -1, message: `At most ${MAX_CHECKLIST_FIELDS} fields` });
  }
  if (!fields.some((f) => f.type !== 'instruction')) {
    if (fields.length > 0) issues.push({ index: -1, message: 'Add at least one question' });
  }
  const seen = new Set<string>();
  fields.forEach((f, index) => {
    if (!KEY.test(f.key)) {
      issues.push({ index, message: 'Key must be lowercase letters, digits or _' });
    } else if (seen.has(f.key)) {
      issues.push({ index, message: `Key "${f.key}" is used twice` });
    }
    seen.add(f.key);
    if (f.label.trim() === '') issues.push({ index, message: 'Give the field a label' });
    if (f.type === 'instruction' && f.required) {
      issues.push({ index, message: 'Instructions cannot be required' });
    }
    if (f.type === 'single_select' || f.type === 'multi_select') {
      const options = f.options.map((o) => o.trim());
      if (options.length < 2) issues.push({ index, message: 'Give at least two choices' });
      if (options.some((o) => o === '')) issues.push({ index, message: 'Choices cannot be blank' });
      if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) {
        issues.push({ index, message: 'Choices must be different' });
      }
    }
    if (f.type === 'photo' && (f.minPhotos < 1 || f.minPhotos > MAX_EVIDENCE_PHOTOS)) {
      issues.push({ index, message: `Ask for 1 to ${MAX_EVIDENCE_PHOTOS} photos` });
    }
  });
  return issues;
}

function isBlank(value: unknown) {
  return (
    value === null ||
    value === undefined ||
    (typeof value === 'string' && value.trim() === '') ||
    (Array.isArray(value) && value.length === 0)
  );
}

/**
 * Validates a value for a field; a blank value is valid here (whether it is required is
 * decided at submission). Photo fields take evidence, not a value.
 */
export function checkAnswerValue(field: ChecklistField, value: unknown): string | null {
  if (isBlank(value)) return null;
  switch (field.type) {
    case 'instruction':
    case 'photo':
      return 'This field takes no answer';
    case 'yes_no':
      return typeof value === 'boolean' ? null : 'Answer yes or no';
    case 'text':
    case 'long_text':
      return typeof value === 'string' && value.length <= TEXT_MAX[field.type]
        ? null
        : `Write at most ${TEXT_MAX[field.type]} characters`;
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? null : 'Enter a number';
    case 'single_select':
      return typeof value === 'string' && field.options.includes(value)
        ? null
        : 'Pick one of the choices';
    case 'multi_select':
      return Array.isArray(value) &&
        value.every((v) => typeof v === 'string' && field.options.includes(v)) &&
        new Set(value).size === value.length
        ? null
        : 'Pick from the choices';
    case 'date':
      return typeof value === 'string' &&
        DATE.test(value) &&
        !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
        ? null
        : 'Enter a date';
  }
}

/** True when a required field is answered, has its evidence, or carries an exception. */
export function isFieldSatisfied(field: ChecklistField, answer: ChecklistAnswer | undefined) {
  if (!field.required || field.type === 'instruction') return true;
  if (!answer) return false;
  if (answer.exceptionReason) return true;
  if (field.type === 'photo') return answer.mediaIds.length >= Math.max(1, field.minPhotos);
  return !isBlank(answer.value) && checkAnswerValue(field, answer.value) === null;
}

/** Required fields that still block submission, in template order. */
export function missingRequired(
  fields: readonly ChecklistField[],
  answers: ReadonlyMap<string, ChecklistAnswer>,
): ChecklistField[] {
  return fields.filter((f) => !isFieldSatisfied(f, answers.get(f.key)));
}

/** Progress for display: answered questions out of all questions (instructions excluded). */
export function checklistProgress(
  fields: readonly ChecklistField[],
  answers: ReadonlyMap<string, ChecklistAnswer>,
) {
  const questions = fields.filter((f) => f.type !== 'instruction');
  const done = questions.filter((f) => {
    const a = answers.get(f.key);
    if (!a) return false;
    if (a.exceptionReason) return true;
    return f.type === 'photo' ? a.mediaIds.length > 0 : !isBlank(a.value);
  }).length;
  return { done, total: questions.length };
}

/** Why a job or visit cannot be completed yet (JOB-005). */
export type CompletionBlocker =
  | { kind: 'checklist'; runId: string; name: string; missing: string[] }
  | { kind: 'signature' }
  | { kind: 'visits_open'; count: number };

/** Blockers a permitted user may override with a reason; open visits never are. */
export function isOverridable(blocker: CompletionBlocker) {
  return blocker.kind !== 'visits_open';
}

export function describeBlocker(blocker: CompletionBlocker): string {
  switch (blocker.kind) {
    case 'checklist':
      return `Checklist "${blocker.name}" is not submitted${
        blocker.missing.length > 0 ? `: ${blocker.missing.join(', ')} still needed` : ''
      }`;
    case 'signature':
      return 'A customer signature is required';
    case 'visits_open':
      return blocker.count === 1
        ? 'A visit is still open; complete or cancel it first'
        : `${blocker.count} visits are still open; complete or cancel them first`;
  }
}
