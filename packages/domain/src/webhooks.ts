/**
 * Outbound webhooks (VIS-032, PRD §9.4). An organization subscribes HTTPS endpoints to business
 * events. Each event is delivered at least once with a stable event id, so a consumer that keeps
 * the ids it has processed never applies the same change twice.
 */

/** Events an endpoint may subscribe to. Each is raised by the audited action of the same name. */
export const WEBHOOK_EVENT_TYPES = [
  'customer.created',
  'request.created',
  'quote.sent',
  'quote.approved',
  'quote.changes_requested',
  'quote.declined',
  'job.created',
  'job.completed',
  'visit.completed',
  'invoice.issued',
  'invoice.voided',
  'payment.recorded',
  'payment.refunded',
  'report.approved',
  'report.signed',
] as const;
export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number];

export const WEBHOOK_EVENT_LABELS: Record<WebhookEventType, string> = {
  'customer.created': 'Customer created',
  'request.created': 'Request received',
  'quote.sent': 'Quote sent',
  'quote.approved': 'Quote approved by the customer',
  'quote.changes_requested': 'Customer asked for quote changes',
  'quote.declined': 'Quote declined by the customer',
  'job.created': 'Job created',
  'job.completed': 'Job completed',
  'visit.completed': 'Visit completed',
  'invoice.issued': 'Invoice issued',
  'invoice.voided': 'Invoice voided',
  'payment.recorded': 'Payment recorded',
  'payment.refunded': 'Payment refunded',
  'report.approved': 'Report approved',
  'report.signed': 'Report signed',
};

/** Sent only by "Send test event"; never subscribable. */
export const WEBHOOK_TEST_EVENT = 'webhook.test';

/** Envelope version; bump when the body shape changes incompatibly. */
export const WEBHOOK_SCHEMA_VERSION = 1;

export const WEBHOOK_DELIVERY_STATUSES = ['pending', 'succeeded', 'failed'] as const;
export type WebhookDeliveryStatus = (typeof WEBHOOK_DELIVERY_STATUSES)[number];

/** Attempts before a delivery is marked failed (about a day with the schedule below). */
export const WEBHOOK_MAX_ATTEMPTS = 8;

/** A rotated-out secret keeps signing alongside the new one for this long. */
export const WEBHOOK_SECRET_OVERLAP_HOURS = 24;

/** Requests older than this should be rejected by consumers (replay protection). */
export const WEBHOOK_TOLERANCE_SECONDS = 300;

export const WEBHOOK_SIGNATURE_HEADER = 'FSM-Signature';

/**
 * Delay before retry `attempt` (1-based count of attempts made so far): exponential from 30
 * seconds, capped at six hours, with ±20% jitter so endpoints coming back up are not stampeded.
 */
export function webhookRetryDelayMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(6 * 60 * 60 * 1000, 30_000 * 4 ** Math.max(0, attempt - 1));
  return Math.round(base * (0.8 + 0.4 * random()));
}

/** A 2xx answer is success; anything else (or no answer) is retried. */
export const isWebhookSuccess = (status: number | null) =>
  status !== null && status >= 200 && status < 300;

const PRIVATE_V4 = [
  /^0\./,
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
];

/** True for loopback, private, link-local and unspecified addresses (v4 and common v6 forms). */
export function isPrivateAddress(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) return PRIVATE_V4.some((re) => re.test(h));
  if (h.includes(':')) {
    if (h === '::' || h === '::1') return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(h);
    if (mapped) return isPrivateAddress(mapped[1]!);
    return /^(fc|fd|fe8|fe9|fea|feb)/.test(h);
  }
  return false;
}

interface ParsedUrl {
  protocol: string;
  username: string;
  password: string;
  hostname: string;
}
/** WHATWG URL, available in every runtime this package targets (not in its type libs). */
const UrlParser = (globalThis as unknown as { URL: new (value: string) => ParsedUrl }).URL;

export type WebhookUrlProblem =
  'invalid' | 'https_required' | 'credentials_not_allowed' | 'private_address';

/**
 * Checks an endpoint URL before it is saved. Production requires HTTPS to a public host;
 * development and tests may use plain HTTP and localhost (`allowInsecure`).
 */
export function webhookUrlProblem(
  value: string,
  options: { allowInsecure: boolean },
): WebhookUrlProblem | null {
  let url: ParsedUrl;
  try {
    url = new UrlParser(value);
  } catch {
    return 'invalid';
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'invalid';
  if (url.username || url.password) return 'credentials_not_allowed';
  if (options.allowInsecure) return null;
  if (url.protocol !== 'https:') return 'https_required';
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || isPrivateAddress(host)) {
    return 'private_address';
  }
  return null;
}

export const WEBHOOK_URL_PROBLEM_MESSAGES: Record<WebhookUrlProblem, string> = {
  invalid: 'Enter a full http(s) URL.',
  https_required: 'Webhook URLs must use HTTPS.',
  credentials_not_allowed: 'Put credentials in your endpoint, not in the URL.',
  private_address: 'Webhook URLs must point to a public address.',
};
