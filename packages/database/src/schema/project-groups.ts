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

/**
 * VIS-014 / C.7: a board is a workflow view the business defines, e.g. "Sales pipeline" with
 * columns Lead → Quoted → Won. A project sits in at most one column per board and can be on many
 * boards; cards reference projects and never copy them.
 */
export const projectBoards = pgTable(
  'project_boards',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    name: text().notNull(),
    createdByUserId: uuid().references(() => users.id),
    archivedAt: timestamp({ withTimezone: true }),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('project_boards_org_id_unique').on(t.organizationId, t.id),
    uniqueIndex('project_boards_live_name_unique')
      .on(t.organizationId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
  ],
);

/** Ordered columns of a board; a column with cards cannot be removed. */
export const projectBoardColumns = pgTable(
  'project_board_columns',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    boardId: uuid().notNull(),
    name: text().notNull(),
    position: integer().notNull(),
    ...timestamps(),
  },
  (t) => [
    unique('project_board_columns_org_id_unique').on(t.organizationId, t.id),
    unique('project_board_columns_board_id_unique').on(t.organizationId, t.boardId, t.id),
    foreignKey({
      name: 'project_board_columns_board_fk',
      columns: [t.organizationId, t.boardId],
      foreignColumns: [projectBoards.organizationId, projectBoards.id],
    }),
    index('project_board_columns_board_idx').on(t.organizationId, t.boardId, t.position),
  ],
);

/** Where a project sits on a board; moving it updates the row, removing it deletes the row. */
export const projectBoardCards = pgTable(
  'project_board_cards',
  {
    organizationId: organizationId().references(() => organizations.id),
    boardId: uuid().notNull(),
    projectId: uuid().notNull(),
    columnId: uuid().notNull(),
    position: integer().notNull(),
    addedByUserId: uuid().references(() => users.id),
    ...timestamps(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.boardId, t.projectId] }),
    foreignKey({
      name: 'project_board_cards_column_fk',
      columns: [t.organizationId, t.boardId, t.columnId],
      foreignColumns: [
        projectBoardColumns.organizationId,
        projectBoardColumns.boardId,
        projectBoardColumns.id,
      ],
    }),
    foreignKey({
      name: 'project_board_cards_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [workProjects.organizationId, workProjects.id],
    }),
    index('project_board_cards_column_idx').on(t.organizationId, t.columnId, t.position),
    index('project_board_cards_project_idx').on(t.organizationId, t.projectId),
  ],
);
