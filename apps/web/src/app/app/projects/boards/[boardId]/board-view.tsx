'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import type { ProjectBoard, ProjectSummary } from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
import { secondaryButton } from '@/components/ui';
import { getJson, sendJson } from '@/lib/client-api';

const iconButton =
  'inline-flex size-8 items-center justify-center rounded-md border border-border hover:bg-surface-muted disabled:opacity-40';

type EditColumn = { key: string; id?: string; name: string };

/**
 * VIS-014: a board's columns and cards. Every move works from the keyboard: each card has a
 * column picker and up/down buttons, so dragging is never required.
 */
export function BoardView({
  organizationId,
  initial,
  canManage,
}: {
  organizationId: string;
  initial: ProjectBoard;
  canManage: boolean;
}) {
  const router = useRouter();
  const { toast, confirm } = useFeedback();
  const [board, setBoard] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<ProjectSummary[] | null>(null);
  const [addTo, setAddTo] = useState(initial.columns[0]?.id ?? '');
  const [editing, setEditing] = useState<{ name: string; columns: EditColumn[] } | null>(null);
  const base = `/api/v1/project-boards/${board.id}`;

  const cardsIn = (columnId: string) =>
    board.cards.filter((c) => c.columnId === columnId).sort((a, b) => a.position - b.position);

  async function place(projectId: string, columnId: string, position?: number, message?: string) {
    setBusy(true);
    const r = await sendJson<ProjectBoard>(
      `${base}/cards`,
      { projectId, columnId, position },
      { organizationId },
    );
    setBusy(false);
    if (r.ok) {
      setBoard(r.data);
      if (message) toast(message);
    } else toast(r.problem.detail ?? 'The card was not moved.', 'error');
  }

  async function remove(projectId: string, name: string) {
    setBusy(true);
    const r = await sendJson<ProjectBoard>(`${base}/cards/${projectId}`, undefined, {
      method: 'DELETE',
      organizationId,
    });
    setBusy(false);
    if (r.ok) {
      setBoard(r.data);
      toast(`${name} taken off the board.`);
    } else toast(r.problem.detail ?? 'Not removed.', 'error');
  }

  async function search(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const params = new URLSearchParams({ limit: '10' });
    if (query.trim()) params.set('q', query.trim());
    const r = await getJson<{ data: ProjectSummary[] }>(
      `/api/v1/projects?${params}`,
      organizationId,
    );
    setFound(r.ok ? r.data.data : []);
  }

  async function saveBoard(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editing) return;
    const r = await sendJson<ProjectBoard>(
      base,
      {
        name: editing.name,
        columns: editing.columns.map((c) => (c.id ? { id: c.id, name: c.name } : { name: c.name })),
        version: board.version,
      },
      { method: 'PATCH', organizationId },
    );
    if (r.ok) {
      setBoard(r.data);
      setEditing(null);
      toast('Board saved.');
      router.refresh();
    } else toast(r.problem.detail ?? r.problem.errors?.[0]?.message ?? 'Not saved.', 'error');
  }

  async function archive() {
    if (
      !(await confirm({
        title: `Archive “${board.name}”?`,
        body: 'Its cards are kept, and the projects are not changed. You can restore it later.',
        confirmLabel: 'Archive board',
      }))
    ) {
      return;
    }
    const r = await sendJson<ProjectBoard>(
      `${base}/archive`,
      { version: board.version },
      { organizationId },
    );
    if (r.ok) {
      toast('Board archived.');
      router.push('/app/projects/boards');
    } else toast(r.problem.detail ?? 'Not archived.', 'error');
  }

  const onBoard = new Set(board.cards.map((c) => c.project.id));
  const moveColumn = (i: number, delta: number) =>
    setEditing((e) => {
      if (!e) return e;
      const columns = [...e.columns];
      const [col] = columns.splice(i, 1);
      columns.splice(i + delta, 0, col!);
      return { ...e, columns };
    });

  return (
    <div className="grid gap-4">
      {canManage ? (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <form
            onSubmit={search}
            role="search"
            aria-label="Add projects"
            className="flex flex-wrap items-end gap-2"
          >
            <label className="flex flex-col gap-1 text-label font-medium">
              Find a project
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Project, job number or customer"
                className="h-10 w-64 rounded-md border border-border-strong bg-surface px-3 text-body font-normal"
              />
            </label>
            <label className="flex flex-col gap-1 text-label font-medium">
              Add to
              <select
                value={addTo}
                onChange={(e) => setAddTo(e.target.value)}
                className="h-10 rounded-md border border-border-strong bg-surface px-2 text-body font-normal"
              >
                {board.columns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className={secondaryButton}>
              Find
            </button>
          </form>
          <div className="flex gap-2">
            <button
              type="button"
              className={secondaryButton}
              onClick={() =>
                setEditing({
                  name: board.name,
                  columns: board.columns.map((c) => ({ key: c.id, id: c.id, name: c.name })),
                })
              }
            >
              Edit board
            </button>
            <button type="button" className={secondaryButton} onClick={() => void archive()}>
              Archive board
            </button>
          </div>
        </div>
      ) : null}

      {found ? (
        <section
          aria-label="Search results"
          className="rounded-lg border border-border bg-surface p-3"
        >
          {found.length === 0 ? (
            <p className="text-label text-secondary">No projects match.</p>
          ) : (
            <ul className="grid gap-2">
              {found.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2 text-label">
                  <span>
                    {p.name} <span className="text-secondary">· {p.customer.name}</span>
                  </span>
                  {onBoard.has(p.id) ? (
                    <span className="text-caption text-secondary">On this board</span>
                  ) : (
                    <button
                      type="button"
                      disabled={busy || !addTo}
                      className={secondaryButton}
                      aria-label={`Add ${p.name} to the board`}
                      onClick={() =>
                        void place(p.id, addTo, undefined, `${p.name} added to the board.`)
                      }
                    >
                      <Plus aria-hidden="true" className="size-4" />
                      Add
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {editing ? (
        <form
          onSubmit={saveBoard}
          aria-label="Edit board"
          className="grid gap-3 rounded-lg border border-border bg-surface p-4"
        >
          <label className="flex flex-col gap-1 text-label font-medium">
            Board name
            <input
              value={editing.name}
              onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              required
              maxLength={100}
              className="h-10 rounded-md border border-border-strong bg-surface px-3 text-body font-normal"
            />
          </label>
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-label font-medium">Columns, in order</legend>
            {editing.columns.map((c, i) => (
              <div key={c.key} className="flex items-center gap-2">
                <input
                  aria-label={`Column ${i + 1} name`}
                  value={c.name}
                  required
                  maxLength={60}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      columns: editing.columns.map((x, j) =>
                        j === i ? { ...x, name: e.target.value } : x,
                      ),
                    })
                  }
                  className="h-9 min-w-0 flex-1 rounded-md border border-border-strong bg-surface px-2 text-body"
                />
                <button
                  type="button"
                  className={iconButton}
                  aria-label={`Move column ${c.name} up`}
                  disabled={i === 0}
                  onClick={() => moveColumn(i, -1)}
                >
                  <ArrowUp aria-hidden="true" className="size-4" />
                </button>
                <button
                  type="button"
                  className={iconButton}
                  aria-label={`Move column ${c.name} down`}
                  disabled={i === editing.columns.length - 1}
                  onClick={() => moveColumn(i, 1)}
                >
                  <ArrowDown aria-hidden="true" className="size-4" />
                </button>
                <button
                  type="button"
                  className={iconButton}
                  aria-label={`Remove column ${c.name}`}
                  disabled={editing.columns.length === 1}
                  onClick={() =>
                    setEditing({ ...editing, columns: editing.columns.filter((_, j) => j !== i) })
                  }
                >
                  <X aria-hidden="true" className="size-4" />
                </button>
              </div>
            ))}
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={secondaryButton}
              disabled={editing.columns.length >= 12}
              onClick={() =>
                setEditing({
                  ...editing,
                  columns: [...editing.columns, { key: crypto.randomUUID(), name: '' }],
                })
              }
            >
              Add column
            </button>
            <button type="submit" className={secondaryButton}>
              Save board
            </button>
            <button type="button" className={secondaryButton} onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      <div className="flex gap-4 overflow-x-auto pb-2">
        {board.columns.map((column) => {
          const cards = cardsIn(column.id);
          return (
            <section
              key={column.id}
              aria-labelledby={`board-column-${column.id}`}
              data-testid="board-column"
              className="flex w-72 shrink-0 flex-col gap-2 rounded-lg border border-border bg-surface-muted p-3"
            >
              <h2
                id={`board-column-${column.id}`}
                className="flex items-baseline justify-between text-label font-semibold"
              >
                <span className="truncate">{column.name}</span>
                <span className="text-caption font-normal text-secondary">{column.count}</span>
              </h2>
              {cards.length === 0 ? (
                <p className="text-caption text-secondary">No projects.</p>
              ) : (
                <ul className="grid gap-2">
                  {cards.map((card, i) => (
                    <li
                      key={card.project.id}
                      data-testid="board-card"
                      className="grid gap-2 rounded-md border border-border bg-surface p-2"
                    >
                      <Link
                        href={`/app/projects/${card.project.id}`}
                        className="font-medium text-brand hover:underline"
                      >
                        {card.project.name}
                      </Link>
                      <span className="text-caption text-secondary">
                        {card.project.customer.name}
                        {card.project.archivedAt ? ' · archived' : ''}
                      </span>
                      {canManage ? (
                        <div className="flex items-center gap-1">
                          <select
                            aria-label={`Move ${card.project.name} to`}
                            value={column.id}
                            disabled={busy}
                            onChange={(e) => {
                              const to = board.columns.find((c) => c.id === e.target.value);
                              void place(
                                card.project.id,
                                e.target.value,
                                undefined,
                                `${card.project.name} moved to ${to?.name ?? 'another column'}.`,
                              );
                            }}
                            className="h-8 min-w-0 flex-1 rounded-md border border-border-strong bg-surface px-1 text-label"
                          >
                            {board.columns.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            className={iconButton}
                            aria-label={`Move ${card.project.name} up`}
                            disabled={busy || i === 0}
                            onClick={() => void place(card.project.id, column.id, i - 1)}
                          >
                            <ArrowUp aria-hidden="true" className="size-4" />
                          </button>
                          <button
                            type="button"
                            className={iconButton}
                            aria-label={`Move ${card.project.name} down`}
                            disabled={busy || i === cards.length - 1}
                            onClick={() => void place(card.project.id, column.id, i + 1)}
                          >
                            <ArrowDown aria-hidden="true" className="size-4" />
                          </button>
                          <button
                            type="button"
                            className={iconButton}
                            aria-label={`Take ${card.project.name} off the board`}
                            disabled={busy}
                            onClick={() => void remove(card.project.id, card.project.name)}
                          >
                            <X aria-hidden="true" className="size-4" />
                          </button>
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
              {column.count > cards.length ? (
                <p className="text-caption text-secondary">
                  {column.count - cards.length} more you cannot see
                </p>
              ) : null}
            </section>
          );
        })}
      </div>
    </div>
  );
}
