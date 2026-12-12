import { describe, expect, it } from 'vitest';
import { customStatusRefusal } from './job-custom-statuses.js';

describe('[CFG-002] custom job statuses', () => {
  it('fit only jobs in their base status and are not chosen once archived', () => {
    expect(customStatusRefusal('on_hold', { baseStatus: 'on_hold', archived: false })).toBeNull();
    expect(customStatusRefusal('ready', { baseStatus: 'on_hold', archived: false })).toBe(
      'other_status',
    );
    expect(customStatusRefusal('on_hold', { baseStatus: 'on_hold', archived: true })).toBe(
      'archived',
    );
  });
});
