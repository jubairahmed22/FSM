import { describe, expect, it } from 'vitest';
import {
  checkAnswerValue,
  checklistProgress,
  checkTemplateFields,
  describeBlocker,
  isOverridable,
  missingRequired,
  type ChecklistAnswer,
  type ChecklistField,
} from './checklists.js';

const field = (over: Partial<ChecklistField>): ChecklistField => ({
  key: 'q',
  type: 'yes_no',
  label: 'Question',
  help: '',
  required: false,
  options: [],
  minPhotos: 1,
  ...over,
});

const answer = (over: Partial<ChecklistAnswer> = {}): ChecklistAnswer => ({
  value: null,
  mediaIds: [],
  exceptionReason: null,
  ...over,
});

describe('[VIS-016] checklist templates', () => {
  it('accepts a sound template and reports each problem by field', () => {
    expect(
      checkTemplateFields([
        field({ key: 'intro', type: 'instruction', label: 'Isolate power first' }),
        field({ key: 'safe', required: true }),
        field({ key: 'model', type: 'single_select', options: ['A', 'B'] }),
        field({ key: 'photos', type: 'photo', required: true, minPhotos: 2 }),
      ]),
    ).toEqual([]);
    expect(checkTemplateFields([])).toEqual([{ index: -1, message: 'Add at least one field' }]);
    expect(
      checkTemplateFields([
        field({ key: 'Bad Key' }),
        field({ key: 'dup' }),
        field({ key: 'dup', label: ' ' }),
        field({ key: 'note', type: 'instruction', required: true }),
        field({ key: 'pick', type: 'multi_select', options: ['Yes', 'yes'] }),
        field({ key: 'pic', type: 'photo', minPhotos: 0 }),
      ]).map((i) => [i.index, i.message]),
    ).toEqual([
      [0, 'Key must be lowercase letters, digits or _'],
      [2, 'Key "dup" is used twice'],
      [2, 'Give the field a label'],
      [3, 'Instructions cannot be required'],
      [4, 'Choices must be different'],
      [5, 'Ask for 1 to 20 photos'],
    ]);
    expect(checkTemplateFields([field({ type: 'instruction' })])).toEqual([
      { index: -1, message: 'Add at least one question' },
    ]);
  });
});

describe('[VIS-016][JOB-005] answers and required evidence', () => {
  it('validates values by field type; blanks are left to submission', () => {
    expect(checkAnswerValue(field({}), true)).toBeNull();
    expect(checkAnswerValue(field({}), 'yes')).toBe('Answer yes or no');
    expect(checkAnswerValue(field({ type: 'number' }), Number.NaN)).toBe('Enter a number');
    expect(checkAnswerValue(field({ type: 'text' }), 'x'.repeat(501))).toMatch(/500/);
    expect(checkAnswerValue(field({ type: 'single_select', options: ['A', 'B'] }), 'C')).toBe(
      'Pick one of the choices',
    );
    expect(checkAnswerValue(field({ type: 'multi_select', options: ['A', 'B'] }), ['A', 'A'])).toBe(
      'Pick from the choices',
    );
    expect(checkAnswerValue(field({ type: 'date' }), '2027-02-30')).toBeNull();
    expect(checkAnswerValue(field({ type: 'date' }), 'soon')).toBe('Enter a date');
    expect(checkAnswerValue(field({ type: 'photo' }), 'x')).toBe('This field takes no answer');
    expect(checkAnswerValue(field({}), null)).toBeNull();
  });

  it('blocks submission until required answers and photos exist, or an exception is recorded', () => {
    const fields = [
      field({ key: 'intro', type: 'instruction' }),
      field({ key: 'safe', required: true }),
      field({ key: 'photos', type: 'photo', required: true, minPhotos: 2 }),
      field({ key: 'extra', type: 'text' }),
    ];
    const answers = new Map<string, ChecklistAnswer>();
    expect(missingRequired(fields, answers).map((f) => f.key)).toEqual(['safe', 'photos']);
    answers.set('safe', answer({ value: false }));
    answers.set('photos', answer({ mediaIds: ['m1'] }));
    expect(missingRequired(fields, answers).map((f) => f.key)).toEqual(['photos']);
    expect(checklistProgress(fields, answers)).toEqual({ done: 2, total: 3 });
    answers.set('photos', answer({ mediaIds: ['m1'], exceptionReason: 'Camera broken' }));
    expect(missingRequired(fields, answers)).toEqual([]);
  });

  it('describes completion blockers; open visits cannot be overridden', () => {
    expect(
      describeBlocker({ kind: 'checklist', runId: 'r', name: 'Safety', missing: ['Photos'] }),
    ).toBe('Checklist "Safety" is not submitted: Photos still needed');
    expect(describeBlocker({ kind: 'visits_open', count: 2 })).toMatch(/2 visits/);
    expect(isOverridable({ kind: 'signature' })).toBe(true);
    expect(isOverridable({ kind: 'visits_open', count: 1 })).toBe(false);
  });
});
