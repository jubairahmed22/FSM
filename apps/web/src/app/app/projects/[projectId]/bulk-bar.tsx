'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Album, BulkResult, ProjectSummary } from '@fsm/contracts';
import { MEDIA_CATEGORIES } from '@fsm/domain';
import { useFeedback } from '@/components/feedback';
import { ReasonDialog } from '@/components/reason-dialog';
import { secondaryButton } from '@/components/ui';
import { getJson, sendJson } from '@/lib/client-api';
import { CATEGORY_LABELS } from '../labels';

const field = 'h-9 rounded-md border border-border-strong bg-surface px-2 text-body font-normal';
const small = `${secondaryButton} h-9`;

/**
 * Actions over the selected items (VIS-013). The server authorizes each item on its own, so
 * the result says how many changed and why any were skipped.
 */
export function BulkBar({
  organizationId,
  projectId,
  selected,
  albums,
  currentAlbum,
  canMove,
  canArchive,
  onSelectAll,
  onClear,
  onDone,
}: {
  organizationId: string;
  projectId: string;
  selected: string[];
  albums: Album[];
  currentAlbum: Album | null;
  canMove: boolean;
  canArchive: boolean;
  onSelectAll: () => void;
  onClear: () => void;
  onDone: () => void;
}) {
  const { toast } = useFeedback();
  const [busy, setBusy] = useState(false);
  const [tags, setTags] = useState('');
  const [category, setCategory] = useState('');
  const [album, setAlbum] = useState('');
  const [asking, setAsking] = useState<'archive' | 'move' | null>(null);
  const n = selected.length;

  async function run(body: Record<string, unknown>, verb: string) {
    setBusy(true);
    const result = await sendJson<BulkResult>(
      '/api/v1/media/bulk-actions',
      { ...body, mediaIds: selected },
      { organizationId },
    );
    setBusy(false);
    setAsking(null);
    if (!result.ok) return toast(result.problem.detail ?? 'Nothing was changed.', 'error');
    const { succeeded, failed } = result.data;
    const done = `${verb} ${succeeded.length} ${succeeded.length === 1 ? 'item' : 'items'}.`;
    if (failed.length === 0) toast(done);
    else toast(`${done} ${failed.length} skipped: ${failed[0]!.message}`, 'error');
    onDone();
  }

  return (
    <div
      role="region"
      aria-label="Selected items"
      className="mb-3 grid gap-3 rounded-md border border-brand bg-surface-muted p-3"
    >
      <div className="flex flex-wrap items-center gap-3 text-label">
        <span className="font-semibold" aria-live="polite">
          {n} selected
        </span>
        <button type="button" onClick={onSelectAll} className="text-brand underline">
          Select all shown
        </button>
        {n > 0 ? (
          <button type="button" onClick={onClear} className="text-brand underline">
            Clear selection
          </button>
        ) : null}
      </div>
      {n > 0 ? (
        <div className="flex flex-wrap items-end gap-3">
          <form
            className="flex items-end gap-1"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              const names = tags
                .split(',')
                .map((t) => t.trim())
                .filter(Boolean);
              if (names.length)
                void run({ action: 'tag', tags: names }, 'Tagged').then(() => setTags(''));
            }}
          >
            <label className="grid gap-1 text-label font-medium">
              Add tags
              <input
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                maxLength={200}
                className={`${field} w-40`}
              />
            </label>
            <button type="submit" disabled={busy} className={small}>
              Tag
            </button>
          </form>
          <div className="flex items-end gap-1">
            <label className="grid gap-1 text-label font-medium">
              Set category
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className={field}
              >
                <option value="">None</option>
                {MEDIA_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABELS[c]}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={busy}
              className={small}
              onClick={() =>
                void run({ action: 'set_category', category: category || null }, 'Updated')
              }
            >
              Apply
            </button>
          </div>
          {albums.length > 0 ? (
            <div className="flex items-end gap-1">
              <label className="grid gap-1 text-label font-medium">
                Album
                <select value={album} onChange={(e) => setAlbum(e.target.value)} className={field}>
                  <option value="">Choose…</option>
                  {albums.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                disabled={busy || !album}
                className={small}
                onClick={() => void run({ action: 'add_to_album', albumId: album }, 'Added')}
              >
                Add to album
              </button>
            </div>
          ) : null}
          {currentAlbum ? (
            <button
              type="button"
              disabled={busy}
              className={small}
              onClick={() =>
                void run({ action: 'remove_from_album', albumId: currentAlbum.id }, 'Removed')
              }
            >
              Remove from {currentAlbum.name}
            </button>
          ) : null}
          {canMove ? (
            <button
              type="button"
              disabled={busy}
              className={small}
              onClick={() => setAsking('move')}
            >
              Move…
            </button>
          ) : null}
          {canArchive ? (
            <button
              type="button"
              disabled={busy}
              className={`${small} text-danger`}
              onClick={() => setAsking('archive')}
            >
              Archive…
            </button>
          ) : null}
        </div>
      ) : (
        <p className="text-label text-secondary">Choose photos, videos or files below.</p>
      )}
      {asking === 'archive' ? (
        <ReasonDialog
          title={`Archive ${n} ${n === 1 ? 'item' : 'items'}?`}
          hint="They disappear from the project. Originals are kept for the record."
          confirmLabel="Archive"
          onCancel={() => setAsking(null)}
          onSubmit={(reason) => void run({ action: 'archive', reason }, 'Archived')}
        />
      ) : null}
      {asking === 'move' ? (
        <BulkMoveDialog
          organizationId={organizationId}
          projectId={projectId}
          count={n}
          onCancel={() => setAsking(null)}
          onSubmit={(target, reason) =>
            void run({ action: 'move', projectId: target, reason }, 'Moved')
          }
        />
      ) : null}
    </div>
  );
}

function BulkMoveDialog({
  organizationId,
  projectId,
  count,
  onCancel,
  onSubmit,
}: {
  organizationId: string;
  projectId: string;
  count: number;
  onCancel: () => void;
  onSubmit: (projectId: string, reason: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  useEffect(() => {
    ref.current?.showModal();
    void getJson<{ data: ProjectSummary[] }>('/api/v1/projects?limit=100', organizationId).then(
      (r) => setProjects(r.ok ? r.data.data.filter((p) => p.id !== projectId) : []),
    );
  }, [organizationId, projectId]);
  return (
    <dialog
      ref={ref}
      aria-labelledby="bulk-move-title"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      className="m-auto w-full max-w-md rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40"
    >
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          onSubmit(String(form.get('project') ?? ''), String(form.get('reason') ?? ''));
        }}
      >
        <h2 id="bulk-move-title" className="text-title-sm font-semibold">
          Move {count} {count === 1 ? 'item' : 'items'} to another project
        </h2>
        <label className="grid gap-1 text-label font-medium">
          Project
          <select
            name="project"
            required
            className="h-10 rounded-md border border-border-strong bg-surface px-2 text-body font-normal"
          >
            {projects === null ? <option value="">Loading…</option> : null}
            {projects?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} — {p.customer.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-label font-medium">
          Reason
          <textarea
            name="reason"
            required
            rows={2}
            maxLength={500}
            className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body font-normal"
          />
        </label>
        <p className="text-caption text-secondary">
          Saved in both projects’ activity. Items leave this project’s albums and pairs.
        </p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={secondaryButton}>
            Cancel
          </button>
          <button
            type="submit"
            disabled={!projects?.length}
            className="inline-flex h-10 items-center rounded-md bg-brand px-4 font-medium text-brand-contrast hover:bg-brand-hover disabled:opacity-60"
          >
            Move
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** Create or rename an album. */
export function AlbumDialog({
  organizationId,
  projectId,
  album,
  onCancel,
  onSaved,
}: {
  organizationId: string;
  projectId: string;
  album: Album | null;
  onCancel: () => void;
  onSaved: (album: Album) => void;
}) {
  const { toast } = useFeedback();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const body = {
      name: String(form.get('name') ?? ''),
      description: String(form.get('description') ?? ''),
    };
    const result = album
      ? await sendJson<Album>(
          `/api/v1/albums/${album.id}`,
          { ...body, version: album.version },
          { organizationId, method: 'PATCH' },
        )
      : await sendJson<Album>(`/api/v1/projects/${projectId}/albums`, body, { organizationId });
    if (result.ok) onSaved(result.data);
    else toast(result.problem.detail ?? 'Album not saved.', 'error');
  }
  return (
    <dialog
      ref={ref}
      aria-labelledby="album-title"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      className="m-auto w-full max-w-md rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40"
    >
      <form onSubmit={submit} className="grid gap-3">
        <h2 id="album-title" className="text-title-sm font-semibold">
          {album ? 'Rename album' : 'New album'}
        </h2>
        <label className="grid gap-1 text-label font-medium">
          Album name
          <input
            name="name"
            required
            maxLength={80}
            defaultValue={album?.name}
            className="h-10 rounded-md border border-border-strong bg-surface px-3 text-body font-normal"
          />
        </label>
        <label className="grid gap-1 text-label font-medium">
          Description
          <textarea
            name="description"
            maxLength={1000}
            rows={2}
            defaultValue={album?.description}
            className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body font-normal"
          />
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={secondaryButton}>
            Cancel
          </button>
          <button
            type="submit"
            className="inline-flex h-10 items-center rounded-md bg-brand px-4 font-medium text-brand-contrast hover:bg-brand-hover"
          >
            {album ? 'Save' : 'Create album'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
