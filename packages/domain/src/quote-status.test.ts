import { describe, expect, it } from 'vitest';
import {
  checkQuoteAction,
  isQuoteEditable,
  QUOTE_ACTIONS,
  QUOTE_STATUSES,
  quoteActions,
} from './quote-status.js';

describe('[QUO-001] quote lifecycle (PRD 7.2, C-1, C-4)', () => {
  it('only drafts are editable', () => {
    expect(QUOTE_STATUSES.filter(isQuoteEditable)).toEqual(['draft']);
  });

  it('converted and voided are terminal', () => {
    expect(quoteActions('converted')).toEqual([]);
    expect(quoteActions('voided')).toEqual([]);
  });

  it('a customer can approve only a sent quote, never a draft or a superseded one', () => {
    expect(checkQuoteAction('sent', 'approve')).toEqual({ ok: true, to: 'approved' });
    for (const s of QUOTE_STATUSES.filter((s) => s !== 'sent'))
      expect(checkQuoteAction(s, 'approve').ok, s).toBe(false);
  });

  it('revising reopens a draft; sending issues it', () => {
    expect(checkQuoteAction('changes_requested', 'revise')).toEqual({ ok: true, to: 'draft' });
    expect(checkQuoteAction('draft', 'send')).toEqual({ ok: true, to: 'sent' });
    expect(checkQuoteAction('approved', 'revise').ok).toBe(false);
  });

  it('there is no "viewed" status (C-4)', () => {
    expect(QUOTE_STATUSES).not.toContain('viewed');
  });

  it('every action leads somewhere from at least one status', () => {
    for (const action of QUOTE_ACTIONS)
      expect(
        QUOTE_STATUSES.some((s) => checkQuoteAction(s, action).ok),
        action,
      ).toBe(true);
  });
});
