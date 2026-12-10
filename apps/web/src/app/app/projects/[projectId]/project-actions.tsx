'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { Project } from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
import { secondaryButton } from '@/components/ui';
import { sendJson } from '@/lib/client-api';

/** Complete, reopen, archive or restore a project (project.manage). */
export function ProjectActions({
  organizationId,
  project,
}: {
  organizationId: string;
  project: Project;
}) {
  const router = useRouter();
  const { toast, confirm } = useFeedback();
  const [busy, setBusy] = useState(false);

  async function run(path: string, body: object, done: string, method = 'POST') {
    setBusy(true);
    const result = await sendJson<Project>(
      `/api/v1/projects/${project.id}${path}`,
      { version: project.version, ...body },
      { organizationId, method },
    );
    setBusy(false);
    if (result.ok) {
      toast(done);
      router.refresh();
    } else {
      toast(result.problem.detail ?? 'The project was not changed.', 'error');
      if (result.status === 409) router.refresh();
    }
  }

  if (project.archivedAt) {
    return (
      <button
        type="button"
        disabled={busy}
        className={secondaryButton}
        onClick={() => void run('/restore', {}, 'Project restored.')}
      >
        Restore project
      </button>
    );
  }
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <button
        type="button"
        disabled={busy}
        className={secondaryButton}
        onClick={() =>
          void run(
            '',
            { status: project.status === 'active' ? 'completed' : 'active' },
            project.status === 'active' ? 'Project marked completed.' : 'Project reopened.',
            'PATCH',
          )
        }
      >
        {project.status === 'active' ? 'Mark completed' : 'Reopen'}
      </button>
      <button
        type="button"
        disabled={busy}
        className={secondaryButton}
        onClick={async () => {
          const ok = await confirm({
            title: 'Archive this project?',
            body: 'Its photos, videos and files are kept. You can restore it later.',
            confirmLabel: 'Archive',
          });
          if (ok) await run('/archive', {}, 'Project archived.');
        }}
      >
        Archive
      </button>
    </div>
  );
}
