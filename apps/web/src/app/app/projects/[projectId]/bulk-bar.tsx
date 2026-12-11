'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import type {
  AddReportPhotosResult,
  Album,
  BulkDownloadResult,
  BulkResult,
  ProjectSummary,
  Report,
  ReportSummary,
} from '@fsm/contracts';
import { MEDIA_CATEGORIES } from '@fsm/domain';
import { useFeedback } from '@/components/feedback';
import { ReasonDialog } from '@/components/reason-dialog';
import { ShareDialog } from '@/components/share-dialog';
import { primaryButton, secondaryButton } from '@/components/ui';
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
  projectName,
  selected,
  photoIds,
  albums,
  currentAlbum,
  canMove,
  canArchive,
  canShare,
  canReport,
  onSelectAll,
  onClear,
  onDone,
}: {
  organizationId: string;
  projectId: string;
  projectName: string;
  selected: string[];
  /** The selected items that are photos: only photos can be shared or put in a report. */
  photoIds: string[];
  albums: Album[];
  currentAlbum: Album | null;
  canMove: boolean;
  canArchive: boolean;
  canShare: boolean;
  canReport: boolean;
  onSelectAll: () => void;
  onClear: () => void;
  onDone: () => void;
}) {
  const { toast } = useFeedback();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [tags, setTags] = useState('');
  const [category, setCategory] = useState('');
  const [album, setAlbum] = useState('');
  const [asking, setAsking] = useState<'archive' | 'move' | 'share' | 'report' | null>(null);
  const n = selected.length;
  const photos = photoIds.length;
  const notPhotos = n - photos;

  /** Signs each original, then starts the downloads one after another. */
  async function download() {
    setBusy(true);
    const result = await sendJson<BulkDownloadResult>(
      '/api/v1/media/bulk-download',
      { mediaIds: selected },
      { organizationId },
    );
    setBusy(false);
    if (!result.ok) return toast(result.problem.detail ?? 'Nothing could be downloaded.', 'error');
    const { files, failed } = result.data;
    const done = `Downloading ${files.length} ${files.length === 1 ? 'file' : 'files'}.`;
    if (failed.length === 0) toast(done);
    else toast(`${done} ${failed.length} skipped: ${failed[0]!.message}`, 'error');
    // The links are on another origin, so a link click would leave the page; a hidden frame
    // per file lets the browser save each attachment and keeps this page open.
    for (const file of files) {
      const frame = document.createElement('iframe');
      frame.hidden = true;
      frame.title = file.fileName;
      frame.src = file.url;
      document.body.append(frame);
      setTimeout(() => frame.remove(), 60_000);
      await new Promise((r) => setTimeout(r, 250));
    }
  }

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
          <button type="button" disabled={busy} className={small} onClick={() => void download()}>
            Download
          </button>
          {canShare ? (
            <button
              type="button"
              disabled={busy || photos === 0}
              className={small}
              onClick={() => setAsking('share')}
            >
              Share…
            </button>
          ) : null}
          {canReport ? (
            <button
              type="button"
              disabled={busy || photos === 0}
              className={small}
              onClick={() => setAsking('report')}
            >
              Add to report…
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
      {n > 0 && notPhotos > 0 && (canShare || canReport) ? (
        <p className="text-caption text-secondary" data-testid="bulk-photo-note">
          Only photos can be shared or put in a report; {notPhotos} other{' '}
          {notPhotos === 1 ? 'item is' : 'items are'} left out.
        </p>
      ) : null}
      {asking === 'share' ? (
        <ShareDialog
          organizationId={organizationId}
          projectId={projectId}
          target={{ kind: 'gallery', items: photoIds.map((mediaId) => ({ mediaId })) }}
          defaultTitle={`Photos: ${projectName}`}
          onCancel={() => setAsking(null)}
          onCreated={() => router.refresh()}
        />
      ) : null}
      {asking === 'report' ? (
        <AddToReportDialog
          organizationId={organizationId}
          projectId={projectId}
          projectName={projectName}
          photoIds={photoIds}
          onCancel={() => setAsking(null)}
        />
      ) : null}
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

const NEW_REPORT = 'new';

/**
 * VIS-013: puts the chosen photos at the end of an existing report, or starts a new one with
 * them. Photos already in the report are left where they are.
 */
function AddToReportDialog({
  organizationId,
  projectId,
  projectName,
  photoIds,
  onCancel,
}: {
  organizationId: string;
  projectId: string;
  projectName: string;
  photoIds: string[];
  onCancel: () => void;
}) {
  const { toast } = useFeedback();
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const [reports, setReports] = useState<ReportSummary[] | null>(null);
  const [choice, setChoice] = useState(NEW_REPORT);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    ref.current?.showModal();
    void getJson<{ data: ReportSummary[] }>(
      `/api/v1/projects/${projectId}/reports`,
      organizationId,
    ).then((r) => {
      const list = r.ok ? r.data.data : [];
      setReports(list);
      if (list[0]) setChoice(list[0].id);
    });
  }, [organizationId, projectId]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setFailure(null);
    if (choice === NEW_REPORT) {
      const created = await sendJson<Report>(
        `/api/v1/projects/${projectId}/reports`,
        {
          template: 'progress',
          title: String(form.get('title') ?? ''),
          items: photoIds.slice(0, 60).map((mediaId) => ({ kind: 'photo', mediaId })),
        },
        { organizationId },
      );
      setBusy(false);
      if (!created.ok) return setFailure(created.problem.detail ?? 'The report was not created.');
      return router.push(`/app/reports/${created.data.id}`);
    }
    const current = await getJson<Report>(`/api/v1/reports/${choice}`, organizationId);
    if (!current.ok) {
      setBusy(false);
      return setFailure('That report could not be opened.');
    }
    const result = await sendJson<AddReportPhotosResult>(
      `/api/v1/reports/${choice}/photos`,
      { mediaIds: photoIds, version: current.data.version },
      { organizationId },
    );
    setBusy(false);
    if (!result.ok) return setFailure(result.problem.detail ?? 'No photos were added.');
    const { added, skipped } = result.data;
    const done = `Added ${added.length} ${added.length === 1 ? 'photo' : 'photos'} to ${result.data.report.title}.`;
    if (skipped.length === 0) toast(done);
    else toast(`${done} ${skipped.length} skipped: ${skipped[0]!.message}`, 'error');
    onCancel();
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="add-to-report-title"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      className="m-auto w-full max-w-md rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40"
    >
      <form className="grid gap-3" onSubmit={submit}>
        <h2 id="add-to-report-title" className="text-title-sm font-semibold">
          Add {photoIds.length} {photoIds.length === 1 ? 'photo' : 'photos'} to a report
        </h2>
        <label className="grid gap-1 text-label font-medium">
          Report
          <select
            value={choice}
            onChange={(e) => setChoice(e.target.value)}
            disabled={reports === null}
            className="h-10 rounded-md border border-border-strong bg-surface px-2 text-body font-normal"
          >
            {reports?.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title} ({r.itemCount} {r.itemCount === 1 ? 'item' : 'items'})
              </option>
            ))}
            <option value={NEW_REPORT}>New report…</option>
          </select>
        </label>
        {choice === NEW_REPORT ? (
          <label className="grid gap-1 text-label font-medium">
            Report title
            <input
              name="title"
              required
              maxLength={200}
              defaultValue={`Photos: ${projectName}`}
              className="h-10 rounded-md border border-border-strong bg-surface px-3 text-body font-normal"
            />
          </label>
        ) : (
          <p className="text-caption text-secondary">
            Photos go at the end. Ones already in the report stay where they are.
          </p>
        )}
        {failure ? (
          <p role="alert" className="text-label text-danger">
            {failure}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={secondaryButton}>
            Cancel
          </button>
          <button type="submit" disabled={busy || reports === null} className={primaryButton}>
            {choice === NEW_REPORT ? 'Create report' : 'Add photos'}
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
