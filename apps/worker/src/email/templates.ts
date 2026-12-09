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
