import { describe, expect, it } from 'vitest';
import {
  applyCustomValues,
  checkCustomValue,
  checkOptionChange,
  displayCustomValue,
  type CustomFieldRule,
} from './custom-fields.js';

const rule = (
  r: Partial<CustomFieldRule> & Pick<CustomFieldRule, 'id' | 'type'>,
): CustomFieldRule => ({
  label: r.id,
  required: false,
  status: 'active',
  options: [],
  ...r,
});

const gate = rule({ id: 'gate', type: 'text', label: 'Gate code', required: true });
const size = rule({
  id: 'size',
  type: 'select',
  options: [
    { key: 'small', label: 'Small', archived: false },
    { key: 'legacy', label: 'Legacy', archived: true },
  ],
});
const pets = rule({ id: 'pets', type: 'checkbox', required: true });
const old = rule({ id: 'old', type: 'text', status: 'archived' });

describe('[CRM-006] custom field values', () => {
  it('normalises each type', () => {
    expect(checkCustomValue(gate, '  1234 ')).toEqual({ ok: true, value: '1234' });
    expect(checkCustomValue(rule({ id: 'n', type: 'number' }), 12.5)).toEqual({
      ok: true,
      value: '12.5',
    });
    expect(checkCustomValue(rule({ id: 'n', type: 'number' }), 'abc').ok).toBe(false);
    expect(checkCustomValue(rule({ id: 'd', type: 'date' }), '2026-02-30').ok).toBe(false);
    expect(checkCustomValue(rule({ id: 'd', type: 'date' }), '2026-02-28')).toEqual({
      ok: true,
      value: '2026-02-28',
    });
    expect(checkCustomValue(pets, 'yes').ok).toBe(false);
    expect(checkCustomValue(pets, false)).toEqual({ ok: true, value: false });
    expect(checkCustomValue(gate, 'x'.repeat(201)).ok).toBe(false);
    expect(checkCustomValue(rule({ id: 'l', type: 'long_text' }), 'x'.repeat(201)).ok).toBe(true);
  });

  it('accepts an archived option only where the record already holds it', () => {
    expect(checkCustomValue(size, 'small').ok).toBe(true);
    expect(checkCustomValue(size, 'legacy').ok).toBe(false);
    expect(checkCustomValue(size, 'legacy', 'legacy').ok).toBe(true);
    expect(checkCustomValue(size, 'nope').ok).toBe(false);
  });

  it('requires required fields on create but not unticked checkboxes', () => {
    const r = applyCustomValues([gate, size, pets], {}, {}, 'create');
    expect(r).toEqual({
      ok: false,
      problems: [expect.objectContaining({ fieldId: 'gate', code: 'required' })],
    });
    const ok = applyCustomValues([gate, size, pets], {}, { gate: '1', size: 'small' }, 'create');
    expect(ok).toEqual({ ok: true, values: { gate: '1', size: 'small' } });
  });

  it('keeps untouched and archived values on update and refuses to clear a required one', () => {
    const stored = { gate: '1', old: 'kept' };
    expect(applyCustomValues([gate, size, old], stored, { size: 'small' }, 'update')).toEqual({
      ok: true,
      values: { gate: '1', old: 'kept', size: 'small' },
    });
    expect(applyCustomValues([gate], stored, { gate: null }, 'update')).toMatchObject({
      ok: false,
      problems: [{ fieldId: 'gate', code: 'required' }],
    });
    // A record created before the field became required need not fill it in to change something else.
    expect(applyCustomValues([gate, size], {}, { size: 'small' }, 'update').ok).toBe(true);
    expect(applyCustomValues([gate, size], { size: 'small' }, { size: null }, 'update')).toEqual({
      ok: true,
      values: {},
    });
  });

  it('refuses writes to archived or unknown fields', () => {
    const r = applyCustomValues([gate, old], { gate: '1' }, { old: 'x', ghost: 'y' }, 'update');
    expect(r).toMatchObject({
      ok: false,
      problems: [
        { fieldId: 'old', code: 'unknown_field' },
        { fieldId: 'ghost', code: 'unknown_field' },
      ],
    });
  });

  it('displays values with current option labels', () => {
    expect(displayCustomValue(size, 'legacy')).toBe('Legacy');
    expect(displayCustomValue(pets, true)).toBe('Yes');
    expect(displayCustomValue(pets, false)).toBe('No');
    expect(displayCustomValue(gate, '1')).toBe('1');
  });
});

describe('[CFG-002] select option changes', () => {
  const before = [
    { key: 'a', label: 'A', archived: false },
    { key: 'b', label: 'B', archived: false },
  ];
  it('allows relabelling, adding and archiving', () => {
    expect(
      checkOptionChange(before, [
        { key: 'a', label: 'Alpha', archived: false },
        { key: 'b', label: 'B', archived: true },
        { key: 'c', label: 'C', archived: false },
      ]),
    ).toBeNull();
  });
  it('refuses removal, duplicates, blanks and all-archived', () => {
    expect(checkOptionChange(before, [before[0]!])).toMatch(/Archive/);
    expect(checkOptionChange([], [before[0]!, before[0]!])).toMatch(/unique/);
    expect(checkOptionChange([], [{ key: 'a', label: ' ', archived: false }])).toMatch(/label/);
    expect(checkOptionChange([], [{ key: 'a', label: 'A', archived: true }])).toMatch(
      /at least one/,
    );
  });
});
