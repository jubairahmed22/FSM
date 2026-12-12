import { Inject, Injectable } from '@nestjs/common';
import {
  REPORT_ROW_LIMIT,
  type Documentation,
  type DocumentationChecklists,
  type DocumentationQuery,
  type DocumentationVisitQuery,
  type DocumentationVisits,
} from '@fsm/contracts';
import { and, sql, type SQL, type Transaction } from '@fsm/database';
import { ApiError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { projectScope, ProjectsService } from './projects.service.js';

interface Window {
  timezone: string;
  from: string;
  to: string;
}

const iso = (v: Date | string) => new Date(v).toISOString();

/**
 * VIS-027: how well the company documents its work. Each figure is a count over the same
 * conditions as the list it drills down to, so the numbers always reconcile.
 */
@Injectable()
export class DocumentationService {
  constructor(@Inject(ProjectsService) private readonly projects: ProjectsService) {}

  /** The dashboard spans every project, so it needs full project read access. */
  private require(tenant: TenantContext) {
    if (!tenant.permissions.has('project.read')) {
      throw new ApiError(403, 'forbidden', 'You need access to all projects to see this.');
    }
  }

  private async window(tx: Transaction, org: string, q: DocumentationQuery): Promise<Window> {
    const { rows } = await tx.execute<{ timezone: string; month_start: string; month_end: string }>(
      sql`select o.timezone,
          date_trunc('month', now() at time zone o.timezone)::date::text as month_start,
          (date_trunc('month', now() at time zone o.timezone) + interval '1 month'
            - interval '1 day')::date::text as month_end
        from organizations o where o.id = ${org}`,
    );
    const row = rows[0]!;
    return { timezone: row.timezone, from: q.from ?? row.month_start, to: q.to ?? row.month_end };
  }

  private between(column: SQL, w: Window) {
    return sql`${column} >= ((${w.from}::date)::timestamp at time zone ${w.timezone})
      and ${column} < (((${w.to}::date) + 1)::timestamp at time zone ${w.timezone})`;
  }

  /** Project conditions on the "work_projects" table, as the photo feed applies them. */
  private scope(org: string, q: DocumentationQuery): SQL {
    return and(
      sql`"work_projects"."organization_id" = ${org}`,
      q.projectId ? sql`"work_projects"."id" = ${q.projectId}` : undefined,
      ...projectScope(q),
    )!;
  }

  /** Media as the feed counts it: processing or ready, not archived, uploaded in the range. */
  private mediaWhere(org: string, w: Window, q: DocumentationQuery): SQL {
    return and(
      sql`m.organization_id = ${org}`,
      sql`m.status in ('processing', 'ready')`,
      sql`m.archived_at is null`,
      this.between(sql`m.uploaded_at`, w),
      q.userId ? sql`m.uploaded_by_user_id = ${q.userId}` : undefined,
      this.scope(org, q),
    )!;
  }

  private checklistWhere(org: string, w: Window, q: DocumentationQuery): SQL {
    return and(
      sql`r.organization_id = ${org}`,
      sql`r.status = 'submitted'`,
      this.between(sql`r.submitted_at`, w),
      q.userId ? sql`r.submitted_by_user_id = ${q.userId}` : undefined,
      this.scope(org, q),
    )!;
  }

  private visitWhere(org: string, w: Window, q: DocumentationQuery, withoutMedia: boolean): SQL {
    return and(
      sql`v.organization_id = ${org}`,
      sql`v.status = 'completed'`,
      this.between(sql`v.status_changed_at`, w),
      q.userId
        ? sql`exists (select 1 from visit_assignments a where a.organization_id = v.organization_id
            and a.visit_id = v.id and a.user_id = ${q.userId} and a.status <> 'removed')`
        : undefined,
      withoutMedia
        ? sql`not exists (select 1 from media_assets vm where vm.organization_id = v.organization_id
            and vm.visit_id = v.id and vm.kind in ('photo', 'video')
            and vm.status in ('processing', 'ready') and vm.archived_at is null)`
        : undefined,
      this.scope(org, q),
    )!;
  }

  private mediaFrom = sql`media_assets m join work_projects
    on work_projects.organization_id = m.organization_id and work_projects.id = m.project_id`;
  private checklistFrom = sql`checklist_runs r join work_projects
    on work_projects.organization_id = r.organization_id and work_projects.id = r.project_id`;
  private visitFrom = sql`job_visits v join jobs vj
      on vj.organization_id = v.organization_id and vj.id = v.job_id
    join work_projects
      on work_projects.organization_id = v.organization_id and work_projects.job_id = v.job_id`;

  private kinds = sql`(count(*) filter (where m.kind = 'photo'))::int as photos,
    (count(*) filter (where m.kind = 'video'))::int as videos,
    (count(*) filter (where m.kind = 'document'))::int as documents`;

  dashboard(tenant: TenantContext, q: DocumentationQuery): Promise<Documentation> {
    this.require(tenant);
    return this.projects.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const w = await this.window(tx, org, q);
      const media = this.mediaWhere(org, w, q);
      type Counts = { photos: number; videos: number; documents: number };

      const totals = (
        await tx.execute<Counts & { projects: number }>(sql`select ${this.kinds},
            count(distinct m.project_id)::int as projects
          from ${this.mediaFrom} where ${media}`)
      ).rows[0]!;
      const checklists = (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from ${this.checklistFrom}
            where ${this.checklistWhere(org, w, q)}`,
        )
      ).rows[0]!.n;
      const visits = (
        await tx.execute<{ completed: number; without: number }>(sql`select
            count(*)::int as completed,
            (count(*) filter (where not exists (select 1 from media_assets vm
              where vm.organization_id = v.organization_id and vm.visit_id = v.id
                and vm.kind in ('photo', 'video') and vm.status in ('processing', 'ready')
                and vm.archived_at is null)))::int as without
          from ${this.visitFrom} where ${this.visitWhere(org, w, q, false)}`)
      ).rows[0]!;

      const byDay = (
        await tx.execute<Counts & { day: string }>(sql`select
            ((m.uploaded_at at time zone ${w.timezone})::date)::text as day, ${this.kinds}
          from ${this.mediaFrom} where ${media} group by 1 order by 1`)
      ).rows;

      const uploaders = (
        await tx.execute<Counts & { user_id: string }>(sql`select
            m.uploaded_by_user_id as user_id, ${this.kinds}
          from ${this.mediaFrom} where ${media} group by 1`)
      ).rows;
      const submitters = (
        await tx.execute<{ user_id: string; n: number }>(sql`select
            r.submitted_by_user_id as user_id, count(*)::int as n
          from ${this.checklistFrom}
          where ${this.checklistWhere(org, w, q)} and r.submitted_by_user_id is not null
          group by 1`)
      ).rows;
      const ids = [...new Set([...uploaders, ...submitters].map((r) => r.user_id))];
      const names = new Map<string, string>();
      if (ids.length > 0) {
        const { rows } = await tx.execute<{ id: string; name: string }>(
          sql`select id, name from users where id in (${sql.join(
            ids.map((id) => sql`${id}::uuid`),
            sql`, `,
          )})`,
        );
        for (const r of rows) names.set(r.id, r.name);
      }
      const byUser = ids
        .map((id) => {
          const u = uploaders.find((r) => r.user_id === id);
          return {
            user: { id, name: names.get(id) ?? 'Former member' },
            photos: u?.photos ?? 0,
            videos: u?.videos ?? 0,
            documents: u?.documents ?? 0,
            checklistsSubmitted: submitters.find((r) => r.user_id === id)?.n ?? 0,
          };
        })
        .sort(
          (a, b) =>
            b.photos + b.videos + b.documents - (a.photos + a.videos + a.documents) ||
            b.checklistsSubmitted - a.checklistsSubmitted ||
            a.user.name.localeCompare(b.user.name),
        );

      const byProject = (
        await tx.execute<
          Counts & { id: string; name: string; status: 'active' | 'completed'; last: string }
        >(sql`select work_projects.id, work_projects.name, work_projects.status,
            ${this.kinds}, max(m.uploaded_at) as last
          from ${this.mediaFrom} where ${media}
          group by work_projects.id, work_projects.name, work_projects.status
          order by count(*) desc, max(m.uploaded_at) desc limit 20`)
      ).rows;

      return {
        range: { from: w.from, to: w.to },
        timezone: w.timezone,
        asOf: new Date().toISOString(),
        totals: {
          photos: totals.photos,
          videos: totals.videos,
          documents: totals.documents,
          projectsDocumented: totals.projects,
          checklistsSubmitted: checklists,
          visitsCompleted: visits.completed,
          visitsWithoutMedia: visits.without,
        },
        byDay: byDay.map((d) => ({
          date: d.day,
          photos: d.photos,
          videos: d.videos,
          documents: d.documents,
        })),
        byUser,
        byProject: byProject.map((p) => ({
          project: { id: p.id, name: p.name },
          status: p.status,
          photos: p.photos,
          videos: p.videos,
          documents: p.documents,
          lastUploadAt: iso(p.last),
        })),
      };
    });
  }

  checklists(tenant: TenantContext, q: DocumentationQuery): Promise<DocumentationChecklists> {
    this.require(tenant);
    return this.projects.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const w = await this.window(tx, org, q);
      const where = this.checklistWhere(org, w, q);
      const total = (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from ${this.checklistFrom} where ${where}`,
        )
      ).rows[0]!.n;
      const { rows } = await tx.execute<{
        id: string;
        name: string;
        submitted_at: string;
        submitted_by: string | null;
        job_id: string;
        job_number: string;
        job_title: string;
        project_id: string;
      }>(sql`select r.id, t.name, r.submitted_at, u.name as submitted_by,
          j.id as job_id, j.number as job_number, j.title as job_title,
          work_projects.id as project_id
        from ${this.checklistFrom}
        join jobs j on j.organization_id = r.organization_id and j.id = r.job_id
        join checklist_template_versions tv
          on tv.organization_id = r.organization_id and tv.id = r.template_version_id
        join checklist_templates t on t.organization_id = tv.organization_id and t.id = tv.template_id
        left join users u on u.id = r.submitted_by_user_id
        where ${where}
        order by r.submitted_at desc, r.id desc limit ${REPORT_ROW_LIMIT}`);
      return {
        range: { from: w.from, to: w.to },
        timezone: w.timezone,
        total,
        truncated: total > rows.length,
        rows: rows.map((r) => ({
          runId: r.id,
          name: r.name,
          submittedAt: iso(r.submitted_at),
          submittedBy: r.submitted_by,
          job: { id: r.job_id, number: r.job_number, title: r.job_title },
          projectId: r.project_id,
        })),
      };
    });
  }

  visits(tenant: TenantContext, q: DocumentationVisitQuery): Promise<DocumentationVisits> {
    this.require(tenant);
    return this.projects.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const w = await this.window(tx, org, q);
      const where = this.visitWhere(org, w, q, q.withoutMedia);
      const total = (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from ${this.visitFrom} where ${where}`,
        )
      ).rows[0]!.n;
      const { rows } = await tx.execute<{
        id: string;
        completed_at: string;
        job_id: string;
        job_number: string;
        job_title: string;
        project_id: string;
        assignees: string[];
        media: number;
      }>(sql`select v.id, v.status_changed_at as completed_at,
          vj.id as job_id, vj.number as job_number, vj.title as job_title,
          work_projects.id as project_id,
          coalesce((select array_agg(u.name order by u.name) from visit_assignments a
            join users u on u.id = a.user_id
            where a.organization_id = v.organization_id and a.visit_id = v.id
              and a.status <> 'removed'), '{}') as assignees,
          (select count(*)::int from media_assets vm where vm.organization_id = v.organization_id
            and vm.visit_id = v.id and vm.kind in ('photo', 'video')
            and vm.status in ('processing', 'ready') and vm.archived_at is null) as media
        from ${this.visitFrom}
        where ${where}
        order by v.status_changed_at desc, v.id desc limit ${REPORT_ROW_LIMIT}`);
      return {
        range: { from: w.from, to: w.to },
        timezone: w.timezone,
        total,
        truncated: total > rows.length,
        rows: rows.map((r) => ({
          visitId: r.id,
          completedAt: iso(r.completed_at),
          job: { id: r.job_id, number: r.job_number, title: r.job_title },
          projectId: r.project_id,
          assignees: r.assignees,
          mediaCount: r.media,
        })),
      };
    });
  }
}
