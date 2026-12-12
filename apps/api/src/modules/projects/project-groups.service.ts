import { Inject, Injectable } from '@nestjs/common';
import type {
  CreateProjectGroupInput,
  Project,
  ProjectGroup,
  ProjectGroupListQuery,
  ProjectView,
  ProjectViewQuery,
  SetProjectGroupsInput,
  UpdateProjectGroupInput,
} from '@fsm/contracts';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  jobVisits,
  ne,
  projectGroupMembers,
  projectGroups,
  recordAuditEvent,
  serviceLocations,
  sql,
  users,
  visitAssignments,
  workProjects,
  type Transaction,
} from '@fsm/database';
import { ApiError, pgErrorOf } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { ProjectsService, type ProjectRow } from './projects.service.js';

const groupNotFound = () => new ApiError(404, 'group_not_found', 'Project group not found.');
const nameTaken = () =>
  new ApiError(409, 'group_name_taken', 'Another group already has this name.');
const conflict = () =>
  new ApiError(
    409,
    'edit_conflict',
    'Someone else changed this while you were editing. Reload to see their changes.',
  );

/** How many projects a view arranges, and how many it returns per column. */
const VIEW_LIMIT = 500;
const COLUMN_LIMIT = 25;

type GroupRow = typeof projectGroups.$inferSelect;
type Column = { key: string; label: string; rows: ProjectRow[] };

/** VIS-014: project groups and the grouped views of the project directory. */
@Injectable()
export class ProjectGroupsService {
  constructor(@Inject(ProjectsService) private readonly projects: ProjectsService) {}

  private audit(
    tx: Transaction,
    tenant: TenantContext,
    action: string,
    entity: { type: 'project' | 'project_group'; id: string },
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

  /** Counts only the projects the caller may see, so technicians learn nothing about others. */
  private counts(tenant: TenantContext) {
    const visible = this.projects.visibility(tenant);
    const visibleSql = visible ? sql`and ${visible}` : sql``;
    const count = (archived: boolean) => sql<number>`(select count(*)::int
      from project_group_members gm join work_projects
        on work_projects.organization_id = gm.organization_id and work_projects.id = gm.project_id
      where gm.organization_id = "project_groups"."organization_id"
        and gm.group_id = "project_groups"."id"
        and work_projects.archived_at is ${archived ? sql`not null` : sql`null`} ${visibleSql})`;
    return { projectCount: count(false), archivedProjectCount: count(true) };
  }

  private present(
    row: GroupRow,
    counts: { projectCount: number; archivedProjectCount: number },
  ): ProjectGroup {
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      projectCount: counts.projectCount,
      archivedProjectCount: counts.archivedProjectCount,
      archivedAt: row.archivedAt?.toISOString() ?? null,
      version: row.version,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private async load(tx: Transaction, tenant: TenantContext, id: string): Promise<ProjectGroup> {
    const [row] = await tx
      .select({ group: projectGroups, ...this.counts(tenant) })
      .from(projectGroups)
      .where(
        and(eq(projectGroups.organizationId, tenant.organizationId), eq(projectGroups.id, id)),
      );
    if (!row) throw groupNotFound();
    return this.present(row.group, row);
  }

  private async locked(tx: Transaction, tenant: TenantContext, id: string, version: number) {
    const [row] = await tx
      .select()
      .from(projectGroups)
      .where(and(eq(projectGroups.organizationId, tenant.organizationId), eq(projectGroups.id, id)))
      .for('update');
    if (!row) throw groupNotFound();
    if (row.version !== version) throw conflict();
    return row;
  }

  list(tenant: TenantContext, query: ProjectGroupListQuery): Promise<{ data: ProjectGroup[] }> {
    return this.projects.tx(tenant, async (tx) => {
      const rows = await tx
        .select({ group: projectGroups, ...this.counts(tenant) })
        .from(projectGroups)
        .where(
          and(
            eq(projectGroups.organizationId, tenant.organizationId),
            query.state === 'active'
              ? isNull(projectGroups.archivedAt)
              : query.state === 'archived'
                ? isNotNull(projectGroups.archivedAt)
                : undefined,
          ),
        )
        .orderBy(asc(sql`lower(${projectGroups.name})`), asc(projectGroups.id));
      return { data: rows.map((r) => this.present(r.group, r)) };
    });
  }

  get(tenant: TenantContext, id: string) {
    return this.projects.tx(tenant, (tx) => this.load(tx, tenant, id));
  }

  /** Name clashes surface as 409; the partial unique index is the source of truth. */
  private async named<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (pgErrorOf(error)?.code === '23505') throw nameTaken();
      throw error;
    }
  }

  create(tenant: TenantContext, input: CreateProjectGroupInput): Promise<ProjectGroup> {
    return this.named(() =>
      this.projects.tx(tenant, async (tx) => {
        const [row] = await tx
          .insert(projectGroups)
          .values({
            organizationId: tenant.organizationId,
            name: input.name,
            description: input.description,
            createdByUserId: tenant.userId,
          })
          .returning();
        await this.audit(
          tx,
          tenant,
          'project_group.created',
          { type: 'project_group', id: row!.id },
          { name: row!.name },
        );
        return this.present(row!, { projectCount: 0, archivedProjectCount: 0 });
      }),
    );
  }

  update(tenant: TenantContext, id: string, input: UpdateProjectGroupInput) {
    return this.named(() =>
      this.projects.tx(tenant, async (tx) => {
        const { version, ...changes } = input;
        const before = await this.locked(tx, tenant, id, version);
        const changed = Object.fromEntries(
          Object.entries(changes).filter(
            ([k, v]) => v !== undefined && before[k as keyof typeof changes] !== v,
          ),
        );
        if (Object.keys(changed).length > 0) {
          await tx
            .update(projectGroups)
            .set({ ...changed, version: version + 1 })
            .where(
              and(
                eq(projectGroups.organizationId, tenant.organizationId),
                eq(projectGroups.id, id),
              ),
            );
          await this.audit(
            tx,
            tenant,
            'project_group.updated',
            { type: 'project_group', id },
            {
              changes: Object.fromEntries(
                Object.keys(changed).map((k) => [
                  k,
                  { from: before[k as keyof typeof changes], to: changed[k] },
                ]),
              ),
            },
          );
        }
        return this.load(tx, tenant, id);
      }),
    );
  }

  setArchived(tenant: TenantContext, id: string, archive: boolean, version: number) {
    return this.named(() =>
      this.projects.tx(tenant, async (tx) => {
        const before = await this.locked(tx, tenant, id, version);
        if (Boolean(before.archivedAt) !== archive) {
          await tx
            .update(projectGroups)
            .set({ archivedAt: archive ? sql`now()` : null, version: version + 1 })
            .where(
              and(
                eq(projectGroups.organizationId, tenant.organizationId),
                eq(projectGroups.id, id),
              ),
            );
          await this.audit(
            tx,
            tenant,
            archive ? 'project_group.archived' : 'project_group.restored',
            { type: 'project_group', id },
            { name: before.name },
          );
        }
        return this.load(tx, tenant, id);
      }),
    );
  }

  /** Puts a project in exactly the given groups. Archived groups it is already in stay. */
  setProjectGroups(
    tenant: TenantContext,
    projectId: string,
    input: SetProjectGroupsInput,
  ): Promise<Project> {
    return this.projects.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const project = await this.projects.project(tx, tenant, projectId, true);
      if (project.version !== input.version) throw conflict();
      const wanted = [...new Set(input.groupIds)];
      const current = await tx
        .select({
          id: projectGroups.id,
          name: projectGroups.name,
          archivedAt: projectGroups.archivedAt,
        })
        .from(projectGroupMembers)
        .innerJoin(
          projectGroups,
          and(
            eq(projectGroups.organizationId, projectGroupMembers.organizationId),
            eq(projectGroups.id, projectGroupMembers.groupId),
          ),
        )
        .where(
          and(
            eq(projectGroupMembers.organizationId, org),
            eq(projectGroupMembers.projectId, projectId),
          ),
        );
      const currentIds = new Set(current.map((g) => g.id));
      const addIds = wanted.filter((id) => !currentIds.has(id));
      const remove = current.filter((g) => !g.archivedAt && !wanted.includes(g.id));

      const adding =
        addIds.length > 0
          ? await tx
              .select({
                id: projectGroups.id,
                name: projectGroups.name,
                archivedAt: projectGroups.archivedAt,
              })
              .from(projectGroups)
              .where(and(eq(projectGroups.organizationId, org), inArray(projectGroups.id, addIds)))
          : [];
      if (adding.length !== addIds.length || adding.some((g) => g.archivedAt)) {
        throw new ApiError(
          409,
          'group_unavailable',
          'One of the groups was archived or no longer exists. Reload and choose again.',
        );
      }
      if (remove.length > 0) {
        await tx.delete(projectGroupMembers).where(
          and(
            eq(projectGroupMembers.organizationId, org),
            eq(projectGroupMembers.projectId, projectId),
            inArray(
              projectGroupMembers.groupId,
              remove.map((g) => g.id),
            ),
          ),
        );
      }
      if (adding.length > 0) {
        await tx.insert(projectGroupMembers).values(
          adding.map((g) => ({
            organizationId: org,
            groupId: g.id,
            projectId,
            addedByUserId: tenant.userId,
          })),
        );
      }
      if (adding.length + remove.length > 0) {
        await tx
          .update(workProjects)
          .set({ version: input.version + 1 })
          .where(and(eq(workProjects.organizationId, org), eq(workProjects.id, projectId)));
        await this.audit(
          tx,
          tenant,
          'project.groups_changed',
          { type: 'project', id: projectId },
          { projectId, added: adding.map((g) => g.name), removed: remove.map((g) => g.name) },
        );
      }
      return this.projects.loadProject(tx, tenant, projectId);
    });
  }

  /**
   * The directory arranged in columns. The newest 500 matching projects are arranged; a project
   * with two technicians or two groups appears in both columns.
   */
  view(tenant: TenantContext, query: ProjectViewQuery): Promise<ProjectView> {
    return this.projects.tx(tenant, async (tx) => {
      const found = (await this.projects
        .selectProjects(tx)
        .where(and(...this.projects.filters(tenant, query)))
        .orderBy(desc(workProjects.id))
        .limit(VIEW_LIMIT + 1)) as ProjectRow[];
      const truncated = found.length > VIEW_LIMIT;
      const rows = found.slice(0, VIEW_LIMIT);

      const columns = new Map<string, Column>();
      const put = (key: string, label: string, row: ProjectRow) => {
        const column = columns.get(key) ?? { key, label, rows: [] };
        column.rows.push(row);
        columns.set(key, column);
      };
      let ordered: Column[];

      if (query.by === 'status') {
        columns.set('active', { key: 'active', label: 'Active', rows: [] });
        columns.set('completed', { key: 'completed', label: 'Completed', rows: [] });
        for (const row of rows) columns.get(row.project.status)!.rows.push(row);
        ordered = [...columns.values()];
      } else if (query.by === 'group') {
        for (const row of rows) {
          if (row.groups.length === 0) put('none', 'Not in a group', row);
          for (const g of row.groups) put(g.id, g.name, row);
        }
        ordered = sortColumns(columns, 'none');
      } else if (query.by === 'location') {
        const ids = rows.map((r) => r.project.id);
        const places =
          ids.length > 0
            ? await tx
                .select({
                  projectId: workProjects.id,
                  city: serviceLocations.city,
                  region: serviceLocations.region,
                })
                .from(workProjects)
                .innerJoin(
                  serviceLocations,
                  and(
                    eq(serviceLocations.organizationId, workProjects.organizationId),
                    eq(serviceLocations.id, workProjects.serviceLocationId),
                  ),
                )
                .where(
                  and(
                    eq(workProjects.organizationId, tenant.organizationId),
                    inArray(workProjects.id, ids),
                  ),
                )
            : [];
        const placeOf = new Map(places.map((p) => [p.projectId, p]));
        for (const row of rows) {
          const place = placeOf.get(row.project.id);
          if (!place) put('none', 'No location', row);
          else {
            const label = [place.city.trim(), place.region?.trim()].filter(Boolean).join(', ');
            put(label.toLowerCase(), label, row);
          }
        }
        ordered = sortColumns(columns, 'none');
      } else {
        const ids = rows.filter((r) => r.project.jobId).map((r) => r.project.id);
        const crew =
          ids.length > 0
            ? await tx
                .selectDistinct({
                  projectId: workProjects.id,
                  userId: users.id,
                  name: users.name,
                })
                .from(workProjects)
                .innerJoin(
                  jobVisits,
                  and(
                    eq(jobVisits.organizationId, workProjects.organizationId),
                    eq(jobVisits.jobId, workProjects.jobId),
                    ne(jobVisits.status, 'cancelled'),
                  ),
                )
                .innerJoin(
                  visitAssignments,
                  and(
                    eq(visitAssignments.organizationId, jobVisits.organizationId),
                    eq(visitAssignments.visitId, jobVisits.id),
                    ne(visitAssignments.status, 'removed'),
                  ),
                )
                .innerJoin(users, eq(users.id, visitAssignments.userId))
                .where(
                  and(
                    eq(workProjects.organizationId, tenant.organizationId),
                    inArray(workProjects.id, ids),
                  ),
                )
            : [];
        const teamOf = new Map<string, { userId: string; name: string }[]>();
        for (const c of crew) {
          teamOf.set(c.projectId, [...(teamOf.get(c.projectId) ?? []), c]);
        }
        for (const row of rows) {
          const team = teamOf.get(row.project.id) ?? [];
          if (team.length === 0) put('none', 'No one assigned', row);
          for (const member of team) put(member.userId, member.name, row);
        }
        ordered = sortColumns(columns, 'none');
      }

      return {
        by: query.by,
        truncated,
        columns: await Promise.all(
          ordered.map(async (c) => ({
            key: c.key,
            label: c.label,
            count: c.rows.length,
            projects: await Promise.all(
              c.rows.slice(0, COLUMN_LIMIT).map((r) => this.projects.summary(r)),
            ),
          })),
        ),
      };
    });
  }
}

/** Columns by label, with the catch-all column last. */
function sortColumns(columns: Map<string, Column>, rest: string): Column[] {
  return [...columns.values()].sort((a, b) =>
    a.key === rest ? 1 : b.key === rest ? -1 : a.label.localeCompare(b.label),
  );
}
