'use client';

import { useEffect, useRef, useState } from 'react';
import type { Media } from '@fsm/contracts';
import { primaryButton, secondaryButton } from '@/components/ui';
import { getJson } from '@/lib/client-api';

/**
 * Chooses ready photos of a project, in the order they are ticked. Photos still being
 * processed cannot be shared or put in a report, so they are not offered.
 */
export function PhotoPicker({
  organizationId,
  projectId,
  title,
  confirmLabel,
  exclude = [],
  onCancel,
  onPick,
}: {
  organizationId: string;
  projectId: string;
  title: string;
  confirmLabel: string;
  exclude?: string[];
  onCancel: () => void;
  onPick: (photos: Media[]) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [photos, setPhotos] = useState<Media[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);

  useEffect(() => {
    ref.current?.showModal();
    let live = true;
    void getJson<{ data: Media[] }>(
      `/api/v1/projects/${projectId}/media?kind=photo&limit=100`,
      organizationId,
    ).then((r) => {
      if (live) setPhotos(r.ok ? r.data.data.filter((m) => m.status === 'ready') : []);
    });
    return () => {
      live = false;
    };
  }, [organizationId, projectId]);

  const offered = (photos ?? []).filter((p) => !exclude.includes(p.id));
  const toggle = (id: string) =>
    setPicked((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));

  return (
    <dialog
      ref={ref}
      aria-labelledby="photo-picker-title"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      className="m-auto w-full max-w-3xl rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40"
    >
      <div className="grid gap-3">
        <h2 id="photo-picker-title" className="text-title-sm font-semibold">
          {title}
        </h2>
        {photos === null ? (
          <p className="text-label text-secondary">Loading photos…</p>
        ) : offered.length === 0 ? (
          <p className="text-body text-secondary">No ready photos to choose.</p>
        ) : (
          <ul className="grid max-h-[60vh] grid-cols-2 gap-3 overflow-y-auto sm:grid-cols-4">
            {offered.map((m) => {
              const order = picked.indexOf(m.id);
              const label = m.caption || m.originalFilename;
              return (
                <li key={m.id}>
                  <label className="grid cursor-pointer gap-1 rounded-md border border-border p-1 has-checked:border-brand has-checked:ring-2 has-checked:ring-brand">
                    <span className="relative block aspect-[4/3] overflow-hidden rounded bg-surface-muted">
                      {m.urls.thumbnail ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={m.urls.thumbnail} alt="" className="size-full object-cover" />
                      ) : null}
                      {order >= 0 ? (
                        <span
                          aria-hidden="true"
                          className="absolute left-1 top-1 grid size-6 place-items-center rounded-full bg-brand text-caption font-semibold text-brand-contrast"
                        >
                          {order + 1}
                        </span>
                      ) : null}
                    </span>
                    <span className="flex items-center gap-2 text-caption">
                      <input
                        type="checkbox"
                        checked={order >= 0}
                        onChange={() => toggle(m.id)}
                        className="size-4"
                      />
                      <span className="truncate">{label}</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        <div className="flex items-center justify-end gap-2">
          <span className="mr-auto text-label text-secondary" aria-live="polite">
            {picked.length} selected
          </span>
          <button type="button" className={secondaryButton} onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className={primaryButton}
            disabled={picked.length === 0}
            onClick={() => onPick(picked.map((id) => offered.find((p) => p.id === id)!))}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}
