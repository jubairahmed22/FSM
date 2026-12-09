/** Shared class names for links and buttons styled as buttons. */
export const primaryButton =
  'inline-flex h-10 items-center justify-center gap-2 rounded-md bg-brand px-4 font-medium text-brand-contrast hover:bg-brand-hover disabled:opacity-60';
export const secondaryButton =
  'inline-flex h-10 items-center justify-center gap-2 rounded-md border border-border-strong bg-surface px-4 font-medium hover:bg-surface-muted disabled:opacity-60';
export const filterControl =
  'h-10 rounded-md border border-border-strong bg-surface px-2 text-body font-normal';
export const textLink = 'text-label font-medium text-brand underline';

/**
 * Formats a decimal string as money without converting through binary floating point.
 * `unitPrice` keeps up to 6 decimals, since unit prices may be below one minor unit (C-11).
 */
export function formatMoney(
  amount: string,
  currency: string,
  locale: string,
  options: { unitPrice?: boolean } = {},
): string {
  try {
    // Intl accepts exact decimal strings (ES2023 Intl.NumberFormat v3).
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      ...(options.unitPrice ? { maximumFractionDigits: 6 } : {}),
    }).format(amount as unknown as number);
  } catch {
    return `${amount} ${currency}`;
  }
}
