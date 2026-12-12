'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ScanText } from 'lucide-react';
import type { Asset, Media, TextScan } from '@fsm/contracts';
import { TEXT_SCAN_FIELD_LABELS, TEXT_SCAN_FIELDS, type TextScanField } from '@fsm/domain';
import { useFeedback } from '@/components/feedback';
import { primaryButton, secondaryButton } from '@/components/ui';
import { getJson, sendJson } from '@/lib/client-api';

const control = 'h-10 rounded-md border border-border-strong bg-surface px-2 text-body font-normal';
const FAILURES: Record<string, string> = {
  source_missing: 'The photo’s preview is missing.',
  unreadable_image: 'The photo could not be read.',
};

/**
 * Text in a photo (VIS-008): read on request by the worker, correctable by whoever may edit the
 * photo, and copied to equipment only after the person checks the value against the photo.
 */
export function TextScanPanel({
  organizationId,
  media,
  customerId,
  canScan,
  canFillEquipment,
}: {
  organizationId: string;
  media: Media;
  customerId: string;
  canScan: boolean;
  canFillEquipment: boolean;
}) {
  const { toast } = useFeedback();
  const [scan, setScan] = useState<TextScan | null | undefined>(undefined);
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [filling, setFilling] = useState<{ field: TextScanField; value: string } | null>(null);

  // Load, and keep checking while the worker reads the photo.
  useEffect(() => {
    if (scan !== undefined && scan?.status !== 'pending') return;
    let live = true;
    const load = () =>
      void getJson<{ data: TextScan | null }>(
        `/api/v1/media/${media.id}/text-scan`,
        organizationId,
      ).then((r) => {
        if (live) setScan(r.ok ? r.data.data : null);
      });
    const timer = scan === undefined ? null : setTimeout(load, 1500);
    if (scan === undefined) load();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [scan, media.id, organizationId]);

  async function request() {
    setBusy(true);
    const r = await sendJson<TextScan>(`/api/v1/media/${media.id}/text-scan`, undefined, {
      organizationId,
    });
    setBusy(false);
    if (r.ok) {
      setDraft(null);
      setScan(r.data);
    } else toast(r.problem.detail ?? 'The scan could not be started.', 'error');
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!scan || draft === null) return;
    setBusy(true);
    const r = await sendJson<TextScan>(
      `/api/v1/media/${media.id}/text-scan`,
      { text: draft, version: scan.version },
      { organizationId, method: 'PATCH' },
    );
    setBusy(false);
    if (r.ok) {
      setScan(r.data);
      setDraft(null);
      toast('Text saved.');
    } else toast(r.problem.detail ?? 'The text was not saved.', 'error');
  }

  if (media.kind !== 'photo' || media.status !== 'ready') return null;
  if (scan === undefined) return null;
  if (scan === null && !canScan) return null;

  const editable = media.canEdit && scan?.status === 'ready';
  return (
    <section
      aria-labelledby="text-scan-heading"
      data-testid="text-scan"
      className="grid gap-2 border-t border-border pt-4"
    >
      <h3 id="text-scan-heading" className="text-label font-medium">
        Text in photo
      </h3>
      {scan === null ? (
        <p className="text-label text-secondary">
          Read the text on a rating plate, label or document in this photo.
        </p>
      ) : scan.status === 'pending' ? (
        <p role="status" className="text-label text-secondary">
          Reading the text…
        </p>
      ) : scan.status === 'failed' ? (
        <p role="alert" className="text-label text-danger">
          The text could not be read. {FAILURES[scan.failureReason ?? ''] ?? ''}
        </p>
      ) : (
        <>
          {editable ? (
            <form onSubmit={save} className="grid gap-2">
              <label className="grid gap-1 text-label font-medium">
                Text read from the photo
                <textarea
                  value={draft ?? scan.text ?? ''}
                  onChange={(e) => setDraft(e.target.value)}
                  rows={Math.min(8, Math.max(3, (draft ?? scan.text ?? '').split('\n').length))}
                  maxLength={5000}
                  className="rounded-md border border-border-strong bg-surface px-3 py-2 font-mono text-label font-normal"
                />
              </label>
              {draft !== null && draft !== scan.text ? (
                <div className="flex gap-2">
                  <button type="submit" disabled={busy} className={primaryButton}>
                    Save text
                  </button>
                  <button type="button" onClick={() => setDraft(null)} className={secondaryButton}>
                    Discard changes
                  </button>
                </div>
              ) : null}
            </form>
          ) : scan.text ? (
            <pre className="whitespace-pre-wrap rounded-md border border-border bg-canvas p-2 font-mono text-label">
              {scan.text}
            </pre>
          ) : null}
          {!scan.text ? <p className="text-label text-secondary">No text was found.</p> : null}
          <p className="text-caption text-secondary">
            Read automatically
            {scan.confidence !== null ? ` · ${scan.confidence}% confidence` : ''}
            {scan.editedBy ? ` · corrected by ${scan.editedBy.name}` : ''}. Check it against the
            photo before using it.
          </p>
          {scan.candidates.length > 0 ? (
            <ul aria-label="Values found" className="grid gap-1.5">
              {scan.candidates.map((c) => (
                <li
                  key={`${c.field}:${c.value}`}
                  data-testid="text-scan-candidate"
                  className="flex flex-wrap items-center gap-2 text-label"
                >
                  <span>
                    <span className="text-secondary">{TEXT_SCAN_FIELD_LABELS[c.field]}:</span>{' '}
                    <span className="font-mono">{c.value}</span>
                  </span>
                  {canFillEquipment ? (
                    <button
                      type="button"
                      onClick={() => setFilling(c)}
                      className="text-label font-medium text-brand underline-offset-2 hover:underline"
                    >
                      Save to equipment…
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
      {canScan && scan?.status !== 'pending' ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => void request()}
          className={`${secondaryButton} justify-self-start`}
        >
          <ScanText aria-hidden="true" className="size-4" />
          {scan ? 'Scan again' : 'Scan for text'}
        </button>
      ) : null}
      {scan && scan.status === 'ready' && scan.edited && canScan ? (
        <p className="text-caption text-secondary">Scanning again replaces the corrected text.</p>
      ) : null}
      {filling ? (
        <FillEquipmentDialog
          organizationId={organizationId}
          mediaId={media.id}
          customerId={customerId}
          initial={filling}
          onClose={() => setFilling(null)}
          onSaved={(asset) => {
            setFilling(null);
            toast(`Saved to ${asset.name}.`);
          }}
        />
      ) : null}
    </section>
  );
}

function FillEquipmentDialog({
  organizationId,
  mediaId,
  customerId,
  initial,
  onClose,
  onSaved,
}: {
  organizationId: string;
  mediaId: string;
  customerId: string;
  initial: { field: TextScanField; value: string };
  onClose: () => void;
  onSaved: (asset: Asset) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [equipment, setEquipment] = useState<Asset[] | null>(null);
  const [assetId, setAssetId] = useState('');
  const [field, setField] = useState<TextScanField>(initial.field);
  const [value, setValue] = useState(initial.value);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    ref.current?.showModal();
    void getJson<{ data: Asset[] }>(`/api/v1/assets?customerId=${customerId}`, organizationId).then(
      (r) => {
        const list = r.ok ? r.data.data : [];
        setEquipment(list);
        if (list[0]) setAssetId(list[0].id);
      },
    );
  }, [organizationId, customerId]);

  const selected = equipment?.find((a) => a.id === assetId);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selected) return;
    setBusy(true);
    setError(null);
    const r = await sendJson<Asset>(
      `/api/v1/media/${mediaId}/text-scan/apply`,
      { assetId, field, value, assetVersion: selected.version, confirmed: checked },
      { organizationId },
    );
    setBusy(false);
    if (r.ok) onSaved(r.data);
    else setError(r.problem.detail ?? 'Not saved.');
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="fill-equipment-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="m-auto w-full max-w-md rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40"
    >
      <form onSubmit={submit} className="grid gap-3">
        <h2 id="fill-equipment-title" className="text-title-sm font-semibold">
          Save to equipment
        </h2>
        {equipment !== null && equipment.length === 0 ? (
          <p className="text-label text-secondary">
            This customer has no equipment yet. Add it from the customer’s page first.
          </p>
        ) : (
          <>
            <label className="grid gap-1 text-label font-medium">
              Equipment
              <select
                value={assetId}
                onChange={(e) => setAssetId(e.target.value)}
                required
                className={control}
              >
                {equipment === null ? <option value="">Loading…</option> : null}
                {equipment?.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} — {a.serviceLocation.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-label font-medium">
              Field
              <select
                value={field}
                onChange={(e) => setField(e.target.value as TextScanField)}
                className={control}
              >
                {TEXT_SCAN_FIELDS.map((f) => (
                  <option key={f} value={f}>
                    {TEXT_SCAN_FIELD_LABELS[f]}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-label font-medium">
              Value
              <input
                value={value}
                onChange={(e) => setValue(e.target.value)}
                required
                maxLength={100}
                className={`${control} font-mono`}
              />
            </label>
            {selected ? (
              <p className="text-caption text-secondary" data-testid="fill-equipment-current">
                Currently: {selected[field] || 'not recorded'}
              </p>
            ) : null}
            <label className="flex items-start gap-2 text-label">
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) => setChecked(e.target.checked)}
                required
                className="mt-1 size-4"
              />
              I checked this value against the photo
            </label>
          </>
        )}
        {error ? (
          <p role="alert" className="text-label text-danger">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={secondaryButton}>
            Cancel
          </button>
          <button type="submit" disabled={busy || !selected || !checked} className={primaryButton}>
            Save
          </button>
        </div>
      </form>
    </dialog>
  );
}
