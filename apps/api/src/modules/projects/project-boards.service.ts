import { Inject, Injectable } from '@nestjs/common';
import type {
  CreateProjectBoardInput,
  PlaceBoardCardInput,
  ProjectBoard,
  ProjectBoardSummary,
  ProjectGroupListQuery,
  UpdateProjectBoardInput,
} from '@fsm/contracts';
import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  isNull,
  projectBoardCards,
  projectBoardColumns,
  projectBoards,
  recordAuditEvent,
  sql,
  workProjects,
  type Transaction,
} from '@fsm/database';
import { ApiError, pgErrorOf } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { ProjectsService, type ProjectRow } from './projects.service.js';

const boardNotFound = () => new ApiError(404, 'board_not_found', 'Project board not found.');
const columnNotFound = () =>
  new ApiError(404, 'column_not_found', 'That column is not on this board. Reload the board.');
const nameTaken = () =>
  new ApiError(409, 'board_name_taken', 'Another board already has this name.');
const conflict = () =>
  new ApiError(
    409,
    'edit_conflict',
    'Someone else changed this board while you were editing. Reload to see their changes.',
  );
const boardArchived = () =>
  new ApiError(409, 'board_archived', 'Restore the board before changing its cards.');

type BoardRow = typeof projectBoards.$inferSelect;
type ColumnRow = typeof projectBoardColumns.$inferSelect;

/** VIS-014: business-defined boards whose columns projects are moved between. */
@Injectable()
export class ProjectBoardsService {
  constructor(@Inject(ProjectsService) private readonly projects: ProjectsService) {}

  private audit(
    tx: Transaction,
    tenant: TenantContext,
    action: string,
    entity: { type: 'project' | 'project_board'; id: string },
    metadata: Record<string, unknown>,
  ) {
    return recordAuditEvent(tx, {
      organizationId: tenant.organizationId,
      actor: { type: 'user', userId: tenant.userId },
      action,
      entityType: entity.type,
      entityId: entity.id,
      request: currentRequestContext(),
      metadata,
    });
  }

  private columnsOf(tx: Transaction, org: string, boardIds: string[]) {
    return boardIds.length === 0
      ? Promise.resolve([] as ColumnRow[])
      : tx
          .select()
          .from(projectBoardColumns)
          .where(
            and(
              eq(projectBoardColumns.organizationId, org),
              inArray(projectBoardColumns.boardId, boardIds),
            ),
          )
          .orderBy(asc(projectBoardColumns.position), asc(projectBoardColumns.id));
  }

  /** Cards on the given boards whose projects the caller may see, in column order. */
  private visibleCards(tx: Transaction, tenant: TenantContext, boardIds: string[]) {
    if (boardIds.length === 0) return Promise.resolve([]);
    return tx
      .select({
        boardId: projectBoardCards.boardId,
        columnId: projectBoardCards.columnId,
        projectId: projectBoardCards.projectId,
        position: projectBoardCards.position,
      })
      .from(projectBoardCards)
      .innerJoin(
        workProjects,
        and(
          eq(workProjects.organizationId, projectBoardCards.organizationId),
          eq(workProjects.id, projectBoardCards.projectId),
        ),
      )
      .where(
        and(
          eq(projectBoardCards.organizationId, tenant.organizationId),
          inArray(projectBoardCards.boardId, boardIds),
          this.projects.visibility(tenant),
        ),
      )
      .orderBy(asc(projectBoardCards.position), asc(projectBoardCards.projectId));
  }

  private summarize(
    board: BoardRow,
    columns: ColumnRow[],
    cards: { boardId: string; columnId: string }[],
  ): ProjectBoardSummary {
    return {
      id: board.id,
      name: board.name,
      columns: columns
        .filter((c) => c.boardId === board.id)
        .map((c) => ({
          id: c.id,
          name: c.name,
          count: cards.filter((k) => k.columnId === c.id).length,
        })),
      archivedAt: board.archivedAt?.toISOString() ?? null,
      version: board.version,
      createdAt: board.createdAt.toISOString(),
    };
  }

  private async load(tx: Transaction, tenant: TenantContext, id: string): Promise<ProjectBoard> {
    const org = tenant.organizationId;
    const [board] = await tx
      .select()
      .from(projectBoards)
      .where(and(eq(projectBoards.organizationId, org), eq(projectBoards.id, id)));
    if (!board) throw boardNotFound();
    const [columns, cards] = await Promise.all([
      this.columnsOf(tx, org, [id]),
      this.visibleCards(tx, tenant, [id]),
    ]);
    const rows =
      cards.length > 0
        ? ((await this.projects.selectProjects(tx).where(
            and(
              eq(workProjects.organizationId, org),
              inArray(
                workProjects.id,
                cards.map((c) => c.projectId),
              ),
            ),
          )) as ProjectRow[])
        : [];
    const byId = new Map(rows.map((r) => [r.project.id, r]));
    return {
      ...this.summarize(board, columns, cards),
      cards: await Promise.all(
        cards
          .filter((c) => byId.has(c.projectId))
          .map(async (c) => ({
            columnId: c.columnId,
            position: c.position,
            project: await this.projects.summary(byId.get(c.projectId)!),
          })),
      ),
    };
  }

  private async locked(tx: Transaction, tenant: TenantContext, id: string) {
    const [row] = await tx
      .select()
      .from(projectBoards)
      .where(and(eq(projectBoards.organizationId, tenant.organizationId), eq(projectBoards.id, id)))
      .for('update');
    if (!row) throw boardNotFound();
    return row;
  }

  private async named<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (pgErrorOf(error)?.code === '23505') throw nameTaken();
      throw error;
    }
  }

  list(
    tenant: TenantContext,
    query: ProjectGroupListQuery,
  ): Promise<{ data: ProjectBoardSummary[] }> {
    return this.projects.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const boards = await tx
        .select()
        .from(projectBoards)
        .where(
          and(
            eq(projectBoards.organizationId, org),
            query.state === 'active'
              ? isNull(projectBoards.archivedAt)
              : query.state === 'archived'
                ? isNotNull(projectBoards.archivedAt)
                : undefined,
          ),
        )
        .orderBy(asc(sql`lower(${projectBoards.name})`), asc(projectBoards.id));
      const ids = boards.map((b) => b.id);
      const [columns, cards] = await Promise.all([
        this.columnsOf(tx, org, ids),
        this.visibleCards(tx, tenant, ids),
      ]);
      return { data: boards.map((b) => this.summarize(b, columns, cards)) };
    });
  }

  get(tenant: TenantContext, id: string) {
    return this.projects.tx(tenant, (tx) => this.load(tx, tenant, id));
  }

  create(tenant: TenantContext, input: CreateProjectBoardInput): Promise<ProjectBoard> {
    return this.named(() =>
      this.projects.tx(tenant, async (tx) => {
        const org = tenant.organizationId;
        const [board] = await tx
          .insert(projectBoards)
          .values({ organizationId: org, name: input.name, createdByUserId: tenant.userId })
          .returning();
        await tx.insert(projectBoardColumns).values(
          input.columns.map((name, position) => ({
            organizationId: org,
            boardId: board!.id,
            name,
            position,
          })),
        );
        await this.audit(
          tx,
          tenant,
          'project_board.created',
          { type: 'project_board', id: board!.id },
          { name: board!.name, columns: input.columns },
        );
        return this.load(tx, tenant, board!.id);
      }),
    );
  }

  update(tenant: TenantContext, id: string, input: UpdateProjectBoardInput) {
    return this.named(() =>
      this.projects.tx(tenant, async (tx) => {
        const org = tenant.organizationId;
        const before = await this.locked(tx, tenant, id);
        if (before.version !== input.version) throw conflict();
        const changes: Record<string, { from: unknown; to: unknown }> = {};
        if (input.name !== undefined && input.name !== before.name) {
          changes.name = { from: before.name, to: input.name };
        }
        if (input.columns) {
          const existing = await this.columnsOf(tx, org, [id]);
          const known = new Map(existing.map((c) => [c.id, c]));
          const kept = new Set<string>();
          for (const c of input.columns) {
            if (!c.id) continue;
            if (!known.has(c.id) || kept.has(c.id)) throw columnNotFound();
            kept.add(c.id);
          }
          const removed = existing.filter((c) => !kept.has(c.id));
          if (removed.length > 0) {
            const [used] = await tx
              .select({ n: sql<number>`count(*)::int` })
              .from(projectBoardCards)
              .where(
                and(
                  eq(projectBoardCards.organizationId, org),
                  inArray(
                    projectBoardCards.columnId,
                    removed.map((c) => c.id),
                  ),
                ),
              );
            if (used!.n > 0) {
              throw new ApiError(
                409,
                'column_not_empty',
                'Move the projects out of a column before removing it.',
              );
            }
            await tx.delete(projectBoardColumns).where(
              and(
                eq(projectBoardColumns.organizationId, org),
                inArray(
                  projectBoardColumns.id,
                  removed.map((c) => c.id),
                ),
              ),
            );
          }
          for (const [position, c] of input.columns.entries()) {
            if (c.id) {
              const old = known.get(c.id)!;
              if (old.name !== c.name || old.position !== position) {
                await tx
                  .update(projectBoardColumns)
                  .set({ name: c.name, position })
                  .where(
                    and(
                      eq(projectBoardColumns.organizationId, org),
                      eq(projectBoardColumns.id, c.id),
                    ),
                  );
              }
            } else {
              await tx
                .insert(projectBoardColumns)
                .values({ organizationId: org, boardId: id, name: c.name, position });
            }
          }
          const from = existing.map((c) => c.name);
          const to = input.columns.map((c) => c.name);
          const sameIds =
            existing.length === input.columns.length &&
            existing.every((c, i) => c.id === input.columns![i]!.id);
          if (!sameIds || from.join('\u0000') !== to.join('\u0000')) {
            changes.columns = { from, to };
          }
        }
        if (Object.keys(changes).length > 0) {
          await tx
            .update(projectBoards)
            .set({ name: input.name ?? before.name, version: before.version + 1 })
            .where(and(eq(projectBoards.organizationId, org), eq(projectBoards.id, id)));
          await this.audit(
            tx,
            tenant,
            'project_board.updated',
            { type: 'project_board', id },
            { changes },
          );
        }
        return this.load(tx, tenant, id);
      }),
    );
  }

  setArchived(tenant: TenantContext, id: string, archive: boolean, version: number) {
    return this.named(() =>
      this.projects.tx(tenant, async (tx) => {
        const before = await this.locked(tx, tenant, id);
        if (before.version !== version) throw conflict();
        if (Boolean(before.archivedAt) !== archive) {
          await tx
            .update(projectBoards)
            .set({ archivedAt: archive ? sql`now()` : null, version: version + 1 })
            .where(
              and(
                eq(projectBoards.organizationId, tenant.organizationId),
                eq(projectBoards.id, id),
              ),
            );
          await this.audit(
            tx,
            tenant,
            archive ? 'project_board.archived' : 'project_board.restored',
            { type: 'project_board', id },
            { name: before.name },
          );
        }
        return this.load(tx, tenant, id);
      }),
    );
  }

  /** Renumbers a column 0..n in the given order. */
  private async renumber(tx: Transaction, org: string, boardId: string, projectIds: string[]) {
    for (const [position, projectId] of projectIds.entries()) {
      await tx
        .update(projectBoardCards)
        .set({ position })
        .where(
          and(
            eq(projectBoardCards.organizationId, org),
            eq(projectBoardCards.boardId, boardId),
            eq(projectBoardCards.projectId, projectId),
          ),
        );
    }
  }

  private async columnCards(tx: Transaction, org: string, boardId: string, columnId: string) {
    const rows = await tx
      .select({ projectId: projectBoardCards.projectId })
      .from(projectBoardCards)
      .where(
        and(
          eq(projectBoardCards.organizationId, org),
          eq(projectBoardCards.boardId, boardId),
          eq(projectBoardCards.columnId, columnId),
        ),
      )
      .orderBy(asc(projectBoardCards.position), asc(projectBoardCards.projectId));
    return rows.map((r) => r.projectId);
  }

  /**
   * Adds a project to the board or moves it. Positions count every card in the column, including
   * any the caller cannot see, so moves by different people never collide.
   */
  place(tenant: TenantContext, boardId: string, input: PlaceBoardCardInput) {
    return this.projects.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const board = await this.locked(tx, tenant, boardId);
      if (board.archivedAt) throw boardArchived();
      const columns = await this.columnsOf(tx, org, [boardId]);
      const target = columns.find((c) => c.id === input.columnId);
      if (!target) throw columnNotFound();
      const project = await this.projects.project(tx, tenant, input.projectId);
      const [card] = await tx
        .select()
        .from(projectBoardCards)
        .where(
          and(
            eq(projectBoardCards.organizationId, org),
            eq(projectBoardCards.boardId, boardId),
            eq(projectBoardCards.projectId, project.id),
          ),
        );
      if (!card && project.archivedAt) {
        throw new ApiError(
          409,
          'project_archived',
          'Archived projects cannot be added to a board.',
        );
      }

      const order = (await this.columnCards(tx, org, boardId, target.id)).filter(
        (pid) => pid !== project.id,
      );
      const at = Math.min(input.position ?? order.length, order.length);
      order.splice(at, 0, project.id);

      if (card) {
        await tx
          .update(projectBoardCards)
          .set({ columnId: target.id, position: at })
          .where(
            and(
              eq(projectBoardCards.organizationId, org),
              eq(projectBoardCards.boardId, boardId),
              eq(projectBoardCards.projectId, project.id),
            ),
          );
        if (card.columnId !== target.id) {
          await this.renumber(
            tx,
            org,
            boardId,
            await this.columnCards(tx, org, boardId, card.columnId),
          );
          await this.audit(
            tx,
            tenant,
            'project.board_card_moved',
            { type: 'project', id: project.id },
            {
              projectId: project.id,
              board: board.name,
              boardId,
              from: columns.find((c) => c.id === card.columnId)?.name ?? null,
              to: target.name,
            },
          );
        }
      } else {
        await tx.insert(projectBoardCards).values({
          organizationId: org,
          boardId,
          projectId: project.id,
          columnId: target.id,
          position: at,
          addedByUserId: tenant.userId,
        });
        await this.audit(
          tx,
          tenant,
          'project.board_card_added',
          { type: 'project', id: project.id },
          { projectId: project.id, board: board.name, boardId, to: target.name },
        );
      }
      await this.renumber(tx, org, boardId, order);
      return this.load(tx, tenant, boardId);
    });
  }

  remove(tenant: TenantContext, boardId: string, projectId: string) {
    return this.projects.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const board = await this.locked(tx, tenant, boardId);
      if (board.archivedAt) throw boardArchived();
      await this.projects.project(tx, tenant, projectId);
      const [card] = await tx
        .delete(projectBoardCards)
        .where(
          and(
            eq(projectBoardCards.organizationId, org),
            eq(projectBoardCards.boardId, boardId),
            eq(projectBoardCards.projectId, projectId),
          ),
        )
        .returning();
      if (card) {
        await this.renumber(
          tx,
          org,
          boardId,
          await this.columnCards(tx, org, boardId, card.columnId),
        );
        await this.audit(
          tx,
          tenant,
          'project.board_card_removed',
          { type: 'project', id: projectId },
          { projectId, board: board.name, boardId },
        );
      }
      return this.load(tx, tenant, boardId);
    });
  }
}
