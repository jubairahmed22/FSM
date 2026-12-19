/**
 * VIS-029 / C.5.9: showcases are curated, public pages of completed-job photos. Only approved
 * items of a showcase with recorded customer consent are ever shown, and location is hidden
 * unless the business chooses to show the town.
 */

export const SHOWCASE_STATUSES = ['draft', 'published'] as const;
export type ShowcaseStatus = (typeof SHOWCASE_STATUSES)[number];

/** What the public page says about where the work was done; never the street address. */
export const SHOWCASE_LOCATION_DISPLAYS = ['hidden', 'city'] as const;
export type ShowcaseLocationDisplay = (typeof SHOWCASE_LOCATION_DISPLAYS)[number];

export const SHOWCASE_CONSENT_STATUSES = [
  'not_recorded',
  'granted',
  'declined',
  'withdrawn',
] as const;
export type ShowcaseConsentStatus = (typeof SHOWCASE_CONSENT_STATUSES)[number];

export const SHOWCASE_CONSENT_METHODS = ['written', 'email', 'verbal', 'portal'] as const;
export type ShowcaseConsentMethod = (typeof SHOWCASE_CONSENT_METHODS)[number];

export const SHOWCASE_CONSENT_LABELS: Record<ShowcaseConsentStatus, string> = {
  not_recorded: 'Not recorded',
  granted: 'Granted',
  declined: 'Declined',
  withdrawn: 'Withdrawn',
};

export const SHOWCASE_TITLE_MAX = 120;
export const SHOWCASE_DESCRIPTION_MAX = 2000;
export const SHOWCASE_CATEGORY_MAX = 60;
export const SHOWCASE_CAPTION_MAX = 300;
export const SHOWCASE_CONSENT_NOTE_MAX = 500;
export const SHOWCASE_MAX_ITEMS = 40;

export type ShowcasePublishRefusal =
  'archived' | 'no_consent' | 'job_not_completed' | 'no_approved_items' | 'item_not_ready';

/**
 * Why a showcase cannot be published, or null when it can. A job's showcase waits for the job
 * to be completed; a standalone project's needs no job. Unapproved items never block publishing
 * because they are never shown.
 */
export function showcasePublishRefusal(s: {
  archived: boolean;
  consent: ShowcaseConsentStatus;
  jobStatus: string | null;
  approvedItems: number;
  approvedItemsNotReady: number;
}): ShowcasePublishRefusal | null {
  if (s.archived) return 'archived';
  if (s.consent !== 'granted') return 'no_consent';
  if (s.jobStatus !== null && s.jobStatus !== 'completed') return 'job_not_completed';
  if (s.approvedItems === 0) return 'no_approved_items';
  if (s.approvedItemsNotReady > 0) return 'item_not_ready';
  return null;
}

export const SHOWCASE_REFUSAL_MESSAGES: Record<ShowcasePublishRefusal, string> = {
  archived: 'Restore this showcase before publishing it.',
  no_consent: 'Record the customer’s consent before publishing.',
  job_not_completed: 'Showcases are published once the job is completed.',
  no_approved_items: 'Approve at least one photo before publishing.',
  item_not_ready:
    'An approved photo is archived or its blurred copy is not ready. Remove it or wait a moment.',
};

/** The public place line: the town and region at most, never anything more precise. */
export function showcasePlace(
  display: ShowcaseLocationDisplay,
  location: { city: string | null; region: string | null } | null,
): string | null {
  if (display !== 'city' || !location) return null;
  const parts = [location.city, location.region].filter((p): p is string => Boolean(p?.trim()));
  return parts.length ? parts.join(', ') : null;
}

// ---- Portfolio (VIS-029) -----------------------------------------------------------------------

export const PORTFOLIO_HEADLINE_MAX = 120;
export const PORTFOLIO_INTRO_MAX = 1000;
export const PORTFOLIO_EMBED_ORIGINS_MAX = 10;
/** The newest published showcases a portfolio lists. */
export const PORTFOLIO_MAX_SHOWCASES = 60;

/**
 * A site allowed to frame the embeddable gallery, as a bare origin (`https://example.com`), or
 * null when the input is not one. Only https is accepted, except `http://localhost` for trying
 * an embed on one's own computer. Paths, queries, credentials and wildcards are refused because
 * the value goes into a `frame-ancestors` policy, where they would mean something else.
 */
export function normalizeEmbedOrigin(input: string): string | null {
  const raw = input.trim().replace(/\/+$/, '').toLowerCase();
  const m = /^(https?):\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)*)(?::(\d{1,5}))?$/.exec(raw);
  if (!m) return null;
  const [, scheme, host, port] = m as unknown as [string, string, string, string | undefined];
  const local = host === 'localhost' || host === '127.0.0.1';
  if (scheme !== 'https' && !(scheme === 'http' && local)) return null;
  if (!local && !host.includes('.')) return null;
  if (host.split('.').some((label) => label.startsWith('-') || label.endsWith('-'))) return null;
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65535)) return null;
  const defaultPort =
    (scheme === 'https' && port === '443') || (scheme === 'http' && port === '80');
  return `${scheme}://${host}${port && !defaultPort ? `:${port}` : ''}`;
}
