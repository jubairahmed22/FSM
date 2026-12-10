import { describe, expect, it } from 'vitest';
import {
  CUSTOMER_VISIT_NOTICES,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CATEGORY_LABELS,
  NOTIFICATION_TEMPLATE_LABELS,
  NOTIFICATION_TEMPLATES,
} from './notifications.js';

describe('[NOT-001][NOT-002] notification catalog', () => {
  it('labels every template and category', () => {
    for (const t of NOTIFICATION_TEMPLATES) expect(NOTIFICATION_TEMPLATE_LABELS[t]).toBeTruthy();
    for (const c of NOTIFICATION_CATEGORIES) {
      expect(NOTIFICATION_CATEGORY_LABELS[c].label).toBeTruthy();
    }
  });

  it('keeps assignment changes internal', () => {
    expect(CUSTOMER_VISIT_NOTICES).toEqual(['scheduled', 'rescheduled', 'cancelled']);
  });
});
