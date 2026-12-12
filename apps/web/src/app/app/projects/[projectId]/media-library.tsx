'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  Search,
  Upload,
} from 'lucide-react';
import type { Album, Media, MediaTagSummary, Project, UploadSession } from '@fsm/contracts';
import {
  checkMediaUpload,
  isMediaContentType,
  MEDIA_CATEGORIES,
  type MediaCategory,
  type MediaContentType,
} from '@fsm/domain';
import { useFeedback } from '@/components/feedback';
import { useDisplayFormat } from '@/components/display-format';
import { secondaryButton } from '@/components/ui';
import { getJson, sendJson } from '@/lib/client-api';
import { CATEGORY_LABELS, FAILURE_LABELS } from '../labels';
import { AlbumDialog, BulkBar } from './bulk-bar';
import { MediaViewer } from './media-viewer';

const ACCEPT =
  'image/jpeg,image/png,image/webp,image/heic,.heic,video/mp4,video/quicktime,video/webm,application/pdf';

type QueueState = 'checking' | 'uploading' | 'confirming' | 'done' | 'failed';
interface QueueItem {
  /** Client-generated asset id: a retry reuses it, so the server never makes a duplicate. */
  id: string;
  file: File;
  contentType: MediaContentType | null;
  state: QueueState;
  error?: string;
}

const STATE_LABELS: Record<QueueState, string> = {
  checking: 'Preparing',
  uploading: 'Uploading',
  confirming: 'Checking',
  done: 'Uploaded',
  failed: 'Failed',
};

/** Browsers leave `type` empty for some formats (often HEIC). */
function contentTypeOf(file: File): MediaContentType | null {
  if (isMediaContentType(file.type)) return file.type;
  if (/\.heic$/i.test(file.name)) return 'image/heic';
  if (/\.mov$/i.test(file.name)) return 'video/quicktime';
  return null;
}

async function sha256(file: File) {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

type Filters = {
  kind: string;
  category: string;
  tagId: string;
  q: string;
  albumId: string;
  /** 'true' shows archived items instead (VIS-034; needs media.delete). */
  archived: string;
};
const NO_FILTERS: Filters = { kind: '', category: '', tagId: '', q: '', albumId: '', archived: '' };

const KIND_FILTERS = [
  ['', 'All'],
  ['photo', 'Photos'],
  ['video', 'Videos'],
  ['document', 'Files'],
] as const;

/**
 * PRD v1.1 C.5 photos & videos: upload straight to storage (VIS-001), see each file's state
 * (pending / uploading / synced / failed), filter by type and category and open the viewer.
 */
export function MediaLibrary({
  organizationId,
  project,
  initial,
  canUpload,
  canMove,
  canArchive,
  canComment,
  canManageMedia,
  canFillEquipment,
  canShare,
  canReport,
  initialOpen,
}: {
  organizationId: string;
  project: Project;
  initial: { data: Media[]; nextCursor: string | null };
  canUpload: boolean;
  canMove: boolean;
  canArchive: boolean;
  canComment: boolean;
  canManageMedia: boolean;
  canFillEquipment: boolean;
  canShare: boolean;
  canReport: boolean;
  /** A media id to open on arrival, e.g. from the company feed. */
  initialOpen?: string;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const dates = useDisplayFormat();
  const [items, setItems] = useState(initial.data);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [search, setSearch] = useState('');
  const [tags, setTags] = useState<MediaTagSummary[]>([]);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [uploadCategory, setUploadCategory] = useState<MediaCategory | ''>('');
  const [uploadVisit, setUploadVisit] = useState('');
  const [open, setOpen] = useState<string | null>(
    initialOpen && initial.data.some((m) => m.id === initialOpen) ? initialOpen : null,
  );
  const [albums, setAlbums] = useState<Album[]>([]);
  const [albumDialog, setAlbumDialog] = useState<Album | 'new' | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const { confirm } = useFeedback();
  const filesInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const base = `/api/v1/projects/${project.id}/media`;
  const photoKinds = new Set(items.filter((m) => m.kind === 'photo').map((m) => m.id));

  const load = useCallback(
    async (next: Filters, after?: string) => {
      const params = new URLSearchParams({ limit: '48' });
      for (const [key, value] of Object.entries(next)) if (value) params.set(key, value);
      if (after) params.set('cursor', after);
      const result = await getJson<{ data: Media[]; nextCursor: string | null }>(
        `${base}?${params}`,
        organizationId,
      );
      if (!result.ok) return toast('Photos could not be loaded. Try again.', 'error');
      setItems((current) => (after ? [...current, ...result.data.data] : result.data.data));
      setCursor(result.data.nextCursor);
    },
    [base, organizationId, toast],
  );

  const refreshTags = useCallback(
    () =>
      void getJson<{ data: MediaTagSummary[] }>('/api/v1/media-tags', organizationId).then((r) =>
        setTags(r.ok ? r.data.data : []),
      ),
    [organizationId],
  );
  useEffect(refreshTags, [refreshTags]);

  const refreshAlbums = useCallback(
    () =>
      void getJson<{ data: Album[] }>(`/api/v1/projects/${project.id}/albums`, organizationId).then(
        (r) => setAlbums(r.ok ? r.data.data : []),
      ),
    [organizationId, project.id],
  );
  useEffect(refreshAlbums, [refreshAlbums]);
  const currentAlbum = albums.find((a) => a.id === filters.albumId) ?? null;
  const showArchived = filters.archived === 'true';
  // Uploads finish asynchronously; one that ends while archived items are shown stays out of that list.
  const showingArchived = useRef(showArchived);
  useEffect(() => {
    showingArchived.current = showArchived;
  }, [showArchived]);

  async function archiveAlbum(album: Album) {
    const ok = await confirm({
      title: `Archive the album “${album.name}”?`,
      body: 'Its photos stay in the project.',
      confirmLabel: 'Archive',
    });
    if (!ok) return;
    const result = await sendJson<Album>(
      `/api/v1/albums/${album.id}/archive`,
      { version: album.version },
      { organizationId },
    );
    if (!result.ok) return toast(result.problem.detail ?? 'Not archived.', 'error');
    filter({ albumId: '' });
    refreshAlbums();
  }

  const toggle = (id: string) =>
    setSelected((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));

  function filter(patch: Partial<Filters>) {
    const next = { ...filters, ...patch };
    setFilters(next);
    void load(next);
  }

  // Files still being checked by the worker are refreshed until they settle.
  const processing = items.filter((m) => m.status === 'processing').map((m) => m.id);
  const processingKey = processing.join(',');
  useEffect(() => {
    if (!processingKey) return;
    let tries = 0;
    const timer = setInterval(async () => {
      tries++;
      for (const id of processingKey.split(',')) {
        const result = await getJson<Media>(`/api/v1/media/${id}`, organizationId);
        if (result.ok && result.data.status !== 'processing') {
          setItems((current) => current.map((m) => (m.id === id ? result.data : m)));
        }
      }
      if (tries >= 30) clearInterval(timer);
    }, 2000);
    return () => clearInterval(timer);
  }, [processingKey, organizationId]);

  const update = (id: string, patch: Partial<QueueItem>) =>
    setQueue((q) => q.map((item) => (item.id === id ? { ...item, ...patch } : item)));

  async function send(item: QueueItem) {
    const fail = (error: string) => update(item.id, { state: 'failed', error });
    if (!item.contentType) return fail('This type of file cannot be uploaded.');
    const problem = checkMediaUpload(item.contentType, item.file.size);
    if (problem === 'too_large') return fail('This file is larger than the limit for its type.');
    if (problem) return fail('This file cannot be uploaded.');
    update(item.id, { state: 'checking', error: undefined });
    const session = await sendJson<UploadSession>(
      `${base}/upload-sessions`,
      {
        id: item.id,
        fileName: item.file.name.slice(0, 255) || 'upload',
        contentType: item.contentType,
        sizeBytes: item.file.size,
        checksumSha256: await sha256(item.file),
        category: uploadCategory || null,
        visitId: uploadVisit || null,
        // Device-reported: the file's own timestamp, never invented by the server (VIS-003).
        capturedAt: item.file.lastModified ? new Date(item.file.lastModified).toISOString() : null,
        capturedTzOffsetMinutes: -new Date().getTimezoneOffset(),
        device: navigator.userAgent.slice(0, 200),
      },
      { organizationId },
    );
    if (!session.ok) return fail(session.problem.detail ?? 'The upload could not start.');
    if (session.data.upload) {
      update(item.id, { state: 'uploading' });
      const put = await fetch(session.data.upload.url, {
        method: 'PUT',
        headers: session.data.upload.headers,
        body: item.file,
      }).catch(() => null);
      if (!put?.ok) return fail('The upload was interrupted. Check your connection and retry.');
    }
    update(item.id, { state: 'confirming' });
    const done = await sendJson<Media>(`/api/v1/media/${item.id}/complete`, undefined, {
      organizationId,
    });
    if (!done.ok) return fail(done.problem.detail ?? 'The upload could not be confirmed.');
    if (done.data.status === 'failed') {
      return fail(FAILURE_LABELS[done.data.failureReason ?? ''] ?? 'The file was rejected.');
    }
    update(item.id, { state: 'done' });
    if (showingArchived.current) return;
    setItems((current) => [done.data, ...current.filter((m) => m.id !== done.data.id)]);
  }

  async function add(files: FileList | null) {
    if (!files || files.length === 0) return;
    const added = [...files].map((file) => ({
      id: crypto.randomUUID(),
      file,
      contentType: contentTypeOf(file),
      state: 'checking' as const,
    }));
    setQueue((q) => [...added, ...q.filter((i) => i.state !== 'done')]);
    // One at a time keeps slow connections usable and the order predictable.
    for (const item of added) await send(item);
    router.refresh();
  }

  const active = queue.filter((q) => q.state !== 'done');
  const visitLabel = (id: string | null) => project.visits.find((v) => v.id === id)?.label;
  const index = open ? items.findIndex((m) => m.id === open) : -1;

  return (
    <section
      aria-labelledby="media-heading"
      className="rounded-lg border border-border bg-surface p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="media-heading" className="text-title-sm font-semibold">
          Photos, videos and files
        </h2>
        {canUpload && !showArchived ? (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={secondaryButton}
              onClick={() => cameraInput.current?.click()}
            >
              <Camera aria-hidden="true" className="size-4" />
              Take photo
            </button>
            <button
              type="button"
              className={secondaryButton}
              onClick={() => filesInput.current?.click()}
            >
              <Upload aria-hidden="true" className="size-4" />
              Add files
            </button>
            <input
              ref={cameraInput}
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => {
                void add(e.target.files);
                e.target.value = '';
              }}
            />
            <input
              ref={filesInput}
              type="file"
              multiple
              accept={ACCEPT}
              aria-label="Choose photos, videos or files to upload"
              data-testid="media-file-input"
              className="sr-only"
              onChange={(e) => {
                void add(e.target.files);
                e.target.value = '';
              }}
            />
          </div>
        ) : null}
      </div>

      {canUpload && !showArchived ? (
        <div className="mb-4 flex flex-wrap gap-3 rounded-md bg-surface-muted p-3">
          <label className="flex flex-col gap-1 text-label font-medium">
            Category for new uploads
            <select
              value={uploadCategory}
              onChange={(e) => setUploadCategory(e.target.value as MediaCategory | '')}
              className="h-10 rounded-md border border-border-strong bg-surface px-2 text-body font-normal"
            >
              <option value="">None</option>
              {MEDIA_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
          </label>
          {project.visits.length > 0 ? (
            <label className="flex flex-col gap-1 text-label font-medium">
              Visit
              <select
                value={uploadVisit}
                onChange={(e) => setUploadVisit(e.target.value)}
                className="h-10 rounded-md border border-border-strong bg-surface px-2 text-body font-normal"
              >
                <option value="">Not linked to a visit</option>
                {project.visits.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                    {v.startAt ? ` · ${dates.date(v.startAt)}` : ''}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
      ) : null}

      <ul aria-live="polite" aria-label="Uploads" className="mb-4 grid gap-2 empty:hidden">
        {active.map((q) => (
          <li
            key={q.id}
            data-testid="upload-item"
            className="flex flex-wrap items-center gap-3 rounded-md border border-border px-3 py-2 text-label"
          >
            {q.state === 'failed' ? (
              <AlertTriangle aria-hidden="true" className="size-4 text-danger" />
            ) : (
              <Loader2 aria-hidden="true" className="size-4 animate-spin text-secondary" />
            )}
            <span className="min-w-0 flex-1 truncate font-medium">{q.file.name}</span>
            <span className={q.state === 'failed' ? 'text-danger' : 'text-secondary'}>
              {STATE_LABELS[q.state]}
              {q.error ? `: ${q.error}` : ''}
            </span>
            {q.state === 'failed' && q.contentType ? (
              <button type="button" className="text-brand underline" onClick={() => void send(q)}>
                Retry
              </button>
            ) : null}
            {q.state === 'failed' ? (
              <button
                type="button"
                className="text-secondary underline"
                onClick={() => setQueue((all) => all.filter((i) => i.id !== q.id))}
              >
                Dismiss
              </button>
            ) : null}
          </li>
        ))}
      </ul>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        {canArchive ? (
          <button
            type="button"
            aria-pressed={showArchived}
            onClick={() => {
              setSelecting(false);
              setSelected([]);
              filter({ archived: showArchived ? '' : 'true', albumId: '' });
            }}
            className="h-9 rounded-full border border-border px-3 text-label font-medium aria-pressed:border-brand aria-pressed:bg-brand aria-pressed:text-brand-contrast"
          >
            Archived items
          </button>
        ) : null}
        <div
          role="group"
          aria-label="Albums"
          className={`flex flex-wrap gap-1 ${showArchived ? 'hidden' : ''}`}
        >
          <button
            type="button"
            aria-pressed={!filters.albumId}
            onClick={() => filter({ albumId: '' })}
            className="h-9 rounded-full border border-border px-3 text-label font-medium aria-pressed:border-brand aria-pressed:bg-brand aria-pressed:text-brand-contrast"
          >
            All media
          </button>
          {albums.map((a) => (
            <button
              key={a.id}
              type="button"
              aria-pressed={filters.albumId === a.id}
              onClick={() => filter({ albumId: a.id })}
              className="h-9 rounded-full border border-border px-3 text-label font-medium aria-pressed:border-brand aria-pressed:bg-brand aria-pressed:text-brand-contrast"
            >
              {a.name} <span className="font-normal">({a.itemCount})</span>
            </button>
          ))}
        </div>
        {canUpload && !showArchived ? (
          <button
            type="button"
            className="text-label text-brand underline"
            onClick={() => setAlbumDialog('new')}
          >
            New album
          </button>
        ) : null}
        {currentAlbum?.canEdit ? (
          <>
            <button
              type="button"
              className="text-label text-brand underline"
              onClick={() => setAlbumDialog(currentAlbum)}
            >
              Rename album
            </button>
            <button
              type="button"
              className="text-label text-danger underline"
              onClick={() => void archiveAlbum(currentAlbum)}
            >
              Archive album
            </button>
          </>
        ) : null}
        {canComment && !showArchived ? (
          <button
            type="button"
            aria-pressed={selecting}
            onClick={() => {
              setSelecting((v) => !v);
              setSelected([]);
            }}
            className={`${secondaryButton} ml-auto h-9`}
          >
            {selecting ? 'Done selecting' : 'Select'}
          </button>
        ) : null}
      </div>
      {currentAlbum?.description ? (
        <p className="mb-3 text-label text-secondary">{currentAlbum.description}</p>
      ) : null}
      {showArchived ? (
        <p className="mb-3 text-label text-secondary">
          Archived items are hidden from the project and kept for the record. Open one to restore
          it.
        </p>
      ) : null}
      {selecting ? (
        <BulkBar
          organizationId={organizationId}
          projectId={project.id}
          projectName={project.name}
          selected={selected}
          photoIds={selected.filter((id) => photoKinds.has(id))}
          albums={albums}
          currentAlbum={currentAlbum}
          canMove={canMove}
          canArchive={canArchive}
          canShare={canShare}
          canReport={canReport}
          onSelectAll={() =>
            setSelected(items.filter((m) => m.status !== 'failed').map((m) => m.id))
          }
          onClear={() => setSelected([])}
          onDone={() => {
            setSelected([]);
            void load(filters);
            refreshAlbums();
            refreshTags();
            router.refresh();
          }}
        />
      ) : null}

      <div className="mb-3 flex flex-wrap items-end gap-3">
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            filter({ q: search.trim() });
          }}
          className="flex items-center gap-1"
        >
          <label htmlFor="media-search" className="sr-only">
            Search captions, file names and tags
          </label>
          <input
            id="media-search"
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              if (!e.target.value && filters.q) filter({ q: '' });
            }}
            maxLength={100}
            placeholder="Search captions, names, tags"
            className="h-9 w-56 rounded-md border border-border-strong bg-surface px-2 text-body"
          />
          <button type="submit" aria-label="Search" className={`${secondaryButton} h-9 px-2`}>
            <Search aria-hidden="true" className="size-4" />
          </button>
        </form>
        <div role="group" aria-label="Type" className="flex gap-1">
          {KIND_FILTERS.map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={filters.kind === value}
              onClick={() => filter({ kind: value })}
              className="h-9 rounded-md border border-border px-3 text-label font-medium aria-pressed:border-brand aria-pressed:bg-brand aria-pressed:text-brand-contrast"
            >
              {label}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-label font-medium">
          Category
          <select
            value={filters.category}
            onChange={(e) => filter({ category: e.target.value })}
            className="h-9 rounded-md border border-border-strong bg-surface px-2 text-body font-normal"
          >
            <option value="">Any</option>
            {MEDIA_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        </label>
        {tags.length > 0 || filters.tagId ? (
          <label className="flex items-center gap-2 text-label font-medium">
            Tag
            <select
              value={filters.tagId}
              onChange={(e) => filter({ tagId: e.target.value })}
              className="h-9 rounded-md border border-border-strong bg-surface px-2 text-body font-normal"
            >
              <option value="">Any</option>
              {tags.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      {items.length === 0 ? (
        <p className="py-8 text-center text-body text-secondary">
          {showArchived
            ? 'Nothing in this project is archived.'
            : Object.values(filters).some(Boolean)
              ? 'Nothing matches these filters.'
              : canUpload
                ? 'No photos yet. Take a photo or add files to start the record.'
                : 'No photos yet.'}
        </p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4" aria-label="Media">
          {items.map((m) => {
            const name = m.caption || m.originalFilename;
            return (
              <li key={m.id} data-testid="media-tile" className="relative">
                {selecting && m.status !== 'failed' ? (
                  <label className="absolute right-1 top-1 z-10 flex size-8 items-center justify-center rounded-md bg-surface/95">
                    <input
                      type="checkbox"
                      checked={selected.includes(m.id)}
                      onChange={() => toggle(m.id)}
                      className="size-4"
                    />
                    <span className="sr-only">Select {name}</span>
                  </label>
                ) : null}
                <button
                  type="button"
                  onClick={() =>
                    selecting && m.status !== 'failed' ? toggle(m.id) : setOpen(m.id)
                  }
                  aria-pressed={selecting ? selected.includes(m.id) : undefined}
                  className="group block w-full overflow-hidden rounded-md border border-border text-left focus-visible:outline-2 focus-visible:outline-brand"
                >
                  <span className="relative flex aspect-square items-center justify-center bg-surface-muted">
                    {m.urls.thumbnail ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={m.urls.thumbnail} alt="" className="size-full object-cover" />
                    ) : m.kind === 'video' ? (
                      <Film aria-hidden="true" className="size-8 text-secondary" />
                    ) : m.kind === 'document' ? (
                      <FileText aria-hidden="true" className="size-8 text-secondary" />
                    ) : (
                      <ImageIcon aria-hidden="true" className="size-8 text-secondary" />
                    )}
                    {m.status !== 'ready' ? (
                      <span
                        data-testid="media-status"
                        className={`absolute left-1 top-1 rounded-sm px-1.5 py-0.5 text-caption font-medium ${
                          m.status === 'failed'
                            ? 'bg-danger-subtle text-danger'
                            : 'bg-surface text-secondary'
                        }`}
                      >
                        {m.status === 'failed' ? 'Failed' : 'Processing'}
                      </span>
                    ) : null}
                    {m.commentCount > 0 ? (
                      <span className="absolute right-1 top-1 inline-flex items-center gap-0.5 rounded-sm bg-surface/90 px-1.5 py-0.5 text-caption font-medium">
                        <MessageSquare aria-hidden="true" className="size-3" />
                        {m.commentCount}
                        <span className="sr-only">
                          {m.commentCount === 1 ? ' comment' : ' comments'}
                        </span>
                      </span>
                    ) : null}
                    {m.category ? (
                      <span className="absolute bottom-1 left-1 rounded-sm bg-surface/90 px-1.5 py-0.5 text-caption font-medium">
                        {CATEGORY_LABELS[m.category]}
                      </span>
                    ) : null}
                  </span>
                  <span className="block truncate px-2 py-1.5 text-label">
                    <span className="sr-only">Open </span>
                    {name}
                  </span>
                  {visitLabel(m.visitId) ? (
                    <span className="block px-2 pb-1.5 text-caption text-secondary">
                      {visitLabel(m.visitId)}
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {cursor ? (
        <button
          type="button"
          className={`${secondaryButton} mt-4`}
          onClick={() => void load(filters, cursor)}
        >
          Load more
        </button>
      ) : null}

      {albumDialog ? (
        <AlbumDialog
          organizationId={organizationId}
          projectId={project.id}
          album={albumDialog === 'new' ? null : albumDialog}
          onCancel={() => setAlbumDialog(null)}
          onSaved={() => {
            setAlbumDialog(null);
            toast(albumDialog === 'new' ? 'Album created.' : 'Album saved.');
            refreshAlbums();
          }}
        />
      ) : null}
      {open && index >= 0 ? (
        <MediaViewer
          organizationId={organizationId}
          project={project}
          media={items[index]!}
          position={{ index, total: items.length }}
          canMove={canMove}
          canArchive={canArchive}
          canComment={canComment}
          canManageMedia={canManageMedia}
          canScanText={canUpload}
          canFillEquipment={canFillEquipment}
          onNavigate={(step) => setOpen(items[(index + step + items.length) % items.length]!.id)}
          onClose={() => setOpen(null)}
          onChange={(next) => {
            setItems((current) => current.map((m) => (m.id === next.id ? next : m)));
            refreshTags();
          }}
          onRemove={(id) => {
            setOpen(null);
            setItems((current) => current.filter((m) => m.id !== id));
            router.refresh();
          }}
        />
      ) : null}
    </section>
  );
}
