/**
 * Quote lifecycle (PRD 7.2, rulings C-1 and C-4).
 * - Only a draft is editable. Sending freezes the draft as issued revision N.
 * - Revising a sent, changes-requested or expired quote reopens a draft for revision N+1; the
 *   issued revisions stay immutable.
 * - "Viewed" is not a status: first/last viewed times are engagement fields (C-4).
 * - Converted and voided are terminal.
 */
export const QUOTE_STATUSES = [
  'draft',
  'sent',
  'changes_requested',
  'approved',
  'declined',
  'expired',
  'converted',
  'voided',
] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

export const QUOTE_ACTIONS = [
  'send',
  'revise',
  'request_changes',
  'approve',
  'decline',
  'expire',
  'convert',
  'void',
] as const;
export type QuoteAction = (typeof QUOTE_ACTIONS)[number];

const RULES: Record<QuoteAction, { from: readonly QuoteStatus[]; to: QuoteStatus }> = {
  send: { from: ['draft'], to: 'sent' },
  revise: { from: ['sent', 'changes_requested', 'expired'], to: 'draft' },
  request_changes: { from: ['sent'], to: 'changes_requested' },
  approve: { from: ['sent'], to: 'approved' },
  decline: { from: ['sent', 'changes_requested'], to: 'declined' },
  expire: { from: ['sent', 'changes_requested'], to: 'expired' },
  convert: { from: ['approved'], to: 'converted' },
  void: {
    from: ['draft', 'sent', 'changes_requested', 'approved', 'declined', 'expired'],
    to: 'voided',
  },
};

/** Statuses that count as open on lists: work still in front of the customer or the team. */
export const OPEN_QUOTE_STATUSES: readonly QuoteStatus[] = [
  'draft',
  'sent',
  'changes_requested',
  'approved',
];

export type QuoteActionCheck = { ok: true; to: QuoteStatus } | { ok: false };

export function checkQuoteAction(from: QuoteStatus, action: QuoteAction): QuoteActionCheck {
  const rule = RULES[action];
  return rule.from.includes(from) ? { ok: true, to: rule.to } : { ok: false };
}

/** Actions available from a status, for menus. */
export function quoteActions(from: QuoteStatus): QuoteAction[] {
  return QUOTE_ACTIONS.filter((a) => RULES[a].from.includes(from));
}

export function isQuoteEditable(status: QuoteStatus): boolean {
  return status === 'draft';
}
