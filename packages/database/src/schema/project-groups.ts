import { sql } from 'drizzle-orm';
import {
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { id, organizationId, timestamps } from './columns.js';
import { users } from './identity.js';
import { workProjects } from './projects.js';
import { organizations } from './tenancy.js';

/**
 * VIS-014 / C.7: a named collection of projects, e.g. the phases of a large contract or every
 * unit of a development. A group references its projects; it never copies them or their jobs.
 * Groups are archived, not deleted; names are unique among live groups.
 */
export const projectGroups = pgTable(
  'project_groups',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    name: text().notNull(),
    description: text().notNull().default(''),
    createdByUserId: uuid().references(() => users.id),
    archivedAt: timestamp({ withTimezone: true }),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('project_groups_org_id_unique').on(t.organizationId, t.id),
    uniqueIndex('project_groups_live_name_unique')
      .on(t.organizationId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
  ],
);

/** Membership rows; removing a project from a group deletes its row (audited on the project). */
export const projectGroupMembers = pgTable(
  'project_group_members',
  {
    organizationId: organizationId().references(() => organizations.id),
    groupId: uuid().notNull(),
    projectId: uuid().notNull(),
    addedByUserId: uuid().references(() => users.id),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.groupId, t.projectId] }),
    foreignKey({
      name: 'project_group_members_group_fk',
      columns: [t.organizationId, t.groupId],
      foreignColumns: [projectGroups.organizationId, projectGroups.id],
    }),
    foreignKey({
      name: 'project_group_members_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [workProjects.organizationId, workProjects.id],
    }),
    index('project_group_members_project_idx').on(t.organizationId, t.projectId),
  ],
);
