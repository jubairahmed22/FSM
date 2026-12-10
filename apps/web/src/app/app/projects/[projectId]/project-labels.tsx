'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type { MediaTagSummary, Project } from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
import { getJson, sendJson } from '@/lib/client-api';

/** Project labels (VIS-012) such as "Warranty" or "Insurance claim"; editing needs project.manage. */
export function ProjectLabels({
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
  const [value, setValue] = useState('');
  const [known, setKnown] = useState<MediaTagSummary[]>([]);
  const editable = canEdit && !project.archivedAt;

  useEffect(() => {
    if (!editable) return;
    void getJson<{ data: MediaTagSummary[] }>('/api/v1/project-labels', organizationId).then((r) =>
      setKnown(r.ok ? r.data.data : []),
    );
  }, [organizationId, editable]);

  async function save(labels: string[]) {
    const result = await sendJson<Project>(
      `/api/v1/projects/${project.id}`,
      { labels, version: project.version },
      { organizationId, method: 'PATCH' },
    );
    if (result.ok) {
      setValue('');
      router.refresh();
    } else {
      toast(result.problem.detail ?? 'Labels not saved.', 'error');
      if (result.status === 409) router.refresh();
    }
  }

  function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const names = value
      .split(',')
      .map((n) => n.trim())
      .filter(Boolean);
    if (names.length > 0) void save([...project.labels, ...names]);
  }

  return (
    <div className="grid gap-2">
      {project.labels.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" data-testid="project-labels">
          {project.labels.map((l) => (
            <li
              key={l}
              className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-muted px-2.5 py-0.5 text-label"
            >
              {l}
              {editable ? (
                <button
                  type="button"
                  aria-label={`Remove label ${l}`}
                  onClick={() => void save(project.labels.filter((x) => x !== l))}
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
      {editable ? (
        <form onSubmit={add} className="flex gap-2">
          <label htmlFor="project-label-input" className="sr-only">
            Add labels
          </label>
          <input
            id="project-label-input"
            list="known-project-labels"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            maxLength={200}
            placeholder="Add a label"
            className="h-9 min-w-0 flex-1 rounded-md border border-border-strong bg-surface px-2 text-body"
          />
          <datalist id="known-project-labels">
            {known.map((l) => (
              <option key={l.id} value={l.name} />
            ))}
          </datalist>
          <button
            type="submit"
            className="h-9 rounded-md border border-border-strong px-3 text-label font-medium hover:bg-surface-muted"
          >
            Add
          </button>
        </form>
      ) : null}
    </div>
  );
}
