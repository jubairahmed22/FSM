import type { OutgoingEmail } from './mailer.js';

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export interface InvitationEmailInput {
  to: string;
  organizationDisplayName: string;
  inviterName: string;
  roleName: string;
  expiresAt: string;
  acceptUrl: string;
}

/** Plain, accessible invitation email; the text part is complete on its own. */
export function invitationEmail(input: InvitationEmailInput): OutgoingEmail {
  const expires = new Date(input.expiresAt).toUTCString().replace(/:\d\d GMT$/, ' UTC');
  const org = escapeHtml(input.organizationDisplayName);
  const inviter = escapeHtml(input.inviterName);
  const role = escapeHtml(input.roleName);
  const url = escapeHtml(input.acceptUrl);
  return {
    to: input.to,
    subject: `${input.inviterName} invited you to ${input.organizationDisplayName}`,
    text: [
      `${input.inviterName} invited you to join ${input.organizationDisplayName} as ${input.roleName}.`,
      '',
      `Accept the invitation: ${input.acceptUrl}`,
      '',
      `The link works once and expires on ${expires}.`,
      'If you were not expecting this, you can ignore this email.',
    ].join('\n'),
    html: `<!doctype html><html lang="en"><body style="font-family:system-ui,sans-serif;line-height:1.5;color:#111">
<p>${inviter} invited you to join <strong>${org}</strong> as ${role}.</p>
<p><a href="${url}" style="display:inline-block;padding:10px 16px;background:#1d4ed8;color:#fff;border-radius:6px;text-decoration:none">Accept invitation</a></p>
<p style="color:#555">The link works once and expires on ${escapeHtml(expires)}. If you were not expecting this, you can ignore this email.</p>
</body></html>`,
  };
}

export interface QuoteEmailInput {
  to: string;
  organizationDisplayName: string;
  quoteNumber: string;
  title: string;
  /** Already formatted in the organization's locale, e.g. "$148.50". */
  total: string;
  expiryDate: string;
  viewUrl: string;
}

/** QUO-003: the customer's link to view and answer a quote. No internal data is included. */
export function quoteEmail(input: QuoteEmailInput): OutgoingEmail {
  const org = escapeHtml(input.organizationDisplayName);
  const url = escapeHtml(input.viewUrl);
  return {
    to: input.to,
    subject: `Quote ${input.quoteNumber} from ${input.organizationDisplayName}`,
    text: [
      `${input.organizationDisplayName} sent you quote ${input.quoteNumber}: ${input.title}.`,
      `Total: ${input.total}. Valid until ${input.expiryDate}.`,
      '',
      `View, approve or ask for changes: ${input.viewUrl}`,
      '',
      'Keep this link private: anyone with it can answer the quote.',
    ].join('\n'),
    html: `<!doctype html><html lang="en"><body style="font-family:system-ui,sans-serif;line-height:1.5;color:#111">
<p><strong>${org}</strong> sent you quote ${escapeHtml(input.quoteNumber)}: ${escapeHtml(input.title)}.</p>
<p>Total: <strong>${escapeHtml(input.total)}</strong>. Valid until ${escapeHtml(input.expiryDate)}.</p>
<p><a href="${url}" style="display:inline-block;padding:10px 16px;background:#1d4ed8;color:#fff;border-radius:6px;text-decoration:none">View quote</a></p>
<p style="color:#555">Keep this link private: anyone with it can answer the quote.</p>
</body></html>`,
  };
}

export interface InvoiceEmailInput {
  to: string;
  organizationDisplayName: string;
  invoiceNumber: string;
  title: string;
  /** Already formatted in the organization's locale. */
  balance: string;
  dueDate: string;
  viewUrl: string;
}

/** FIN-002: the customer's link to view an invoice and its balance. No internal data. */
export function invoiceEmail(input: InvoiceEmailInput): OutgoingEmail {
  const org = escapeHtml(input.organizationDisplayName);
  const url = escapeHtml(input.viewUrl);
  return {
    to: input.to,
    subject: `Invoice ${input.invoiceNumber} from ${input.organizationDisplayName}`,
    text: [
      `${input.organizationDisplayName} sent you invoice ${input.invoiceNumber}: ${input.title}.`,
      `Amount due: ${input.balance}. Due on ${input.dueDate}.`,
      '',
      `View or download the invoice: ${input.viewUrl}`,
      '',
      'Keep this link private: anyone with it can see the invoice.',
    ].join('\n'),
    html: `<!doctype html><html lang="en"><body style="font-family:system-ui,sans-serif;line-height:1.5;color:#111">
<p><strong>${org}</strong> sent you invoice ${escapeHtml(input.invoiceNumber)}: ${escapeHtml(input.title)}.</p>
<p>Amount due: <strong>${escapeHtml(input.balance)}</strong>. Due on ${escapeHtml(input.dueDate)}.</p>
<p><a href="${url}" style="display:inline-block;padding:10px 16px;background:#1d4ed8;color:#fff;border-radius:6px;text-decoration:none">View invoice</a></p>
<p style="color:#555">Keep this link private: anyone with it can see the invoice.</p>
</body></html>`,
  };
}

export interface ShareEmailInput {
  to: string;
  organizationDisplayName: string;
  title: string;
  kind: 'report' | 'gallery';
  expiresAt: string;
  /** The expiry in the organization's zone and formats; messages queued earlier lack it. */
  expiresOn?: string;
  hasPasscode: boolean;
  viewUrl: string;
}

/** VIS-019: a link to a shared report or photo gallery. The passcode is never emailed. */
export function shareEmail(input: ShareEmailInput): OutgoingEmail {
  const org = escapeHtml(input.organizationDisplayName);
  const url = escapeHtml(input.viewUrl);
  const what = input.kind === 'report' ? 'a report' : 'photos';
  const until = input.expiresOn ?? new Date(input.expiresAt).toISOString().slice(0, 10);
  const passcode = input.hasPasscode
    ? 'You will need the passcode they gave you to open it.'
    : null;
  return {
    to: input.to,
    subject: `${input.organizationDisplayName} shared ${what} with you: ${input.title}`,
    text: [
      `${input.organizationDisplayName} shared ${what} with you: ${input.title}.`,
      ...(passcode ? [passcode] : []),
      '',
      `View it here until ${until}: ${input.viewUrl}`,
      '',
      'Keep this link private: anyone with it can see what was shared.',
    ].join('\n'),
    html: `<!doctype html><html lang="en"><body style="font-family:system-ui,sans-serif;line-height:1.5;color:#111">
<p><strong>${org}</strong> shared ${what} with you: ${escapeHtml(input.title)}.</p>
${passcode ? `<p>${passcode}</p>` : ''}
<p><a href="${url}" style="display:inline-block;padding:10px 16px;background:#1d4ed8;color:#fff;border-radius:6px;text-decoration:none">View ${input.kind === 'report' ? 'report' : 'photos'}</a></p>
<p style="color:#555">The link works until ${until}. Keep it private: anyone with it can see what was shared.</p>
</body></html>`,
  };
}

const button = (url: string, label: string) =>
  `<p><a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 16px;background:#1d4ed8;color:#fff;border-radius:6px;text-decoration:none">${escapeHtml(label)}</a></p>`;

const page = (body: string) =>
  `<!doctype html><html lang="en"><body style="font-family:system-ui,sans-serif;line-height:1.5;color:#111">\n${body}\n</body></html>`;

/** CRM-005: the customer's own switch for service emails, at the foot of each one. */
const preferencesText = (url?: string) =>
  url ? ['', `Don't want emails like this? Change your preferences: ${url}`] : [];
const preferencesHtml = (url?: string) =>
  url
    ? `<p style="color:#555;font-size:13px">Don't want emails like this? <a href="${escapeHtml(url)}">Change your email preferences</a>.</p>`
    : '';

export type VisitNoticeKind =
  | 'scheduled'
  | 'rescheduled'
  | 'unscheduled'
  | 'cancelled'
  | 'assigned'
  | 'unassigned'
  | 'reminder';

export interface VisitEmailInput {
  to: string;
  kind: VisitNoticeKind;
  organizationDisplayName: string;
  jobNumber: string;
  jobTitle: string;
  location: string;
  /** Formatted in the visit's timezone, or null while unscheduled. */
  when: string | null;
  /** Staff only: who the email is for and where the job opens. */
  recipientName?: string;
  jobUrl?: string;
  /** Customer only: the job's instructions, sent only when staff made them shareable (JOB-002). */
  instructions?: string;
  /** Customer only: where they can turn service emails off (CRM-005). */
  preferencesUrl?: string;
}

const STAFF_VISIT_LINES: Record<VisitNoticeKind, (job: string) => string> = {
  scheduled: (job) => `A visit for ${job} is booked.`,
  rescheduled: (job) => `A visit for ${job} has moved.`,
  unscheduled: (job) => `A visit for ${job} no longer has a time.`,
  cancelled: (job) => `A visit for ${job} was cancelled.`,
  assigned: (job) => `You were put on a visit for ${job}.`,
  unassigned: (job) => `You were taken off a visit for ${job}.`,
  reminder: (job) => `A reminder: a visit for ${job} is tomorrow.`,
};

const CUSTOMER_VISIT_LINES: Partial<Record<VisitNoticeKind, string>> = {
  scheduled: 'Your visit is booked.',
  rescheduled: 'Your visit has a new time.',
  cancelled: 'Your visit has been cancelled.',
  reminder: 'A reminder: your visit is tomorrow.',
};

/** SCH-002 / NOT-001: tells a technician about a change to their visit. */
export function visitStaffEmail(input: VisitEmailInput): OutgoingEmail {
  const job = `${input.jobNumber} ${input.jobTitle}`;
  const headline = STAFF_VISIT_LINES[input.kind](job);
  const details = [...(input.when ? [`When: ${input.when}`] : []), `Where: ${input.location}`];
  return {
    to: input.to,
    subject: `${input.organizationDisplayName}: ${headline}`,
    text: [
      ...(input.recipientName ? [`Hi ${input.recipientName},`, ''] : []),
      headline,
      ...details,
      ...(input.jobUrl ? ['', `Open the job: ${input.jobUrl}`] : []),
      '',
      'You can turn these emails off under My notifications.',
    ].join('\n'),
    html: page(
      [
        input.recipientName ? `<p>Hi ${escapeHtml(input.recipientName)},</p>` : '',
        `<p><strong>${escapeHtml(headline)}</strong></p>`,
        `<p>${details.map(escapeHtml).join('<br>')}</p>`,
        input.jobUrl ? button(input.jobUrl, 'Open job') : '',
        '<p style="color:#555">You can turn these emails off under My notifications.</p>',
      ].join('\n'),
    ),
  };
}

/** NOT-002: tells a customer their visit was booked, moved or cancelled, or that it is tomorrow. */
export function visitCustomerEmail(input: VisitEmailInput): OutgoingEmail {
  const headline = CUSTOMER_VISIT_LINES[input.kind] ?? 'Your visit has changed.';
  const details = [
    `Service: ${input.jobTitle} (${input.jobNumber})`,
    ...(input.when && input.kind !== 'cancelled' ? [`When: ${input.when}`] : []),
    `Where: ${input.location}`,
  ];
  const notes = input.kind !== 'cancelled' && input.instructions ? input.instructions : null;
  return {
    to: input.to,
    subject: `${input.organizationDisplayName}: ${headline}`,
    text: [
      headline,
      ...details,
      ...(notes ? ['', 'Notes for your visit:', notes] : []),
      '',
      `Questions? Reply to this email or contact ${input.organizationDisplayName}.`,
      ...preferencesText(input.preferencesUrl),
    ].join('\n'),
    html: page(
      [
        `<p><strong>${escapeHtml(headline)}</strong></p>`,
        `<p>${details.map(escapeHtml).join('<br>')}</p>`,
        notes
          ? `<p><strong>Notes for your visit</strong><br>${escapeHtml(notes).replace(/\n/g, '<br>')}</p>`
          : '',
        `<p style="color:#555">Questions? Reply to this email or contact ${escapeHtml(input.organizationDisplayName)}.</p>`,
        preferencesHtml(input.preferencesUrl),
      ].join('\n'),
    ),
  };
}

export interface QuoteResponseEmailInput {
  to: string;
  organizationDisplayName: string;
  recipientName: string;
  quoteNumber: string;
  title: string;
  action: 'approved' | 'changes_requested' | 'declined';
  signerName: string;
  comment: string | null;
  quoteUrl: string;
}

const RESPONSE_WORDS: Record<QuoteResponseEmailInput['action'], string> = {
  approved: 'approved',
  changes_requested: 'asked for changes to',
  declined: 'declined',
};

/** NOT-001: tells the quote's author how the customer answered. */
export function quoteResponseEmail(input: QuoteResponseEmailInput): OutgoingEmail {
  const headline = `${input.signerName} ${RESPONSE_WORDS[input.action]} quote ${input.quoteNumber}`;
  return {
    to: input.to,
    subject: `${headline}: ${input.title}`,
    text: [
      `Hi ${input.recipientName},`,
      '',
      `${headline} (${input.title}).`,
      ...(input.comment ? ['', `Their note: ${input.comment}`] : []),
      '',
      `Open the quote: ${input.quoteUrl}`,
      '',
      'You can turn these emails off under My notifications.',
    ].join('\n'),
    html: page(
      [
        `<p>Hi ${escapeHtml(input.recipientName)},</p>`,
        `<p><strong>${escapeHtml(headline)}</strong> (${escapeHtml(input.title)}).</p>`,
        input.comment ? `<blockquote>${escapeHtml(input.comment)}</blockquote>` : '',
        button(input.quoteUrl, 'Open quote'),
        '<p style="color:#555">You can turn these emails off under My notifications.</p>',
      ].join('\n'),
    ),
  };
}

export interface RefundUpdateEmailInput {
  to: string;
  organizationDisplayName: string;
  recipientName: string;
  event: 'approval_needed' | 'rejected' | 'failed';
  invoiceNumber: string;
  amount: string;
  currency: string;
  requestedByName: string | null;
  /** The refund's reason, the approver's note, or why the refund failed. */
  detail: string;
  invoiceUrl: string;
}

/** FIN-007: a refund waiting for this person's approval, turned down, or failed. */
export function refundUpdateEmail(input: RefundUpdateEmailInput): OutgoingEmail {
  const money = `${input.currency} ${input.amount}`;
  const who = input.requestedByName ?? 'Someone';
  const { subject, lines } = {
    approval_needed: {
      subject: `Refund of ${money} on ${input.invoiceNumber} needs your approval`,
      lines: [
        `${who} asked to refund ${money} on invoice ${input.invoiceNumber}.`,
        `Reason: ${input.detail}`,
      ],
    },
    rejected: {
      subject: `Refund of ${money} on ${input.invoiceNumber} was not approved`,
      lines: [
        `Your refund of ${money} on invoice ${input.invoiceNumber} was not approved. Nothing was refunded.`,
        ...(input.detail ? [`Note: ${input.detail}`] : []),
      ],
    },
    failed: {
      subject: `Refund of ${money} on ${input.invoiceNumber} did not go through`,
      lines: [
        `The refund of ${money} on invoice ${input.invoiceNumber} did not go through, so the customer has not been paid back.`,
        input.detail,
      ],
    },
  }[input.event];
  return {
    to: input.to,
    subject,
    text: [
      `Hi ${input.recipientName},`,
      '',
      ...lines,
      '',
      `Open the invoice: ${input.invoiceUrl}`,
    ].join('\n'),
    html: page(
      [
        `<p>Hi ${escapeHtml(input.recipientName)},</p>`,
        ...lines.map((l) => `<p>${escapeHtml(l)}</p>`),
        button(input.invoiceUrl, 'Open invoice'),
      ].join('\n'),
    ),
  };
}

export interface TestEmailInput {
  to: string;
  organizationDisplayName: string;
  recipientName: string;
}

/** Lets an administrator confirm that email reaches them. */
export function testEmail(input: TestEmailInput): OutgoingEmail {
  return {
    to: input.to,
    subject: `Test email from ${input.organizationDisplayName}`,
    text: [
      `Hi ${input.recipientName},`,
      '',
      `This is a test from ${input.organizationDisplayName}. If you can read it, email delivery works.`,
    ].join('\n'),
    html: page(
      `<p>Hi ${escapeHtml(input.recipientName)},</p>\n<p>This is a test from <strong>${escapeHtml(input.organizationDisplayName)}</strong>. If you can read it, email delivery works.</p>`,
    ),
  };
}

export interface RequestAcknowledgementEmailInput {
  to: string;
  organizationDisplayName: string;
  customerName: string;
  requestNumber: string;
  title: string;
  /** Formatted in the organization's language and calendar, or null when none was given. */
  preferredDate: string | null;
  preferredWindow: string | null;
  preferencesUrl?: string;
}

/** REQ-006: confirms to a customer that the organization received their web request. */
export function requestAcknowledgementEmail(
  input: RequestAcknowledgementEmailInput,
): OutgoingEmail {
  const headline = `We received your request ${input.requestNumber}.`;
  const preferred = [input.preferredDate, input.preferredWindow].filter(Boolean).join(', ');
  const details = [
    `Request: ${input.title}`,
    ...(preferred ? [`Preferred time: ${preferred}`] : []),
  ];
  const next = `${input.organizationDisplayName} will be in touch to confirm the next steps. Keep the number above if you contact them about it.`;
  return {
    to: input.to,
    subject: `${input.organizationDisplayName}: we received your request ${input.requestNumber}`,
    text: [
      `Hi ${input.customerName},`,
      '',
      headline,
      ...details,
      '',
      next,
      '',
      `Questions? Reply to this email or contact ${input.organizationDisplayName}.`,
      ...preferencesText(input.preferencesUrl),
    ].join('\n'),
    html: page(
      [
        `<p>Hi ${escapeHtml(input.customerName)},</p>`,
        `<p><strong>${escapeHtml(headline)}</strong></p>`,
        `<p>${details.map(escapeHtml).join('<br>')}</p>`,
        `<p>${escapeHtml(next)}</p>`,
        `<p style="color:#555">Questions? Reply to this email or contact ${escapeHtml(input.organizationDisplayName)}.</p>`,
        preferencesHtml(input.preferencesUrl),
      ].join('\n'),
    ),
  };
}

export interface ReviewRequestEmailInput {
  to: string;
  organizationDisplayName: string;
  customerName: string;
  /** The organization's own review page, the same for every customer. */
  reviewUrl: string;
  preferencesUrl?: string;
}

/**
 * VIS-030: one plain request for a review after a completed job. Everyone gets the same direct
 * link: no "how did we do?" step that routes only happy customers to the review page, and no
 * reward for leaving one.
 */
export function reviewRequestEmail(input: ReviewRequestEmailInput): OutgoingEmail {
  const thanks = `Thank you for choosing ${input.organizationDisplayName}.`;
  const ask = `If you have a moment, we would appreciate an honest review of the work, whatever your experience was.`;
  return {
    to: input.to,
    subject: `${input.organizationDisplayName}: would you review our work?`,
    text: [
      `Hi ${input.customerName},`,
      '',
      thanks,
      ask,
      '',
      `Leave a review: ${input.reviewUrl}`,
      '',
      `Questions? Reply to this email or contact ${input.organizationDisplayName}.`,
      ...preferencesText(input.preferencesUrl),
    ].join('\n'),
    html: page(
      [
        `<p>Hi ${escapeHtml(input.customerName)},</p>`,
        `<p>${escapeHtml(thanks)}</p>`,
        `<p>${escapeHtml(ask)}</p>`,
        button(input.reviewUrl, 'Leave a review'),
        `<p style="color:#555">Questions? Reply to this email or contact ${escapeHtml(input.organizationDisplayName)}.</p>`,
        preferencesHtml(input.preferencesUrl),
      ].join('\n'),
    ),
  };
}

export interface PortalSignInEmailInput {
  to: string;
  organizationDisplayName: string;
  /** One link per customer account the address belongs to. */
  links: { customerName: string; url: string }[];
  expiresMinutes: number;
}

/** CUS-005: a single-use link to sign in to the customer portal, sent on request. */
export function portalSignInEmail(input: PortalSignInEmailInput): OutgoingEmail {
  const intro = `Use the link below to sign in to your ${input.organizationDisplayName} account. It works once and expires in ${input.expiresMinutes} minutes.`;
  const several = input.links.length > 1;
  const ignore =
    'If you did not ask to sign in, you can ignore this email. Nobody can sign in without the link.';
  return {
    to: input.to,
    subject: `Sign in to ${input.organizationDisplayName}`,
    text: [
      'Hello,',
      '',
      intro,
      '',
      ...input.links.map((l) => (several ? `${l.customerName}: ${l.url}` : l.url)),
      '',
      ignore,
    ].join('\n'),
    html: page(
      [
        '<p>Hello,</p>',
        `<p>${escapeHtml(intro)}</p>`,
        ...input.links.map(
          (l) =>
            `<p><a href="${escapeHtml(l.url)}" style="display:inline-block;padding:10px 16px;background:#1d4ed8;color:#fff;border-radius:6px;text-decoration:none">Sign in${several ? ` as ${escapeHtml(l.customerName)}` : ''}</a></p>`,
        ),
        `<p style="color:#555">${escapeHtml(ignore)}</p>`,
      ].join('\n'),
    ),
  };
}

export interface CollaboratorInvitationEmailInput {
  to: string;
  organizationDisplayName: string;
  inviterName: string;
  projectName: string;
  /** Human-readable capabilities, e.g. ["Add photos"]. */
  capabilities: string[];
  expiresAt: string;
  acceptUrl: string;
}

/** VIS-020: an outside person is invited to one project. */
export function collaboratorInvitationEmail(
  input: CollaboratorInvitationEmailInput,
): OutgoingEmail {
  const expires = new Date(input.expiresAt).toUTCString().replace(/:\d\d GMT$/, ' UTC');
  const can = ['See its photos', ...input.capabilities].join(', ').toLowerCase();
  const intro = `${input.inviterName} of ${input.organizationDisplayName} invited you to collaborate on the project “${input.projectName}”. You will be able to: ${can}.`;
  const note = `Sign in or create a free account with this email address to accept. The link expires on ${expires}. If you were not expecting this, you can ignore this email.`;
  return {
    to: input.to,
    subject: `${input.organizationDisplayName} shared a project with you`,
    text: [intro, '', `Accept the invitation: ${input.acceptUrl}`, '', note].join('\n'),
    html: `<!doctype html><html lang="en"><body style="font-family:system-ui,sans-serif;line-height:1.5;color:#111">
<p>${escapeHtml(intro)}</p>
<p><a href="${escapeHtml(input.acceptUrl)}" style="display:inline-block;padding:10px 16px;background:#1d4ed8;color:#fff;border-radius:6px;text-decoration:none">View the invitation</a></p>
<p style="color:#555">${escapeHtml(note)}</p>
</body></html>`,
  };
}

export interface PaymentReceiptEmailInput {
  to: string;
  organizationDisplayName: string;
  customerName: string;
  invoiceNumber: string;
  title: string;
  /** Already formatted in the organization's currency and locale. */
  amount: string;
  method: string;
  receivedOn: string;
  balance: string;
  paidInFull: boolean;
}

/** FIN-006: confirms to a customer that a payment on their invoice was received. */
export function paymentReceiptEmail(input: PaymentReceiptEmailInput): OutgoingEmail {
  const headline = `Thank you. We received your payment of ${input.amount}.`;
  const details = [
    `Invoice: ${input.invoiceNumber} (${input.title})`,
    `Amount: ${input.amount}`,
    `Method: ${input.method}`,
    `Date: ${input.receivedOn}`,
    input.paidInFull ? 'This invoice is now paid in full.' : `Still to pay: ${input.balance}`,
  ];
  return {
    to: input.to,
    subject: `${input.organizationDisplayName}: payment received for invoice ${input.invoiceNumber}`,
    text: [
      `Hi ${input.customerName},`,
      '',
      headline,
      '',
      ...details,
      '',
      `Keep this email as your receipt. Questions? Reply to this email or contact ${input.organizationDisplayName}.`,
    ].join('\n'),
    html: page(
      [
        `<p>Hi ${escapeHtml(input.customerName)},</p>`,
        `<p><strong>${escapeHtml(headline)}</strong></p>`,
        `<p>${details.map(escapeHtml).join('<br>')}</p>`,
        `<p style="color:#555">Keep this email as your receipt. Questions? Reply to this email or contact ${escapeHtml(input.organizationDisplayName)}.</p>`,
      ].join('\n'),
    ),
  };
}

export interface PaymentReceivedEmailInput {
  to: string;
  organizationDisplayName: string;
  recipientName: string;
  customerName: string;
  invoiceNumber: string;
  title: string;
  amount: string;
  method: string;
  receivedOn: string;
  balance: string;
  paidInFull: boolean;
  invoiceUrl: string;
}

/** NOT-001: tells the office that a customer paid an invoice online. */
export function paymentReceivedEmail(input: PaymentReceivedEmailInput): OutgoingEmail {
  const who = input.customerName || 'A customer';
  const headline = `${who} paid ${input.amount} on invoice ${input.invoiceNumber}`;
  const state = input.paidInFull
    ? 'The invoice is now paid in full.'
    : `Still owed: ${input.balance}.`;
  return {
    to: input.to,
    subject: `${headline}`,
    text: [
      `Hi ${input.recipientName},`,
      '',
      `${headline} (${input.title}). ${state}`,
      '',
      `Open the invoice: ${input.invoiceUrl}`,
      '',
      'You can turn these emails off under My notifications.',
    ].join('\n'),
    html: page(
      [
        `<p>Hi ${escapeHtml(input.recipientName)},</p>`,
        `<p><strong>${escapeHtml(headline)}</strong> (${escapeHtml(input.title)}). ${escapeHtml(state)}</p>`,
        button(input.invoiceUrl, 'Open invoice'),
        '<p style="color:#555">You can turn these emails off under My notifications.</p>',
      ].join('\n'),
    ),
  };
}

export interface NewRequestEmailInput {
  to: string;
  organizationDisplayName: string;
  recipientName: string;
  requestNumber: string;
  title: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  requestUrl: string;
}

/** NOT-001: tells the people who handle requests that one arrived through the web form. */
export function newRequestEmail(input: NewRequestEmailInput): OutgoingEmail {
  const headline = `New web request ${input.requestNumber} from ${input.customerName}`;
  const details = [
    `Request: ${input.title}`,
    `Email: ${input.customerEmail}`,
    ...(input.customerPhone ? [`Phone: ${input.customerPhone}`] : []),
  ];
  return {
    to: input.to,
    subject: headline,
    text: [
      `Hi ${input.recipientName},`,
      '',
      `${headline}.`,
      ...details,
      '',
      `Open the request: ${input.requestUrl}`,
      '',
      'You can turn these emails off under My notifications.',
    ].join('\n'),
    html: page(
      [
        `<p>Hi ${escapeHtml(input.recipientName)},</p>`,
        `<p><strong>${escapeHtml(headline)}</strong></p>`,
        `<p>${details.map(escapeHtml).join('<br>')}</p>`,
        button(input.requestUrl, 'Open request'),
        '<p style="color:#555">You can turn these emails off under My notifications.</p>',
      ].join('\n'),
    ),
  };
}

export interface QuoteApprovalEmailInput {
  to: string;
  organizationDisplayName: string;
  recipientName: string;
  requesterName: string;
  quoteNumber: string;
  title: string;
  total: string;
  quoteUrl: string;
}

/** PRD 5.2: asks someone who approves quotes to look at one before it goes to the customer. */
export function quoteApprovalEmail(input: QuoteApprovalEmailInput): OutgoingEmail {
  const headline = `${input.requesterName} asked you to approve quote ${input.quoteNumber} (${input.total})`;
  return {
    to: input.to,
    subject: `Approval needed: quote ${input.quoteNumber}, ${input.title}`,
    text: [
      `Hi ${input.recipientName},`,
      '',
      `${headline}: ${input.title}. It cannot be sent to the customer until someone approves it.`,
      '',
      `Open the quote: ${input.quoteUrl}`,
      '',
      'You can turn these emails off under My notifications.',
    ].join('\n'),
    html: page(
      [
        `<p>Hi ${escapeHtml(input.recipientName)},</p>`,
        `<p><strong>${escapeHtml(headline)}</strong>: ${escapeHtml(input.title)}. It cannot be sent to the customer until someone approves it.</p>`,
        button(input.quoteUrl, 'Open quote'),
        '<p style="color:#555">You can turn these emails off under My notifications.</p>',
      ].join('\n'),
    ),
  };
}

export interface CollaboratorCommentEmailInput {
  to: string;
  organizationDisplayName: string;
  recipientName: string;
  projectName: string;
  collaborationUrl: string;
}

/**
 * VIS-020: tells an outside collaborator that there are new comments on a shared project. The
 * comments themselves stay behind sign-in; the email only says where to look.
 */
export function collaboratorCommentEmail(input: CollaboratorCommentEmailInput): OutgoingEmail {
  const org = input.organizationDisplayName;
  return {
    to: input.to,
    subject: `New comments on ${input.projectName}`,
    text: [
      `Hi ${input.recipientName},`,
      '',
      `${org} commented on photos in ${input.projectName}, a project shared with you.`,
      '',
      `Sign in to read and reply: ${input.collaborationUrl}`,
      '',
      'You get at most one of these emails an hour. You can turn them off on the project page.',
    ].join('\n'),
    html: page(
      [
        `<p>Hi ${escapeHtml(input.recipientName)},</p>`,
        `<p>${escapeHtml(org)} commented on photos in <strong>${escapeHtml(input.projectName)}</strong>, a project shared with you.</p>`,
        button(input.collaborationUrl, 'Read comments'),
        '<p style="color:#555">You get at most one of these emails an hour. You can turn them off on the project page.</p>',
      ].join('\n'),
    ),
  };
}

export interface CollaboratorReplyEmailInput {
  to: string;
  organizationDisplayName: string;
  recipientName: string;
  collaboratorName: string;
  projectName: string;
  excerpt: string;
  projectUrl: string;
}

/** VIS-020: tells the team member who invited a collaborator that they commented. */
export function collaboratorReplyEmail(input: CollaboratorReplyEmailInput): OutgoingEmail {
  return {
    to: input.to,
    subject: `${input.collaboratorName} commented on ${input.projectName}`,
    text: [
      `Hi ${input.recipientName},`,
      '',
      `${input.collaboratorName}, who you invited to ${input.projectName}, wrote:`,
      '',
      input.excerpt,
      '',
      `Open the project: ${input.projectUrl}`,
      '',
      'You can turn these emails off under My notifications.',
    ].join('\n'),
    html: page(
      [
        `<p>Hi ${escapeHtml(input.recipientName)},</p>`,
        `<p>${escapeHtml(input.collaboratorName)}, who you invited to <strong>${escapeHtml(input.projectName)}</strong>, wrote:</p>`,
        `<blockquote style="margin:0 0 16px;padding-left:12px;border-left:3px solid #ccc;white-space:pre-line">${escapeHtml(input.excerpt)}</blockquote>`,
        button(input.projectUrl, 'Open project'),
        '<p style="color:#555">You can turn these emails off under My notifications.</p>',
      ].join('\n'),
    ),
  };
}
