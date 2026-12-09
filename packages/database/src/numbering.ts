import { and, eq, sql } from 'drizzle-orm';
import type { DbExecutor } from './client.js';
import { documentSequences, type DocumentType } from './schema/numbering.js';

export const DEFAULT_PREFIXES: Record<DocumentType, string> = {
  request: 'REQ-',
  quote: 'Q-',
  job: 'J-',
  invoice: 'INV-',
};

export function formatDocumentNumber(prefix: string, value: number, padding: number): string {
  return `${prefix}${String(value).padStart(padding, '0')}`;
}

/**
 * Allocates the next number for a document type. Must run inside the transaction that creates
 * the document (with tenant context set): the row lock serialises concurrent allocations, and a
 * rollback returns the number.
 */
export async function allocateDocumentNumber(
  tx: DbExecutor,
  organizationId: string,
  documentType: DocumentType,
): Promise<string> {
  const [row] = await tx
    .update(documentSequences)
    .set({ nextValue: sql`${documentSequences.nextValue} + 1` })
    .where(
      and(
        eq(documentSequences.organizationId, organizationId),
        eq(documentSequences.documentType, documentType),
      ),
    )
    .returning({
      value: sql<number>`${documentSequences.nextValue} - 1`,
      prefix: documentSequences.prefix,
      padding: documentSequences.padding,
    });
  if (!row) throw new Error(`No ${documentType} sequence for organization ${organizationId}`);
  return formatDocumentNumber(row.prefix, Number(row.value), row.padding);
}
