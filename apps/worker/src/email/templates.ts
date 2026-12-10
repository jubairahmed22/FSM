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
  hasPasscode: boolean;
  viewUrl: string;
}

/** VIS-019: a link to a shared report or photo gallery. The passcode is never emailed. */
export function shareEmail(input: ShareEmailInput): OutgoingEmail {
  const org = escapeHtml(input.organizationDisplayName);
  const url = escapeHtml(input.viewUrl);
  const what = input.kind === 'report' ? 'a report' : 'photos';
  const until = new Date(input.expiresAt).toISOString().slice(0, 10);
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
