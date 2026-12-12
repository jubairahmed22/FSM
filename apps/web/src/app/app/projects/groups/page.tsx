import type { Metadata } from 'next';
import Link from 'next/link';
import type { ProjectGroup } from '@fsm/contracts';
import { PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { textLink } from '@/components/ui';
import { GroupsManager } from './groups-manager';

export const metadata: Metadata = { title: 'Project groups' };

const STATES = [
  ['active', 'Active'],
  ['archived', 'Archived'],
] as const;

/** VIS-014: named groups of projects, such as the phases of a contract or a development. */
export default async function ProjectGroupsPage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string }>;
}) {
  const me = await requireMe('/app/projects/groups');
  const organization = await requireActiveOrganization(me);
  const permissions = new Set(organization.membership.permissions);
  const { state: raw } = await searchParams;
  const state = raw === 'archived' ? 'archived' : 'active';
  const { body } = await apiGet<{ data: ProjectGroup[] }>(
    `/project-groups?state=${state}`,
    organization.id,
  );

  return (
    <>
      <PageHeader
        title="Project groups"
        description="Group projects that belong together, like the phases of one contract. A project can be in several groups; nothing is copied."
        actions={
          <Link href="/app/projects" className={textLink}>
            All projects
          </Link>
        }
      />
      <nav aria-label="Group state" className="mb-4">
        <ul className="flex gap-1 border-b border-border">
          {STATES.map(([key, label]) => (
            <li key={key}>
              <Link
                href={
                  key === 'active' ? '/app/projects/groups' : '/app/projects/groups?state=archived'
                }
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
        <GroupsManager
          organizationId={organization.id}
          groups={body.data}
          archived={state === 'archived'}
          canManage={permissions.has('project.manage')}
        />
      ) : (
        <p role="alert" className="text-danger">
          Groups could not be loaded. Reload to try again.
        </p>
      )}
    </>
  );
}
