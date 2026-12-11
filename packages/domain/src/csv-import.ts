/**
 * CSV reading for onboarding imports (PRD 19.3). RFC 4180: comma separated, fields may be quoted,
 * "" inside quotes is a literal quote, quoted fields may hold commas and line breaks. A leading
 * byte-order mark is dropped and blank lines are skipped. Spreadsheet apps write exactly this.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;

  const endRow = () => {
    row.push(field);
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
    field = '';
  };

  for (; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"' && field === '') {
      quoted = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) endRow();
  return rows;
}

/** Quotes a value for CSV output when it needs it. */
export function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

const normalize = (header: string) => header.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Common spreadsheet headings for each customer import field, so most files map themselves.
 * Keys are the template's column names; matching ignores case, spaces and punctuation.
 */
const CUSTOMER_FIELD_ALIASES: Record<string, string[]> = {
  customerType: ['customertype', 'type', 'clienttype', 'kind'],
  firstName: ['firstname', 'first', 'givenname', 'forename'],
  lastName: ['lastname', 'last', 'surname', 'familyname'],
  companyName: [
    'companyname',
    'company',
    'business',
    'businessname',
    'organization',
    'organisation',
  ],
  email: ['email', 'emailaddress', 'mail', 'primaryemail'],
  phone: ['phone', 'phonenumber', 'telephone', 'tel', 'mobile', 'cell', 'primaryphone'],
  tags: ['tags', 'tag', 'labels'],
  internalNotes: ['internalnotes', 'notes', 'note', 'comments'],
  serviceEmails: ['serviceemails', 'emailconsent', 'reminders', 'optin'],
  locationName: ['locationname', 'sitename', 'propertyname'],
  line1: ['line1', 'address', 'address1', 'addressline1', 'street', 'streetaddress'],
  line2: ['line2', 'address2', 'addressline2', 'unit', 'suite', 'apartment'],
  city: ['city', 'town', 'locality'],
  region: ['region', 'state', 'county', 'province'],
  postalCode: ['postalcode', 'postcode', 'zip', 'zipcode'],
  countryCode: ['countrycode', 'country'],
  accessInstructions: ['accessinstructions', 'access', 'gatecode', 'directions'],
};

/**
 * Suggests a template field for each CSV heading. A field is suggested at most once (first
 * heading wins); headings that match nothing map to null and are ignored unless the user picks.
 */
export function guessCustomerImportMapping(headers: string[]): (string | null)[] {
  const byAlias = new Map<string, string>();
  for (const [field, aliases] of Object.entries(CUSTOMER_FIELD_ALIASES)) {
    for (const alias of aliases) byAlias.set(alias, field);
  }
  const used = new Set<string>();
  return headers.map((header) => {
    const field = byAlias.get(normalize(header));
    if (!field || used.has(field)) return null;
    used.add(field);
    return field;
  });
}
