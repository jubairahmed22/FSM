import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ProjectBoard } from '@fsm/contracts';
import { PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { textLink } from '@/components/ui';
import { BoardView } from './board-view';

export const metadata: Metadata = { title: 'Project board' };

/** VIS-014: one board, its columns and the projects in them. */
export default async function ProjectBoardPage({
  params,
}: {
  params: Promise<{ boardId: string }>;
}) {
  const { boardId } = await params;
  const me = await requireMe(`/app/projects/boards/${boardId}`);
  const organization = await requireActiveOrganization(me);
  const permissions = new Set(organization.membership.permissions);
  const { body } = await apiGet<ProjectBoard>(`/project-boards/${boardId}`, organization.id);
  if (!body) notFound();
  return (
    <>
      <PageHeader
        title={body.name}
        description={
          body.archivedAt ? 'This board is archived. Restore it to change it.' : undefined
        }
        actions={
          <Link href="/app/projects/boards" className={textLink}>
            All boards
          </Link>
        }
      />
      <BoardView
        organizationId={organization.id}
        initial={body}
        canManage={permissions.has('project.manage') && !body.archivedAt}
      />
    </>
  );
}
