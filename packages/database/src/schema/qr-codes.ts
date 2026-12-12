import { sql } from 'drizzle-orm';
import { index, pgTable, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { id, organizationId, timestamps } from './columns.js';
import { users } from './identity.js';
import { workProjects } from './projects.js';
import { organizations } from './tenancy.js';

/**
 * VIS-026: a printable QR code for a project. The code carries a random token, not the project
 * id, so it can be replaced or turned off: a revoked token stops resolving. The token is not a
 * credential — scanning it still needs a signed-in member who can see the project — so it is
 * stored as is, which lets the label be printed again. At most one live code per project.
 */
export const projectQrCodes = pgTable(
  'project_qr_codes',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    projectId: uuid()
      .notNull()
      .references(() => workProjects.id),
    token: text().notNull(),
    createdByUserId: uuid().references(() => users.id),
    revokedAt: timestamp({ withTimezone: true }),
    revokedByUserId: uuid().references(() => users.id),
    ...timestamps(),
  },
  (t) => [
    unique('project_qr_codes_token_unique').on(t.token),
    uniqueIndex('project_qr_codes_live_unique')
      .on(t.projectId)
      .where(sql`${t.revokedAt} is null`),
    index('project_qr_codes_org_project_idx').on(t.organizationId, t.projectId),
  ],
);
