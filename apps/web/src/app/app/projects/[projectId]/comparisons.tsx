'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CheckCircle2, Columns2, Plus, SlidersHorizontal } from 'lucide-react';
import type { Comparison, Media } from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
import { secondaryButton } from '@/components/ui';
import { getJson, sendJson } from '@/lib/client-api';

const field = 'h-10 rounded-md border border-border-strong bg-surface px-2 text-body font-normal';

/**
 * Before/after pairs (VIS-007, C.5.4). Side by side is the default and the accessible
 * alternative to the slider; labels and capture times stay visible in both views.
 */
export function Comparisons({
  organizationId,
  projectId,
  locale,
  timezone,
  canCreate,
  canApprove,
}: {
  organizationId: string;
  projectId: string;
  locale: string;
  timezone: string;
  canCreate: boolean;
  canApprove: boolean;
}) {
  const { toast, confirm } = useFeedback();
  const [pairs, setPairs] = useState<Comparison[] | null>(null);
  const [editing, setEditing] = useState<Comparison | 'new' | null>(null);
  const url = `/api/v1/projects/${projectId}/comparisons`;

  useEffect(() => {
    let live = true;
    void getJson<{ data: Comparison[] }>(url, organizationId).then((r) => {
      if (live) setPairs(r.ok ? r.data.data : []);
    });
    return () => {
      live = false;
    };
  }, [url, organizationId]);

  const replace = (next: Comparison) =>
    setPairs((list) => (list ?? []).map((p) => (p.id === next.id ? next : p)));

  async function approve(pair: Comparison, customerVisible: boolean) {
    const result = await sendJson<Comparison>(
      `/api/v1/media/comparisons/${pair.id}`,
      { customerVisible, version: pair.version },
      { organizationId, method: 'PATCH' },
    );
    if (result.ok) replace(result.data);
    else toast(result.problem.detail ?? 'Not changed.', 'error');
  }

  async function archive(pair: Comparison) {
    const ok = await confirm({
      title: `Archive “${pair.title}”?`,
      body: 'The pair is removed from the project. Both photos stay in the library.',
      confirmLabel: 'Archive',
    });
    if (!ok) return;
    const result = await sendJson<Comparison>(
      `/api/v1/media/comparisons/${pair.id}/archive`,
      { version: pair.version },
      { organizationId },
    );
    if (result.ok) setPairs((list) => (list ?? []).filter((p) => p.id !== pair.id));
    else toast(result.problem.detail ?? 'Not archived.', 'error');
  }

  return (
    <section
      aria-labelledby="comparisons-heading"
      className="rounded-lg border border-border bg-surface p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="comparisons-heading" className="text-title-sm font-semibold">
          Before and after
        </h2>
        {canCreate ? (
          <button type="button" className={secondaryButton} onClick={() => setEditing('new')}>
            <Plus aria-hidden="true" className="size-4" />
            New pair
          </button>
        ) : null}
      </div>
      {pairs === null ? (
        <p className="text-label text-secondary">Loading…</p>
      ) : pairs.length === 0 ? (
        <p className="text-body text-secondary">
          No pairs yet. Pair a before photo with an after photo to show the work done.
        </p>
      ) : (
        <ol className="grid gap-6">
          {pairs.map((pair) => (
            <PairCard
              key={pair.id}
              pair={pair}
              locale={locale}
              timezone={timezone}
              canApprove={canApprove}
              onEdit={() => setEditing(pair)}
              onArchive={() => void archive(pair)}
              onApprove={(v) => void approve(pair, v)}
            />
          ))}
        </ol>
      )}
      {editing ? (
        <PairDialog
          organizationId={organizationId}
          projectId={projectId}
          pair={editing === 'new' ? null : editing}
          onCancel={() => setEditing(null)}
          onSaved={(saved) => {
            setEditing(null);
            setPairs((list) =>
              (list ?? []).some((p) => p.id === saved.id)
                ? (list ?? []).map((p) => (p.id === saved.id ? saved : p))
                : [...(list ?? []), saved],
            );
            toast('Pair saved.');
          }}
        />
      ) : null}
    </section>
  );
}

function PairCard({
  pair,
  locale,
  timezone,
  canApprove,
  onEdit,
  onArchive,
  onApprove,
}: {
  pair: Comparison;
  locale: string;
  timezone: string;
  canApprove: boolean;
  onEdit: () => void;
  onArchive: () => void;
  onApprove: (customerVisible: boolean) => void;
}) {
  const [mode, setMode] = useState<'side' | 'slider'>('side');
  const [split, setSplit] = useState(50);
  const date = (m: Media) => {
    const iso = m.capturedAt ?? m.uploadedAt;
    return iso
      ? new Intl.DateTimeFormat(locale, {
          dateStyle: 'medium',
          timeStyle: 'short',
          timeZone: timezone,
        }).format(new Date(iso))
      : null;
  };
  const src = (m: Media) => m.urls.preview ?? m.urls.thumbnail;
  const alt = (role: string, m: Media) => `${role}: ${m.caption || m.originalFilename}`;
  const label = (role: string, m: Media) => (
    <span className="grid text-label">
      <span className="font-semibold">{role}</span>
      {date(m) ? <span className="text-caption text-secondary">{date(m)}</span> : null}
    </span>
  );

  return (
    <li className="grid gap-3" data-testid="comparison">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">{pair.title}</h3>
          {pair.caption ? <p className="text-label text-secondary">{pair.caption}</p> : null}
        </div>
        <div role="group" aria-label={`View ${pair.title}`} className="flex gap-1">
          <button
            type="button"
            aria-pressed={mode === 'side'}
            onClick={() => setMode('side')}
            className="inline-flex h-9 items-center gap-1 rounded-md border border-border px-3 text-label font-medium aria-pressed:border-brand aria-pressed:bg-brand aria-pressed:text-brand-contrast"
          >
            <Columns2 aria-hidden="true" className="size-4" />
            Side by side
          </button>
          <button
            type="button"
            aria-pressed={mode === 'slider'}
            onClick={() => setMode('slider')}
            className="inline-flex h-9 items-center gap-1 rounded-md border border-border px-3 text-label font-medium aria-pressed:border-brand aria-pressed:bg-brand aria-pressed:text-brand-contrast"
          >
            <SlidersHorizontal aria-hidden="true" className="size-4" />
            Slider
          </button>
        </div>
      </div>

      {mode === 'side' ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {(
            [
              ['Before', pair.before],
              ['After', pair.after],
            ] as const
          ).map(([role, m]) => (
            <figure key={role} className="grid gap-1.5">
              <div className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-md bg-surface-muted">
                {src(m) ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={src(m)!} alt={alt(role, m)} className="size-full object-contain" />
                ) : (
                  <span className="text-label text-secondary">Preview not ready</span>
                )}
              </div>
              <figcaption>{label(role, m)}</figcaption>
            </figure>
          ))}
        </div>
      ) : (
        <div className="grid gap-2">
          <div
            className="relative aspect-[4/3] overflow-hidden rounded-md bg-surface-muted"
            data-testid="comparison-slider"
          >
            {src(pair.after) ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={src(pair.after)!}
                alt={alt('After', pair.after)}
                className="absolute inset-0 size-full object-contain"
              />
            ) : null}
            {src(pair.before) ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={src(pair.before)!}
                alt={alt('Before', pair.before)}
                style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
                className="absolute inset-0 size-full object-contain"
              />
            ) : null}
            <span
              aria-hidden="true"
              style={{ left: `${split}%` }}
              className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow"
            />
            <span className="absolute left-2 top-2 rounded-sm bg-surface/90 px-1.5 py-0.5 text-caption font-semibold">
              Before
            </span>
            <span className="absolute right-2 top-2 rounded-sm bg-surface/90 px-1.5 py-0.5 text-caption font-semibold">
              After
            </span>
          </div>
          <label className="flex items-center gap-3 text-label font-medium">
            Before shown
            <input
              type="range"
              min={0}
              max={100}
              value={split}
              onChange={(e) => setSplit(Number(e.target.value))}
              aria-valuetext={`${split}% before, ${100 - split}% after`}
              className="flex-1"
            />
          </label>
          <div className="flex justify-between">
            {label('Before', pair.before)}
            {label('After', pair.after)}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 text-label">
        {pair.customerVisible ? (
          <span className="inline-flex items-center gap-1 text-success">
            <CheckCircle2 aria-hidden="true" className="size-4" />
            Approved for customers
          </span>
        ) : (
          <span className="text-secondary">Internal only</span>
        )}
        {canApprove ? (
          <button
            type="button"
            onClick={() => onApprove(!pair.customerVisible)}
            className="text-brand underline"
          >
            {pair.customerVisible ? 'Make internal' : 'Approve for customers'}
            <span className="sr-only"> ({pair.title})</span>
          </button>
        ) : null}
        {pair.canEdit ? (
          <>
            <button type="button" onClick={onEdit} className="text-brand underline">
              Edit<span className="sr-only"> {pair.title}</span>
            </button>
            <button type="button" onClick={onArchive} className="text-danger underline">
              Archive<span className="sr-only"> {pair.title}</span>
            </button>
          </>
        ) : null}
      </div>
    </li>
  );
}

function PairDialog({
  organizationId,
  projectId,
  pair,
  onCancel,
  onSaved,
}: {
  organizationId: string;
  projectId: string;
  pair: Comparison | null;
  onCancel: () => void;
  onSaved: (pair: Comparison) => void;
}) {
  const { toast } = useFeedback();
  const ref = useRef<HTMLDialogElement>(null);
  const [photos, setPhotos] = useState<Media[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    ref.current?.showModal();
    void getJson<{ data: Media[] }>(
      `/api/v1/projects/${projectId}/media?kind=photo&limit=100`,
      organizationId,
    ).then((r) => setPhotos(r.ok ? r.data.data.filter((m) => m.status !== 'failed') : []));
  }, [organizationId, projectId]);

  // Suggest photos already categorised as before and after.
  const pick = (category: 'before' | 'after', fallback: number) =>
    photos?.find((m) => m.category === category)?.id ?? photos?.[fallback]?.id ?? '';

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const body = {
      title: String(form.get('title') ?? ''),
      caption: String(form.get('caption') ?? ''),
      beforeId: String(form.get('before') ?? ''),
      afterId: String(form.get('after') ?? ''),
    };
    setBusy(true);
    const result = pair
      ? await sendJson<Comparison>(
          `/api/v1/media/comparisons/${pair.id}`,
          { ...body, version: pair.version },
          { organizationId, method: 'PATCH' },
        )
      : await sendJson<Comparison>(
          '/api/v1/media/comparisons',
          { ...body, projectId },
          { organizationId },
        );
    setBusy(false);
    if (result.ok) onSaved(result.data);
    else
      toast(
        result.problem.errors?.[0]?.message ?? result.problem.detail ?? 'Pair not saved.',
        'error',
      );
  }

  const name = (m: Media) => m.caption || m.originalFilename;
  return (
    <dialog
      ref={ref}
      aria-labelledby="pair-title"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      className="m-auto w-full max-w-md rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40"
    >
      <form onSubmit={submit} className="grid gap-3">
        <h2 id="pair-title" className="text-title-sm font-semibold">
          {pair ? 'Edit pair' : 'New before and after pair'}
        </h2>
        <label className="grid gap-1 text-label font-medium">
          Name
          <input
            name="title"
            required
            maxLength={120}
            defaultValue={pair?.title}
            placeholder="For example, kitchen sink"
            className={field}
          />
        </label>
        {photos === null ? (
          <p className="text-label text-secondary">Loading photos…</p>
        ) : photos.length < 2 ? (
          <p className="text-label text-secondary">Add at least two photos to make a pair.</p>
        ) : (
          <>
            <label className="grid gap-1 text-label font-medium">
              Before photo
              <select
                name="before"
                defaultValue={pair?.before.id ?? pick('before', 1)}
                className={field}
              >
                {photos.map((m) => (
                  <option key={m.id} value={m.id}>
                    {name(m)}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-label font-medium">
              After photo
              <select
                name="after"
                defaultValue={pair?.after.id ?? pick('after', 0)}
                className={field}
              >
                {photos.map((m) => (
                  <option key={m.id} value={m.id}>
                    {name(m)}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        <label className="grid gap-1 text-label font-medium">
          Caption
          <textarea
            name="caption"
            maxLength={1000}
            rows={2}
            defaultValue={pair?.caption}
            className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body font-normal"
          />
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={secondaryButton}>
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || !photos || photos.length < 2}
            className="inline-flex h-10 items-center rounded-md bg-brand px-4 font-medium text-brand-contrast hover:bg-brand-hover disabled:opacity-60"
          >
            Save pair
          </button>
        </div>
      </form>
    </dialog>
  );
}
