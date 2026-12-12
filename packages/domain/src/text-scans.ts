/**
 * VIS-008: text read from a photo (a rating plate, a label, a document). The reading is only a
 * suggestion: people correct the text, and a value reaches an equipment record only when someone
 * confirms it.
 */
export const TEXT_SCAN_STATUSES = ['pending', 'ready', 'failed'] as const;
export type TextScanStatus = (typeof TEXT_SCAN_STATUSES)[number];

/** Equipment fields a scanned value can fill. */
export const TEXT_SCAN_FIELDS = ['model', 'serialNumber'] as const;
export type TextScanField = (typeof TEXT_SCAN_FIELDS)[number];

export const TEXT_SCAN_FIELD_LABELS: Record<TextScanField, string> = {
  model: 'Model',
  serialNumber: 'Serial number',
};

/** Longest text kept for one photo; longer readings are cut. */
export const TEXT_SCAN_MAX_LENGTH = 5000;
/** Equipment model and serial number columns hold at most this many characters. */
export const TEXT_SCAN_VALUE_MAX = 100;

export interface TextScanCandidate {
  field: TextScanField;
  value: string;
}

// A label word, then an optional "no", "number" or "#", then separators, then the value.
const PATTERNS: { field: TextScanField; label: RegExp }[] = [
  {
    field: 'serialNumber',
    label: /\b(?:S\s?\/\s?N|SER(?:IAL)?(?:\s*(?:NO|NUMBER|NUM|#))?)/gi,
  },
  {
    field: 'model',
    label: /\b(?:M\s?\/\s?N|MOD(?:EL)?(?:\s*(?:NO|NUMBER|NUM|#))?)/gi,
  },
];
const VALUE = /^\s*[:.#=-]{0,3}\s*([A-Z0-9][A-Z0-9\-/.]*[A-Z0-9]|[A-Z0-9])/i;

/**
 * Model and serial number values a text appears to name, in the order found, without repeats.
 * A value must hold at least one digit, so words that follow a label ("Model Year") are skipped.
 */
export function textScanCandidates(text: string): TextScanCandidate[] {
  const found: TextScanCandidate[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    for (const { field, label } of PATTERNS) {
      label.lastIndex = 0;
      for (let m = label.exec(line); m; m = label.exec(line)) {
        const rest = line.slice(m.index + m[0].length);
        // "Serial" must not run on into a longer word ("Serialized").
        if (/^[A-Z]/i.test(rest)) continue;
        const value = VALUE.exec(rest)?.[1];
        if (!value || !/\d/.test(value) || value.length > TEXT_SCAN_VALUE_MAX) continue;
        const key = `${field}:${value.toUpperCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        found.push({ field, value });
      }
    }
  }
  return found;
}

/** Text as stored: trimmed lines, no runs of blank lines, cut to the maximum. */
export function normalizeScanText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, TEXT_SCAN_MAX_LENGTH);
}
