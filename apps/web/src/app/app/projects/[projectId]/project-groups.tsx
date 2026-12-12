'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type { Project, ProjectGroup } from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
import { getJson, sendJson } from '@/lib/client-api';

/**
 * VIS-014: the groups a project belongs to, e.g. the phases of one contract. Joining a group
 * links the project; nothing is copied. Editing needs project.manage.
 */
export function ProjectGroups({
  organizationId,
  project,
  canEdit,
}: {
  organizationId: string;
  project: Project;
  canEdit: boolean;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [choice, setChoice] = useState('');
  const [groups, setGroups] = useState<ProjectGroup[]>([]);
  const editable = canEdit && !project.archivedAt;

  useEffect(() => {
    if (!editable) return;
    void getJson<{ data: ProjectGroup[] }>('/api/v1/project-groups', organizationId).then((r) =>
      setGroups(r.ok ? r.data.data : []),
    );
  }, [organizationId, editable]);

  async function save(groupIds: string[]) {
    const result = await sendJson<Project>(
      `/api/v1/projects/${project.id}/groups`,
      { groupIds, version: project.version },
      { organizationId },
    );
    if (result.ok) {
      setChoice('');
      router.refresh();
    } else {
      toast(result.problem.detail ?? 'Groups not saved.', 'error');
      if (result.status === 409) router.refresh();
    }
  }

  function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (choice) void save([...project.groups.map((g) => g.id), choice]);
  }

  const available = groups.filter((g) => !project.groups.some((p) => p.id === g.id));
  return (
    <div className="grid gap-2">
      {project.groups.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" data-testid="project-groups">
          {project.groups.map((g) => (
            <li
              key={g.id}
              className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-muted px-2.5 py-0.5 text-label"
            >
              <Link href={`/app/projects?groupId=${g.id}`} className="hover:underline">
                {g.name}
              </Link>
              {editable ? (
                <button
                  type="button"
                  aria-label={`Remove from group ${g.name}`}
                  onClick={() =>
                    void save(project.groups.filter((x) => x.id !== g.id).map((x) => x.id))
                  }
                  className="inline-flex size-5 items-center justify-center rounded-full hover:bg-surface"
                >
                  <X aria-hidden="true" className="size-3" />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <span className="text-secondary">None</span>
      )}
      {editable && available.length > 0 ? (
        <form onSubmit={add} className="flex gap-2">
          <label htmlFor="project-group-select" className="sr-only">
            Add to group
          </label>
          <select
            id="project-group-select"
            value={choice}
            onChange={(e) => setChoice(e.target.value)}
            className="h-9 min-w-0 flex-1 rounded-md border border-border-strong bg-surface px-2 text-body"
          >
            <option value="">Add to a group…</option>
            {available.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={!choice}
            className="h-9 rounded-md border border-border-strong px-3 text-label font-medium hover:bg-surface-muted disabled:opacity-60"
          >
            Add
          </button>
        </form>
      ) : null}
      {editable && groups.length === 0 ? (
        <Link href="/app/projects/groups" className="text-label text-brand underline">
          Create a project group
        </Link>
      ) : null}
    </div>
  );
}
