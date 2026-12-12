'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronLeft, ChevronRight, Download, FileText, MapPin, RotateCcw, X } from 'lucide-react';
import type {
  AnnotationHistory,
  AnnotationObject,
  AnnotationRevision,
  Comment,
  Media,
  MediaDownload,
  MediaTagSummary,
  Project,
  ProjectSummary,
  TimelineEntry,
} from '@fsm/contracts';
import { MEDIA_CATEGORIES, type MediaCategory } from '@fsm/domain';
import { useFeedback } from '@/components/feedback';
import { useDisplayFormat } from '@/components/display-format';
import { ReasonDialog } from '@/components/reason-dialog';
import { secondaryButton } from '@/components/ui';
import { getJson, sendJson } from '@/lib/client-api';
import { ACTIVITY_LABELS, CATEGORY_LABELS, FAILURE_LABELS, formatBytes } from '../labels';
import { CommentThread, pointNumbers, type Anchor } from './comments';
import { describeMarkup, MarkupCanvas, MarkupLayer, MarkupToolbar, useMarkupTools } from './markup';
import { TextScanPanel } from './text-scan';

const control = 'h-10 rounded-md border border-border-strong bg-surface px-2 text-body font-normal';

/**
 * Accessible media viewer (C.5, C.17): keyboard navigation with arrow keys, the caption as the
 * image's text alternative, device metadata kept apart from what the server observed.
 */
export function MediaViewer({
  organizationId,
  project,
  media: m,
  position,
  canMove,
  canArchive,
  canComment,
  canManageMedia,
  canScanText,
  canFillEquipment,
  onNavigate,
  onClose,
  onChange,
  onRemove,
}: {
  organizationId: string;
  project: Project;
  media: Media;
  position: { index: number; total: number };
  canMove: boolean;
  canArchive: boolean;
  canComment: boolean;
  canManageMedia: boolean;
  canScanText: boolean;
  canFillEquipment: boolean;
  onNavigate: (step: 1 | -1) => void;
  onClose: () => void;
  onChange: (media: Media) => void;
  onRemove: (id: string) => void;
}) {
  const { toast } = useFeedback();
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<'archive' | 'move' | null>(null);
  // Bumped after a download so an open history shows it.
  const [historyVersion, setHistoryVersion] = useState(0);
  const [comments, setComments] = useState<Comment[]>([]);
  const [placing, setPlacing] = useState(false);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const points = pointNumbers(comments);

  // Markup (VIS-009): the current or a chosen revision, and the editor's working copy.
  const [history, setHistory] = useState<AnnotationHistory | null>(null);
  const [showMarkup, setShowMarkup] = useState(true);
  const [editing, setEditing] = useState<AnnotationObject[] | null>(null);
  // Blur areas someone without media.manage may not take away (VIS-009).
  const [locked, setLocked] = useState<ReadonlySet<AnnotationObject>>(new Set());
  const [shareable, setShareable] = useState(false);
  const [latestShareable, setLatestShareable] = useState(false);
  const [natural, setNatural] = useState<number | null>(null);
  // Moving to another photo starts its comments and point afresh.
  const [shownId, setShownId] = useState(m.id);
  if (shownId !== m.id) {
    setShownId(m.id);
    setPlacing(false);
    setAnchor(null);
    setComments([]);
    setHistory(null);
    setEditing(null);
    setNatural(null);
  }

  const tools = useMarkupTools();
  const aspect = m.width && m.height ? m.width / m.height : natural;
  const latest = history?.revisions[0]?.revision ?? null;
  // An archived item is read-only until it is restored (VIS-034).
  const archived = Boolean(m.archivedAt);
  const editable = m.canEdit && !archived;
  const canMarkUp =
    editable && m.kind === 'photo' && m.status === 'ready' && !project.archivedAt && !!aspect;

  const loadMarkup = useCallback(
    async (revision?: number) => {
      const result = await getJson<AnnotationHistory>(
        `/api/v1/media/${m.id}/annotations${revision ? `?revision=${revision}` : ''}`,
        organizationId,
      );
      if (!result.ok) return;
      setHistory(result.data);
      if (!revision) setLatestShareable(result.data.selected?.shareable ?? false);
    },
    [m.id, organizationId],
  );
  // The blurred copy is made in the background: check back until it is ready or failed.
  const redactionPending =
    history?.selected?.revision === latest && history?.selected?.redaction?.status === 'pending';
  useEffect(() => {
    if (!redactionPending) return;
    const timer = setTimeout(() => void loadMarkup(), 1500);
    return () => clearTimeout(timer);
  }, [redactionPending, history, loadMarkup]);

  useEffect(() => {
    if (m.annotationRevision === null) return;
    let live = true;
    void getJson<AnnotationHistory>(`/api/v1/media/${m.id}/annotations`, organizationId).then(
      (r) => {
        if (!live || !r.ok) return;
        setHistory(r.data);
        setLatestShareable(r.data.selected?.shareable ?? false);
      },
    );
    return () => {
      live = false;
    };
  }, [m.id, m.annotationRevision, organizationId]);

  async function saveMarkup() {
    if (!editing) return;
    setBusy(true);
    const result = await sendJson<AnnotationRevision>(
      `/api/v1/media/${m.id}/annotations`,
      { baseRevision: latest, objects: editing, shareable },
      { organizationId },
    );
    setBusy(false);
    if (result.ok) {
      setEditing(null);
      setShowMarkup(true);
      toast(`Markup saved as revision ${result.data.revision}. The original is unchanged.`);
      onChange({ ...m, annotationRevision: result.data.revision });
    } else {
      toast(result.problem.detail ?? 'Markup not saved.', 'error');
      if (result.status === 409) await loadMarkup();
    }
  }

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const dates = useDisplayFormat();
  const fmt = (iso: string) => dates.dateTime(iso);
  const name = m.caption || m.originalFilename;

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    const result = await sendJson<Media>(
      `/api/v1/media/${m.id}`,
      {
        caption: String(form.get('caption') ?? ''),
        category: (String(form.get('category') ?? '') || null) as MediaCategory | null,
        ...(project.visits.length > 0 ? { visitId: String(form.get('visit') ?? '') || null } : {}),
        version: m.version,
      },
      { organizationId, method: 'PATCH' },
    );
    setBusy(false);
    if (result.ok) {
      onChange(result.data);
      toast('Saved.');
    } else {
      toast(result.problem.detail ?? 'Not saved.', 'error');
    }
  }

  async function download() {
    setBusy(true);
    const result = await sendJson<MediaDownload>(`/api/v1/media/${m.id}/download`, undefined, {
      organizationId,
    });
    setBusy(false);
    if (!result.ok) return toast(result.problem.detail ?? 'The download did not start.', 'error');
    // A link click lets the browser save the file without leaving the app.
    const link = document.createElement('a');
    link.href = result.data.url;
    link.download = result.data.fileName;
    link.target = '_blank';
    link.rel = 'noopener';
    link.click();
    toast('Download started. It is recorded in the item’s history.');
    setHistoryVersion((v) => v + 1);
  }

  /** VIS-010: a JPEG with the company logo on it, for sending to customers. */
  async function downloadWatermarked() {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/media/${m.id}/watermarked`, {
        method: 'POST',
        headers: { 'x-organization-id': organizationId },
      });
      if (!res.ok) {
        const problem = (await res.json().catch(() => ({}))) as { detail?: string };
        return toast(problem.detail ?? 'The copy could not be made.', 'error');
      }
      const name =
        /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ??
        'photo-watermarked.jpg';
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast('Copy with logo downloaded. It is recorded in the item’s history.');
      setHistoryVersion((v) => v + 1);
    } catch {
      toast('Network error. Check your connection and try again.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function restore() {
    setBusy(true);
    const result = await sendJson<Media>(
      `/api/v1/media/${m.id}/restore`,
      { version: m.version },
      { organizationId },
    );
    setBusy(false);
    if (result.ok) {
      toast('Restored to the project.');
      onRemove(m.id);
    } else {
      toast(result.problem.detail ?? 'Not restored.', 'error');
    }
  }

  async function archive(reason: string) {
    setAsking(null);
    const result = await sendJson<Media>(
      `/api/v1/media/${m.id}/archive`,
      { reason, version: m.version },
      { organizationId },
    );
    if (result.ok) {
      toast('Archived. The original is kept for the record.');
      onRemove(m.id);
    } else {
      toast(result.problem.detail ?? 'Not archived.', 'error');
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="viewer-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!asking) onClose();
      }}
      onKeyDown={(e) => {
        if (asking || (e.target as HTMLElement).closest('form')) return;
        if (e.key === 'ArrowRight') onNavigate(1);
        if (e.key === 'ArrowLeft') onNavigate(-1);
      }}
      className="m-auto h-[min(56rem,95vh)] w-[min(80rem,95vw)] max-w-none rounded-lg border border-border bg-surface p-0 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/60"
    >
      <div className="grid h-full grid-rows-[auto_1fr] lg:grid-cols-[1fr_22rem] lg:grid-rows-1">
        <div className="relative flex min-h-64 items-center justify-center bg-black">
          {m.kind === 'video' && m.urls.original ? (
            <video
              key={m.id}
              src={m.urls.original}
              controls
              preload="metadata"
              aria-label={name}
              className="max-h-full max-w-full"
            />
          ) : m.urls.preview ||
            (m.kind === 'photo' && m.contentType !== 'image/heic' && m.urls.original) ? (
            <div className="relative" data-testid="photo-stage">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                key={m.id}
                src={m.urls.preview ?? m.urls.original!}
                alt={m.caption || `Photo ${m.originalFilename}`}
                onClick={(e) => {
                  if (!placing) return;
                  const box = e.currentTarget.getBoundingClientRect();
                  const clamp = (v: number) => Math.min(1, Math.max(0, Math.round(v * 1e4) / 1e4));
                  setAnchor({
                    x: clamp((e.clientX - box.left) / box.width),
                    y: clamp((e.clientY - box.top) / box.height),
                  });
                  setPlacing(false);
                }}
                onLoad={(e) =>
                  setNatural(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight || null)
                }
                className={`block max-h-[60vh] max-w-full object-contain lg:max-h-[min(56rem,95vh)] ${placing ? 'cursor-crosshair' : ''}`}
              />
              {editing && aspect ? (
                <MarkupCanvas
                  objects={editing}
                  aspect={aspect}
                  tool={tools.tool}
                  color={tools.color}
                  stroke={tools.stroke}
                  text={tools.text}
                  onAdd={(o) => setEditing((list) => [...(list ?? []), o])}
                />
              ) : showMarkup && history?.selected && aspect ? (
                <MarkupLayer objects={history.selected.objects} aspect={aspect} />
              ) : null}
              {comments
                .filter((c) => points.has(c.id))
                .map((c) => (
                  <span
                    key={c.id}
                    aria-hidden="true"
                    title={c.body}
                    style={{ left: `${c.anchor!.x * 100}%`, top: `${c.anchor!.y * 100}%` }}
                    className="pointer-events-none absolute flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-brand text-caption font-semibold text-brand-contrast shadow"
                  >
                    {points.get(c.id)}
                  </span>
                ))}
              {anchor ? (
                <span
                  aria-hidden="true"
                  data-testid="new-point"
                  style={{ left: `${anchor.x * 100}%`, top: `${anchor.y * 100}%` }}
                  className="pointer-events-none absolute flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-brand bg-white text-brand shadow"
                >
                  <MapPin className="size-3.5" />
                </span>
              ) : null}
              {placing ? (
                <p className="pointer-events-none absolute inset-x-0 top-2 mx-auto w-fit rounded-md bg-surface/95 px-3 py-1 text-label">
                  Click the photo where your comment applies.
                </p>
              ) : null}
            </div>
          ) : (
            <div className="grid justify-items-center gap-2 p-6 text-center text-white">
              <FileText aria-hidden="true" className="size-10" />
              <p>
                {m.status === 'failed'
                  ? (FAILURE_LABELS[m.failureReason ?? ''] ?? 'This file failed its checks.')
                  : m.status === 'processing'
                    ? 'Still being checked. The preview appears shortly.'
                    : 'No preview for this file. Download it to view.'}
              </p>
            </div>
          )}
          {position.total > 1 ? (
            <>
              <button
                type="button"
                onClick={() => onNavigate(-1)}
                aria-label="Previous"
                className="absolute left-2 top-1/2 inline-flex size-10 -translate-y-1/2 items-center justify-center rounded-full bg-surface/90"
              >
                <ChevronLeft aria-hidden="true" className="size-5" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate(1)}
                aria-label="Next"
                className="absolute right-2 top-1/2 inline-flex size-10 -translate-y-1/2 items-center justify-center rounded-full bg-surface/90"
              >
                <ChevronRight aria-hidden="true" className="size-5" />
              </button>
            </>
          ) : null}
        </div>

        <div className="grid min-w-0 content-start gap-4 overflow-y-auto p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 id="viewer-title" className="break-all text-title-sm font-semibold">
                {name}
              </h2>
              <p className="text-caption text-secondary">
                {position.index + 1} of {position.total}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="inline-flex size-10 items-center justify-center rounded-md hover:bg-surface-muted"
            >
              <X aria-hidden="true" className="size-5" />
            </button>
          </div>

          {archived ? (
            <p role="status" className="rounded-md bg-warning-subtle px-3 py-2 text-label">
              Archived {fmt(m.archivedAt!)}. It is hidden from the project and kept for the record.
            </p>
          ) : null}

          {editable ? (
            <form key={`${m.id}-${m.version}`} onSubmit={save} className="grid gap-3">
              <label className="grid gap-1 text-label font-medium">
                Caption
                <textarea
                  name="caption"
                  defaultValue={m.caption}
                  maxLength={2000}
                  rows={3}
                  className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body font-normal"
                />
              </label>
              <label className="grid gap-1 text-label font-medium">
                Category
                <select name="category" defaultValue={m.category ?? ''} className={control}>
                  <option value="">None</option>
                  {MEDIA_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {CATEGORY_LABELS[c]}
                    </option>
                  ))}
                </select>
              </label>
              {project.visits.length > 0 ? (
                <label className="grid gap-1 text-label font-medium">
                  Visit
                  <select name="visit" defaultValue={m.visitId ?? ''} className={control}>
                    <option value="">Not linked to a visit</option>
                    {project.visits.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <button type="submit" disabled={busy} className={secondaryButton}>
                Save details
              </button>
            </form>
          ) : m.caption ? (
            <p className="whitespace-pre-line text-body">{m.caption}</p>
          ) : null}

          <TagEditor
            key={m.id}
            organizationId={organizationId}
            media={editable ? m : { ...m, canEdit: false }}
            onChange={onChange}
          />

          {editing ? (
            <section aria-labelledby="markup-heading" className="grid gap-3">
              <h3 id="markup-heading" className="text-label font-medium">
                Mark up the photo
              </h3>
              <MarkupToolbar
                tools={tools}
                canUndo={editing.some((o) => !locked.has(o))}
                onUndo={() => {
                  const last = editing.findLastIndex((o) => !locked.has(o));
                  if (last >= 0) setEditing(editing.filter((_, i) => i !== last));
                }}
                onClear={() => setEditing(editing.filter((o) => locked.has(o)))}
              />
              <p className="text-caption text-secondary" aria-live="polite">
                {editing.length
                  ? describeMarkup(editing)
                  : 'Draw on the photo with the chosen tool.'}
              </p>
              {canManageMedia ? (
                <label className="flex items-center gap-2 text-label">
                  <input
                    type="checkbox"
                    checked={shareable}
                    onChange={(e) => setShareable(e.target.checked)}
                    className="size-4"
                  />
                  Customers may see this markup in reports and links
                </label>
              ) : null}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void saveMarkup()}
                  className="inline-flex h-10 items-center rounded-md bg-brand px-4 font-medium text-brand-contrast hover:bg-brand-hover disabled:opacity-60"
                >
                  Save markup
                </button>
                <button type="button" onClick={() => setEditing(null)} className={secondaryButton}>
                  Cancel
                </button>
              </div>
            </section>
          ) : history?.selected || canMarkUp ? (
            <section aria-labelledby="markup-heading" className="grid gap-2">
              <h3 id="markup-heading" className="text-label font-medium">
                Markup
              </h3>
              {history?.selected ? (
                <>
                  <p className="text-label" data-testid="markup-summary">
                    {describeMarkup(history.selected.objects) || 'Empty'}
                    <span className="block text-caption text-secondary">
                      Revision {history.selected.revision} by {history.selected.author.name}
                      {history.selected.shareable ? ' · customers may see it' : ' · internal'}
                    </span>
                    {history.selected.redaction ? (
                      <span
                        className="block text-caption text-secondary"
                        data-testid="redaction-status"
                        aria-live="polite"
                      >
                        {history.selected.redaction.status === 'ready'
                          ? 'Customers see a blurred copy.'
                          : history.selected.redaction.status === 'pending'
                            ? 'Making the blurred copy for customers…'
                            : 'The blurred copy could not be made. Save the markup again; until then the photo cannot go into reports or links.'}
                      </span>
                    ) : null}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      aria-pressed={showMarkup}
                      onClick={() => setShowMarkup((v) => !v)}
                      className={secondaryButton}
                    >
                      Show markup
                    </button>
                    {history.revisions.length > 1 ? (
                      <label className="grid w-full min-w-0 gap-1 text-label font-medium">
                        Revision
                        <select
                          value={history.selected.revision}
                          onChange={(e) => void loadMarkup(Number(e.target.value))}
                          className={`${control} w-full min-w-0`}
                        >
                          {history.revisions.map((r) => (
                            <option key={r.revision} value={r.revision}>
                              {r.revision} · {r.author.name} · {fmt(r.createdAt)}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}
                  </div>
                </>
              ) : null}
              {canMarkUp ? (
                <button
                  type="button"
                  onClick={() => {
                    setPlacing(false);
                    setShareable(latestShareable);
                    const start = history?.selected?.objects ?? [];
                    setLocked(
                      new Set(canManageMedia ? [] : start.filter((o) => o.type === 'blur')),
                    );
                    setEditing(start);
                  }}
                  className={`${secondaryButton} justify-self-start`}
                >
                  {history?.selected
                    ? history.selected.revision === latest
                      ? 'Edit markup'
                      : `Restore revision ${history.selected.revision} and edit`
                    : 'Mark up'}
                </button>
              ) : null}
            </section>
          ) : null}

          <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5 text-label">
            <dt className="text-secondary">File</dt>
            <dd className="break-all">
              {m.originalFilename} · {formatBytes(m.sizeBytes, dates.format.locale)}
            </dd>
            {m.width && m.height ? (
              <>
                <dt className="text-secondary">Size</dt>
                <dd>
                  {m.width} × {m.height}
                </dd>
              </>
            ) : null}
            <dt className="text-secondary">Taken</dt>
            <dd>
              {m.capturedAt ? (
                <>
                  {fmt(m.capturedAt)}
                  <span className="block text-caption text-secondary">Reported by the device</span>
                </>
              ) : (
                'Not recorded'
              )}
            </dd>
            <dt className="text-secondary">Uploaded</dt>
            <dd>
              {m.uploadedAt ? fmt(m.uploadedAt) : 'Not finished'} by {m.uploadedBy.name}
            </dd>
            <dt className="text-secondary">Location</dt>
            <dd>
              {m.location ? (
                <>
                  {m.location.latitude.toFixed(5)}, {m.location.longitude.toFixed(5)}
                  {m.location.accuracyM !== null ? ` (±${Math.round(m.location.accuracyM)} m)` : ''}
                  <span className="block text-caption text-secondary">
                    {m.location.source === 'device' ? 'From the device' : 'From the file'}
                  </span>
                </>
              ) : (
                'Not recorded'
              )}
            </dd>
            <dt className="text-secondary">Checksum</dt>
            <dd className="font-mono text-caption" title={m.checksumSha256}>
              SHA-256 {m.checksumSha256.slice(0, 12)}…{m.status === 'ready' ? ' · verified' : ''}
            </dd>
          </dl>

          <div className="flex flex-wrap gap-2">
            {m.urls.original ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void download()}
                className={secondaryButton}
              >
                <Download aria-hidden="true" className="size-4" />
                Download original
              </button>
            ) : null}
            {m.kind === 'photo' && m.status === 'ready' && !archived ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void downloadWatermarked()}
                className={secondaryButton}
              >
                <Download aria-hidden="true" className="size-4" />
                Download with logo
              </button>
            ) : null}
            {archived && canArchive ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void restore()}
                className={secondaryButton}
              >
                <RotateCcw aria-hidden="true" className="size-4" />
                Restore to the project
              </button>
            ) : null}
            {canMove && !archived ? (
              <button type="button" className={secondaryButton} onClick={() => setAsking('move')}>
                Move to another project
              </button>
            ) : null}
            {canArchive && !archived ? (
              <button
                type="button"
                className={`${secondaryButton} text-danger`}
                onClick={() => setAsking('archive')}
              >
                Archive
              </button>
            ) : null}
          </div>

          <TextScanPanel
            key={`scan-${m.id}`}
            organizationId={organizationId}
            media={m}
            customerId={project.customer.id}
            canScan={canScanText && !archived && !project.archivedAt}
            canFillEquipment={canFillEquipment && !archived}
          />

          <MediaHistory
            key={`${m.id}-${historyVersion}`}
            organizationId={organizationId}
            mediaId={m.id}
            format={fmt}
          />

          <div className="grid gap-2 border-t border-border pt-4">
            <CommentThread
              key={m.id}
              organizationId={organizationId}
              projectId={m.projectId}
              mediaId={m.id}
              canComment={canComment && !project.archivedAt && !archived && m.status !== 'failed'}
              anchor={anchor}
              onClearAnchor={() => setAnchor(null)}
              onComments={(list) => {
                setComments(list);
                const live = list.filter((c) => !c.withdrawnAt).length;
                if (live !== m.commentCount) onChange({ ...m, commentCount: live });
              }}
            />
            {canComment &&
            !project.archivedAt &&
            !archived &&
            m.kind === 'photo' &&
            m.urls.preview ? (
              <button
                type="button"
                aria-pressed={placing}
                onClick={() => setPlacing((v) => !v)}
                className={`${secondaryButton} justify-self-start`}
              >
                <MapPin aria-hidden="true" className="size-4" />
                {placing ? 'Cancel marking' : 'Mark a point on the photo'}
              </button>
            ) : null}
          </div>
        </div>
      </div>
      {asking === 'archive' ? (
        <ReasonDialog
          title={`Archive ${name}?`}
          hint="It disappears from the project. The original is kept for the record."
          confirmLabel="Archive"
          onCancel={() => setAsking(null)}
          onSubmit={(reason) => void archive(reason)}
        />
      ) : null}
      {asking === 'move' ? (
        <MoveDialog
          organizationId={organizationId}
          media={m}
          onCancel={() => setAsking(null)}
          onMoved={() => {
            toast('Moved. Both projects show the change in their activity.');
            onRemove(m.id);
          }}
        />
      ) : null}
    </dialog>
  );
}

/** Who did what to this item (VIS-034), loaded when opened. */
function MediaHistory({
  organizationId,
  mediaId,
  format,
}: {
  organizationId: string;
  mediaId: string;
  format: (iso: string) => string;
}) {
  const [entries, setEntries] = useState<TimelineEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open || entries) return;
    let live = true;
    void getJson<{ data: TimelineEntry[] }>(
      `/api/v1/media/${mediaId}/history`,
      organizationId,
    ).then((r) => {
      if (!live) return;
      if (r.ok) setEntries(r.data.data);
      else setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [open, entries, mediaId, organizationId]);

  return (
    <details
      className="border-t border-border pt-4"
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary className="cursor-pointer text-label font-medium">History</summary>
      {failed ? (
        <p role="alert" className="mt-2 text-label text-danger">
          The history could not be loaded.
        </p>
      ) : !entries ? (
        <p className="mt-2 text-label text-secondary">Loading…</p>
      ) : (
        <ol aria-label="History" className="mt-2 grid gap-2">
          {entries.map((e) => {
            const detail = historyDetail(e);
            return (
              <li key={e.id} data-testid="media-history-entry" className="text-label">
                <span className="font-medium">{ACTIVITY_LABELS[e.body] ?? e.body}</span>
                {detail ? <span className="text-secondary"> · {detail}</span> : null}
                <span className="block text-caption text-secondary">
                  {e.actor.name ?? 'System'} · {format(e.occurredAt)}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </details>
  );
}

/** A short, safe summary of an event's details. */
function historyDetail(e: TimelineEntry): string | null {
  const meta = e.metadata as Record<string, unknown>;
  const text = (key: string) => (typeof meta[key] === 'string' ? (meta[key] as string) : null);
  switch (e.body) {
    case 'media.archived':
    case 'media.moved':
      return text('reason');
    case 'comment.created':
      return text('excerpt');
    case 'media.annotated':
      return typeof meta.revision === 'number' ? `revision ${meta.revision}` : null;
    case 'media.text_scan_applied':
      return text('field') && text('assetName') ? `${text('field')} → ${text('assetName')}` : null;
    default:
      return null;
  }
}

function MoveDialog({
  organizationId,
  media,
  onCancel,
  onMoved,
}: {
  organizationId: string;
  media: Media;
  onCancel: () => void;
  onMoved: () => void;
}) {
  const { toast } = useFeedback();
  const ref = useRef<HTMLDialogElement>(null);
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  useEffect(() => {
    ref.current?.showModal();
    void getJson<{ data: ProjectSummary[] }>('/api/v1/projects?limit=100', organizationId).then(
      (r) => setProjects(r.ok ? r.data.data.filter((p) => p.id !== media.projectId) : []),
    );
  }, [organizationId, media.projectId]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const result = await sendJson<Media>(
      `/api/v1/media/${media.id}/move`,
      {
        projectId: String(form.get('project') ?? ''),
        reason: String(form.get('reason') ?? ''),
        version: media.version,
      },
      { organizationId },
    );
    if (result.ok) onMoved();
    else toast(result.problem.detail ?? 'Not moved.', 'error');
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="move-title"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      className="m-auto w-full max-w-md rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40"
    >
      <form onSubmit={submit} className="grid gap-3">
        <h2 id="move-title" className="text-title-sm font-semibold">
          Move to another project
        </h2>
        <label className="grid gap-1 text-label font-medium">
          Project
          <select name="project" required className={control}>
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
        <p className="text-caption text-secondary">Saved in both projects’ activity.</p>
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

/** Tags on one asset (VIS-012): chips that can be removed, and a field to add more. */
function TagEditor({
  organizationId,
  media,
  onChange,
}: {
  organizationId: string;
  media: Media;
  onChange: (media: Media) => void;
}) {
  const { toast } = useFeedback();
  const [known, setKnown] = useState<MediaTagSummary[]>([]);
  const [value, setValue] = useState('');
  useEffect(() => {
    if (!media.canEdit) return;
    void getJson<{ data: MediaTagSummary[] }>('/api/v1/media-tags', organizationId).then((r) =>
      setKnown(r.ok ? r.data.data : []),
    );
  }, [organizationId, media.canEdit]);

  async function change(body: { add?: string[]; remove?: string[] }) {
    const result = await sendJson<Media>(`/api/v1/media/${media.id}/tags`, body, {
      organizationId,
    });
    if (result.ok) onChange(result.data);
    else toast(result.problem.detail ?? 'Tags not saved.', 'error');
    return result.ok;
  }

  if (!media.canEdit && media.tags.length === 0) return null;
  return (
    <div className="grid gap-2">
      <h3 className="text-label font-medium">Tags</h3>
      {media.tags.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" data-testid="media-tags">
          {media.tags.map((t) => (
            <li
              key={t.id}
              className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-muted px-2.5 py-0.5 text-label"
            >
              {t.name}
              {media.canEdit ? (
                <button
                  type="button"
                  aria-label={`Remove tag ${t.name}`}
                  onClick={() => void change({ remove: [t.id] })}
                  className="inline-flex size-5 items-center justify-center rounded-full hover:bg-surface"
                >
                  <X aria-hidden="true" className="size-3" />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {media.canEdit ? (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const names = value
              .split(',')
              .map((n) => n.trim())
              .filter(Boolean);
            if (names.length > 0 && (await change({ add: names }))) setValue('');
          }}
          className="flex gap-2"
        >
          <label className="sr-only" htmlFor={`tag-${media.id}`}>
            Add tags
          </label>
          <input
            id={`tag-${media.id}`}
            list={`known-tags-${media.id}`}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            maxLength={200}
            placeholder="Add tags, separated by commas"
            className={`${control} min-w-0 flex-1`}
          />
          <datalist id={`known-tags-${media.id}`}>
            {known.map((t) => (
              <option key={t.id} value={t.name} />
            ))}
          </datalist>
          <button type="submit" className={secondaryButton}>
            Add
          </button>
        </form>
      ) : null}
    </div>
  );
}
