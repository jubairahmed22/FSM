'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { Assignee, Task } from '@fsm/contracts';
import { Field, Select, TextInput } from '@/components/form';
import { useFeedback } from '@/components/feedback';
import { secondaryButton } from '@/components/ui';
import { fieldErrors, sendJson } from '@/lib/client-api';

const PRIORITY_LABELS: Record<Task['priority'], string> = {
  low: 'Low',
  normal: 'Normal',
  high: 'High',
  urgent: 'Urgent',
};

/** VIS-015: one-off tasks on the project, for the team on site or in the office. */
export function TasksPanel({
  organizationId,
  projectId,
  locale,
  timezone,
  tasks,
  assignees,
  canCreate,
}: {
  organizationId: string;
  projectId: string;
  locale: string;
  timezone: string;
  tasks: Task[];
  assignees: Assignee[];
  canCreate: boolean;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [busy, setBusy] = useState(false);
  const [titleError, setTitleError] = useState<string | undefined>();
  const [showDone, setShowDone] = useState(false);
  const fmt = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: timezone }).format(
      new Date(iso),
    );
  const open = tasks.filter((t) => t.status === 'open');
  const closed = tasks.filter((t) => t.status !== 'open');

  async function setStatus(task: Task, status: Task['status']) {
    setBusy(true);
    const result = await sendJson<Task>(
      `/api/v1/tasks/${task.id}`,
      { status, version: task.version },
      { method: 'PATCH', organizationId },
    );
    setBusy(false);
    if (result.ok) {
      toast(
        status === 'done' ? 'Task done.' : status === 'open' ? 'Task reopened.' : 'Task cancelled.',
      );
      router.refresh();
    } else {
      toast(result.problem.detail ?? 'The task was not changed.', 'error');
      if (result.status === 409) router.refresh();
    }
  }

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const due = String(data.get('task-due') ?? '');
    setBusy(true);
    const result = await sendJson<Task>(
      `/api/v1/projects/${projectId}/tasks`,
      {
        title: String(data.get('task-title') ?? ''),
        priority: String(data.get('task-priority') ?? 'normal'),
        assigneeUserId: String(data.get('task-assignee') ?? '') || null,
        // End of the chosen day in the organization's time zone is close enough for a due date;
        // noon UTC keeps the calendar day stable across time zones.
        dueAt: due ? new Date(`${due}T12:00:00Z`).toISOString() : null,
      },
      { organizationId },
    );
    setBusy(false);
    if (result.ok) {
      form.reset();
      setTitleError(undefined);
      toast('Task added.');
      router.refresh();
    } else {
      const errors = fieldErrors(result.problem);
      setTitleError(errors.title);
      if (!errors.title) toast(result.problem.detail ?? 'The task was not added.', 'error');
    }
  }

  const row = (t: Task) => (
    <li
      key={t.id}
      data-testid="task"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border py-2 first:border-t-0"
    >
      {t.canEdit || t.status !== 'cancelled' ? (
        <input
          type="checkbox"
          className="size-4"
          aria-label={`Done: ${t.title}`}
          checked={t.status === 'done'}
          disabled={busy || t.status === 'cancelled'}
          onChange={(e) => void setStatus(t, e.target.checked ? 'done' : 'open')}
        />
      ) : null}
      <span className={t.status === 'open' ? 'font-medium' : 'text-secondary line-through'}>
        {t.title}
      </span>
      <span className="text-caption text-secondary">
        {[
          t.priority !== 'normal' ? PRIORITY_LABELS[t.priority] : null,
          t.assignee ? t.assignee.name : 'Unassigned',
          t.dueAt ? `due ${fmt(t.dueAt)}` : null,
          t.job ? t.job.number : null,
          t.status === 'cancelled' ? 'cancelled' : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      </span>
      {t.canEdit && t.status === 'open' ? (
        <button
          type="button"
          className="ml-auto text-caption text-secondary underline"
          disabled={busy}
          onClick={() => void setStatus(t, 'cancelled')}
        >
          Cancel<span className="sr-only"> task {t.title}</span>
        </button>
      ) : null}
    </li>
  );

  return (
    <section
      aria-labelledby="tasks-heading"
      className="grid gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <h2 id="tasks-heading" className="text-title-sm font-semibold">
        Tasks
      </h2>
      {open.length === 0 ? <p className="text-body text-secondary">No open tasks.</p> : null}
      <ul aria-label="Open tasks">{open.map(row)}</ul>
      {closed.length > 0 ? (
        <>
          <button
            type="button"
            className="justify-self-start text-label text-brand underline"
            aria-expanded={showDone}
            onClick={() => setShowDone(!showDone)}
          >
            {showDone ? 'Hide' : 'Show'} {closed.length} finished
          </button>
          {showDone ? <ul aria-label="Finished tasks">{closed.map(row)}</ul> : null}
        </>
      ) : null}
      {canCreate ? (
        <form onSubmit={(e) => void create(e)} className="grid gap-3 border-t border-border pt-3">
          <Field id="task-title" label="New task" error={titleError}>
            <TextInput id="task-title" required maxLength={200} error={titleError} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field id="task-priority" label="Priority">
              <Select id="task-priority" defaultValue="normal">
                {Object.entries(PRIORITY_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="task-assignee" label="Assignee">
              <Select id="task-assignee" defaultValue="">
                <option value="">Unassigned</option>
                {assignees.map((a) => (
                  <option key={a.userId} value={a.userId}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="task-due" label="Due">
              <TextInput id="task-due" type="date" />
            </Field>
          </div>
          <button type="submit" className={`${secondaryButton} justify-self-start`} disabled={busy}>
            Add task
          </button>
        </form>
      ) : null}
    </section>
  );
}
