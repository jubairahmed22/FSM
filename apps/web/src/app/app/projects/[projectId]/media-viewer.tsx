'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronLeft, ChevronRight, Download, FileText, X } from 'lucide-react';
import type { Media, Project, ProjectSummary } from '@fsm/contracts';
import { MEDIA_CATEGORIES, type MediaCategory } from '@fsm/domain';
import { useFeedback } from '@/components/feedback';
import { ReasonDialog } from '@/components/reason-dialog';
import { secondaryButton } from '@/components/ui';
import { getJson, sendJson } from '@/lib/client-api';
import { CATEGORY_LABELS, FAILURE_LABELS, formatBytes } from '../labels';

const control = 'h-10 rounded-md border border-border-strong bg-surface px-2 text-body font-normal';

/**
 * Accessible media viewer (C.5, C.17): keyboard navigation with arrow keys, the caption as the
 * image's text alternative, device metadata kept apart from what the server observed.
 */
export function MediaViewer({
  organizationId,
  locale,
  timezone,
  project,
  media: m,
  position,
  canMove,
  canArchive,
  onNavigate,
  onClose,
  onChange,
  onRemove,
}: {
  organizationId: string;
  locale: string;
  timezone: string;
  project: Project;
  media: Media;
  position: { index: number; total: number };
  canMove: boolean;
  canArchive: boolean;
  onNavigate: (step: 1 | -1) => void;
  onClose: () => void;
  onChange: (media: Media) => void;
  onRemove: (id: string) => void;
}) {
  const { toast } = useFeedback();
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<'archive' | 'move' | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const fmt = (iso: string) =>
    new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: timezone,
    }).format(new Date(iso));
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
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={m.id}
              src={m.urls.preview ?? m.urls.original!}
              alt={m.caption || `Photo ${m.originalFilename}`}
              className="max-h-full max-w-full object-contain"
            />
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

        <div className="grid content-start gap-4 overflow-y-auto p-4">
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

          {m.canEdit ? (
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

          <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5 text-label">
            <dt className="text-secondary">File</dt>
            <dd className="break-all">
              {m.originalFilename} · {formatBytes(m.sizeBytes, locale)}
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
              <a href={m.urls.original} download={m.originalFilename} className={secondaryButton}>
                <Download aria-hidden="true" className="size-4" />
                Download original
              </a>
            ) : null}
            {canMove ? (
              <button type="button" className={secondaryButton} onClick={() => setAsking('move')}>
                Move to another project
              </button>
            ) : null}
            {canArchive ? (
              <button
                type="button"
                className={`${secondaryButton} text-danger`}
                onClick={() => setAsking('archive')}
              >
                Archive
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
