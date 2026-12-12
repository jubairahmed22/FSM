'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Columns3 } from 'lucide-react';
import type { ProjectBoard, ProjectBoardSummary } from '@fsm/contracts';
import { EmptyState } from '@fsm/design-system';
import { useFeedback } from '@/components/feedback';
import { Field, FormAlert, PrimaryButton, TextInput } from '@/components/form';
import { secondaryButton } from '@/components/ui';
import { fieldErrors, sendJson } from '@/lib/client-api';

export function BoardsList({
  organizationId,
  boards,
  archived,
  canManage,
}: {
  organizationId: string;
  boards: ProjectBoardSummary[];
  archived: boolean;
  canManage: boolean;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const columns = String(data.get('columns') ?? '')
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);
    setPending(true);
    const r = await sendJson<ProjectBoard>(
      '/api/v1/project-boards',
      { name: data.get('name'), ...(columns.length ? { columns } : {}) },
      { organizationId },
    );
    setPending(false);
    if (r.ok) {
      router.push(`/app/projects/boards/${r.data.id}`);
    } else {
      setErrors(fieldErrors(r.problem));
      setAlert(r.status === 422 ? null : (r.problem.detail ?? 'The board was not created.'));
    }
  }

  async function restore(board: ProjectBoardSummary) {
    const r = await sendJson<ProjectBoard>(
      `/api/v1/project-boards/${board.id}/restore`,
      { version: board.version },
      { organizationId },
    );
    if (r.ok) {
      toast('Board restored.');
      router.refresh();
    } else toast(r.problem.detail ?? 'Not restored.', 'error');
  }

  return (
    <div className="grid gap-6">
      {canManage && !archived ? (
        <form
          onSubmit={create}
          aria-label="New project board"
          className="grid gap-3 rounded-lg border border-border bg-surface p-4 sm:grid-cols-[1fr_2fr_auto] sm:items-end"
        >
          {alert ? (
            <div className="sm:col-span-3">
              <FormAlert>{alert}</FormAlert>
            </div>
          ) : null}
          <Field id="board-name" label="Board name" error={errors.name}>
            <TextInput id="board-name" name="name" required maxLength={100} />
          </Field>
          <Field
            id="board-columns"
            label="Columns"
            hint="Separate with commas. Leave empty for To do, In progress, Done."
            error={
              errors.columns ?? Object.entries(errors).find(([k]) => k.startsWith('columns.'))?.[1]
            }
          >
            <TextInput id="board-columns" name="columns" placeholder="Booked, On site, Invoiced" />
          </Field>
          <PrimaryButton pending={pending}>Create board</PrimaryButton>
        </form>
      ) : null}
      {boards.length === 0 ? (
        <EmptyState icon={<Columns3 className="size-8" />} title="No boards">
          {archived
            ? 'Archived boards appear here.'
            : 'Create a board to track projects through your stages.'}
        </EmptyState>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {boards.map((b) => (
            <li
              key={b.id}
              data-testid="project-board"
              className="rounded-lg border border-border bg-surface p-4"
            >
              <div className="flex items-start justify-between gap-2">
                <Link
                  href={`/app/projects/boards/${b.id}`}
                  className="font-medium text-brand underline"
                >
                  {b.name}
                </Link>
                {archived && canManage ? (
                  <button type="button" className={secondaryButton} onClick={() => void restore(b)}>
                    Restore
                  </button>
                ) : null}
              </div>
              <p className="mt-2 text-caption text-secondary">
                {b.columns.map((c) => `${c.name} ${c.count}`).join(' · ')}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
