/** Pure CRM rules shared by the service and its unit tests. */

export function displayNameOf(v: {
  customerType: 'individual' | 'business';
  firstName?: string | null;
  lastName?: string | null;
  companyName?: string | null;
}): string {
  return v.customerType === 'business'
    ? (v.companyName ?? '').trim()
    : [v.firstName, v.lastName].filter(Boolean).join(' ').trim();
}

/** Digits only, so "+1 (555) 010-2000" and "15550102000" match. Null when too short to compare. */
export function phoneDigitsOf(phone: string | null | undefined): string | null {
  const digits = (phone ?? '').replace(/\D/g, '');
  return digits.length >= 5 ? digits : null;
}

/** Escapes LIKE wildcards so user input matches literally. */
export function likeEscape(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

/**
 * CSV cell. Quotes when needed, and neutralises spreadsheet formulas (CSV injection, OWASP):
 * a cell starting with = + - @ tab or CR is prefixed with an apostrophe.
 */
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export interface ListCursor {
  /** Sort key of the last row: display name or created_at ISO string. */
  k: string;
  id: string;
}

export function encodeCursor(cursor: ListCursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

export function decodeCursor(value: string): ListCursor | null {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as unknown;
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof (parsed as ListCursor).k === 'string' &&
      typeof (parsed as ListCursor).id === 'string' &&
      /^[0-9a-f-]{36}$/i.test((parsed as ListCursor).id)
    ) {
      return parsed as ListCursor;
    }
  } catch {
    // fall through
  }
  return null;
}
