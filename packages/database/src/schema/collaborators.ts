import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { citext, id, organizationId, timestamps } from './columns.js';
import { users } from './identity.js';
import { workProjects } from './projects.js';
import { organizations } from './tenancy.js';

/** Mirrors COLLABORATOR_CAPABILITIES in @fsm/domain. */
export const COLLABORATOR_CAPABILITY_VALUES = ['upload', 'comment'] as const;

/**
 * External project collaborators (VIS-020, PRD v1.1 C.5.8): an invitation to one project for one
 * email address, accepted by a signed-in user with that address. Rows are never deleted; removal
 * sets `revoked_at` and takes effect on the collaborator's next request.
 */
export const projectCollaborators = pgTable(
  'project_collaborators',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    projectId: uuid().notNull(),
    email: citext().notNull(),
    name: text().notNull(),
    capabilities: text().array().notNull(),
    /** SHA-256 of the invitation token; replaced on resend, cleared on acceptance. */
    tokenHash: text(),
    invitationExpiresAt: timestamp({ withTimezone: true }).notNull(),
    invitedByUserId: uuid()
      .notNull()
      .references(() => users.id),
    userId: uuid().references(() => users.id),
    acceptedAt: timestamp({ withTimezone: true }),
    /** Optional end of access for an accepted collaborator. */
    accessExpiresAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
    revokedByUserId: uuid().references(() => users.id),
    lastAccessAt: timestamp({ withTimezone: true }),
    /** The collaborator's own choice to get an email when the team comments (VIS-020). */
    commentEmails: boolean().notNull().default(true),
    /** When the last "new comments" email was queued; at most one an hour per collaborator. */
    lastCommentEmailAt: timestamp({ withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    unique('project_collaborators_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'project_collaborators_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [workProjects.organizationId, workProjects.id],
    }),
    uniqueIndex('project_collaborators_live_email_unique')
      .on(t.projectId, t.email)
      .where(sql`${t.revokedAt} is null`),
    uniqueIndex('project_collaborators_token_unique')
      .on(t.tokenHash)
      .where(sql`${t.tokenHash} is not null`),
    index('project_collaborators_user_idx')
      .on(t.userId)
      .where(sql`${t.revokedAt} is null`),
    check(
      'project_collaborators_capabilities_check',
      sql`${t.capabilities} <@ array['upload', 'comment']::text[]`,
    ),
    check(
      'project_collaborators_accepted_check',
      sql`(${t.acceptedAt} is null) = (${t.userId} is null)`,
    ),
  ],
);
