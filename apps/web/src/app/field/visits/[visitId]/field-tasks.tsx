'use client';

import { useEffect, useState } from 'react';
import type { Task } from '@fsm/contracts';
import { getJson, sendJson } from '@/lib/client-api';

/** VIS-015: the technician's open tasks on this visit's project. Changing one needs signal. */
export function FieldTasks({
  organizationId,
  projectId,
}: {
  organizationId: string;
  projectId: string | null;
}) {
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void getJson<{ data: Task[] }>('/api/v1/tasks/mine?status=open', organizationId).then((r) => {
      if (live && r.ok) setTasks(r.data.data.filter((t) => t.project.id === projectId));
    });
    return () => {
      live = false;
    };
  }, [organizationId, projectId]);

  if (!tasks || tasks.length === 0) return null;

  async function toggle(task: Task, done: boolean) {
    const status = done ? 'done' : 'open';
    setTasks((list) => list?.map((t) => (t.id === task.id ? { ...t, status } : t)) ?? null);
    const result = await sendJson<Task>(
      `/api/v1/tasks/${task.id}`,
      { status, version: task.version },
      { method: 'PATCH', organizationId },
    );
    if (result.ok) {
      setError(null);
      setTasks((list) => list?.map((t) => (t.id === task.id ? result.data : t)) ?? null);
    } else {
      setTasks((list) => list?.map((t) => (t.id === task.id ? task : t)) ?? null);
      setError(
        result.status === 0
          ? 'Tasks can be ticked off only with a connection.'
          : (result.problem.detail ?? 'The task was not changed.'),
      );
    }
  }

  return (
    <section
      aria-labelledby="tasks-heading"
      className="rounded-md border border-border bg-surface p-3"
    >
      <h2 id="tasks-heading" className="text-label font-semibold">
        My tasks
      </h2>
      <ul className="mt-1">
        {tasks.map((t) => (
          <li key={t.id}>
            <label className="flex min-h-[var(--fsm-touch-target)] items-center gap-2 text-body">
              <input
                type="checkbox"
                className="size-5"
                checked={t.status === 'done'}
                onChange={(e) => void toggle(t, e.target.checked)}
              />
              <span className={t.status === 'done' ? 'text-secondary line-through' : ''}>
                {t.title}
              </span>
            </label>
            {t.details ? <p className="ml-7 text-caption text-secondary">{t.details}</p> : null}
          </li>
        ))}
      </ul>
      {error ? (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
}
