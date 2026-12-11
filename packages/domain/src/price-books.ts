/**
 * Price books (CAT-005). A book can be limited to a branch, a customer segment (a customer tag)
 * and an effective date range. Selection is deterministic: the applicable books are ranked
 * most specific first (segment and branch, then segment, then branch, then neither), then the
 * latest effective-from date, then name and id. Each catalog item takes its price from the
 * first ranked book that lists it, else the catalog's own price.
 */

export interface PriceBookRule {
  id: string;
  name: string;
  status: 'active' | 'archived';
  branchId: string | null;
  customerTag: string | null;
  /** "YYYY-MM-DD", inclusive; null means no limit. */
  effectiveFrom: string | null;
  effectiveTo: string | null;
}

export interface PriceContext {
  branchId: string;
  customerTags: readonly string[];
  /** Local date the price applies on, "YYYY-MM-DD". */
  date: string;
}

const norm = (s: string) => s.trim().toLocaleLowerCase('en');

export function isPriceBookApplicable(book: PriceBookRule, ctx: PriceContext): boolean {
  if (book.status !== 'active') return false;
  if (book.branchId !== null && book.branchId !== ctx.branchId) return false;
  if (book.customerTag !== null) {
    const tag = norm(book.customerTag);
    if (!ctx.customerTags.some((t) => norm(t) === tag)) return false;
  }
  if (book.effectiveFrom !== null && ctx.date < book.effectiveFrom) return false;
  if (book.effectiveTo !== null && ctx.date > book.effectiveTo) return false;
  return true;
}

const specificity = (b: PriceBookRule) => (b.customerTag ? 2 : 0) + (b.branchId ? 1 : 0);

/** Applicable books, best first. */
export function rankPriceBooks<T extends PriceBookRule>(
  books: readonly T[],
  ctx: PriceContext,
): T[] {
  return books
    .filter((b) => isPriceBookApplicable(b, ctx))
    .sort(
      (a, b) =>
        specificity(b) - specificity(a) ||
        (b.effectiveFrom ?? '').localeCompare(a.effectiveFrom ?? '') ||
        a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id),
    );
}

export interface ResolvedPrice {
  catalogItemId: string;
  unitPrice: string;
  /** The book the price came from; null for the catalog's own price. */
  priceBook: { id: string; name: string } | null;
}

/**
 * The price of each catalog item in this context.
 * `entries` maps a book id to its item prices (catalog item id → decimal string).
 */
export function resolvePrices<T extends PriceBookRule>(
  items: readonly { id: string; unitPrice: string }[],
  books: readonly T[],
  entries: ReadonlyMap<string, ReadonlyMap<string, string>>,
  ctx: PriceContext,
): ResolvedPrice[] {
  const ranked = rankPriceBooks(books, ctx);
  return items.map((item) => {
    for (const book of ranked) {
      const price = entries.get(book.id)?.get(item.id);
      if (price !== undefined) {
        return {
          catalogItemId: item.id,
          unitPrice: price,
          priceBook: { id: book.id, name: book.name },
        };
      }
    }
    return { catalogItemId: item.id, unitPrice: item.unitPrice, priceBook: null };
  });
}
