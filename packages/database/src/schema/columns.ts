import { customType, timestamp, uuid } from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';

/** Case-insensitive text (requires the citext extension, created in migration 0000). */
export const citext = customType<{ data: string }>({
  dataType: () => 'citext',
});

/** Opaque, time-ordered primary key generated in the application (PRD 8.2). */
export const id = () =>
  uuid()
    .primaryKey()
    .$defaultFn(() => uuidv7());

/** Tenant scope column. Every tenant-owned table has one (PRD 11.2). */
export const organizationId = () => uuid().notNull();

/** Timestamps are stored in UTC; updated_at is maintained by a database trigger. */
export const timestamps = () => ({
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});
