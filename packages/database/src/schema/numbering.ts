import { sql } from 'drizzle-orm';
import { check, integer, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { timestamps } from './columns.js';
import { organizations } from './tenancy.js';

export const DOCUMENT_TYPES = ['request', 'quote', 'job', 'invoice'] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

/**
 * Human-readable document numbers per organization and type (PRD 8.2, CFG-001), e.g. INV-0042.
 * Numbers are allocated by incrementing `next_value` under a row lock inside the document's own
 * transaction, so a rolled-back document does not consume a number.
 */
export const documentSequences = pgTable(
  'document_sequences',
  {
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id),
    documentType: text({ enum: DOCUMENT_TYPES }).notNull(),
    prefix: text().notNull(),
    nextValue: integer().notNull().default(1),
    /** Minimum digits; the number grows past it, e.g. 4 → 0042, 12345. */
    padding: integer().notNull().default(4),
    ...timestamps(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.documentType] }),
    check(
      'document_sequences_type_check',
      sql`${t.documentType} in ('request', 'quote', 'job', 'invoice')`,
    ),
    check('document_sequences_prefix_check', sql`${t.prefix} ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,11}$'`),
    check('document_sequences_next_check', sql`${t.nextValue} >= 1`),
    check('document_sequences_padding_check', sql`${t.padding} between 1 and 10`),
  ],
);
