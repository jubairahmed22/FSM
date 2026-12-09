/** A deliberate, client-safe error. `code` is stable and documented; `detail` is user-facing. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail?: string,
    /** Extra documented members of the problem body, e.g. `duplicates` (RFC 9457 extensions). */
    readonly extensions?: Record<string, unknown>,
  ) {
    super(detail ?? code);
    this.name = 'ApiError';
  }
}

export interface FieldIssue {
  path: string;
  code: string;
  message: string;
}

/** Input failed its route contract (HTTP 422, PRD 9.3). */
export class RequestValidationError extends Error {
  constructor(readonly issues: FieldIssue[]) {
    super('Request validation failed');
    this.name = 'RequestValidationError';
  }
}

/** pg / drizzle error inspection helpers. */
export function pgErrorOf(error: unknown): { code?: string; constraint?: string } | undefined {
  const candidates = [error, (error as { cause?: unknown })?.cause];
  for (const candidate of candidates) {
    if (candidate && typeof candidate === 'object' && 'code' in candidate) {
      return candidate as { code?: string; constraint?: string };
    }
  }
  return undefined;
}
