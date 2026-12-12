import type { Metadata } from 'next';
import Link from 'next/link';
import type { ProjectBoardSummary } from '@fsm/contracts';
import { PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { textLink } from '@/components/ui';
import { BoardsList } from './boards-list';

export const metadata: Metadata = { title: 'Project boards' };

/** VIS-014: workflow boards the business defines, with columns projects move through. */
export default async function ProjectBoardsPage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string }>;
}) {
  const me = await requireMe('/app/projects/boards');
  const organization = await requireActiveOrganization(me);
  const permissions = new Set(organization.membership.permissions);
  const { state: raw } = await searchParams;
  const state = raw === 'archived' ? 'archived' : 'active';
  const { body } = await apiGet<{ data: ProjectBoardSummary[] }>(
    `/project-boards?state=${state}`,
    organization.id,
  );
  return (
    <>
      <PageHeader
        title="Project boards"
        description="Track projects through your own stages, like Booked → On site → Invoiced. A project can be on several boards; nothing is copied."
        actions={
          <Link href="/app/projects" className={textLink}>
            All projects
          </Link>
        }
      />
      <nav aria-label="Board state" className="mb-4">
        <ul className="flex gap-1 border-b border-border">
          {(
            [
              ['active', 'Active', '/app/projects/boards'],
              ['archived', 'Archived', '/app/projects/boards?state=archived'],
            ] as const
          ).map(([key, label, href]) => (
            <li key={key}>
              <Link
                href={href}
                aria-current={state === key ? 'page' : undefined}
                className="-mb-px inline-flex h-10 items-center border-b-2 border-transparent px-3 text-label font-medium text-secondary hover:text-primary aria-[current=page]:border-brand aria-[current=page]:text-primary"
              >
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {body ? (
        <BoardsList
          organizationId={organization.id}
          boards={body.data}
          archived={state === 'archived'}
          canManage={permissions.has('project.manage')}
        />
      ) : (
        <p role="alert" className="text-danger">
          Boards could not be loaded. Reload to try again.
        </p>
      )}
    </>
  );
}
