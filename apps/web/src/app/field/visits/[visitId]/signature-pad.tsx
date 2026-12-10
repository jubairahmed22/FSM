'use client';

import { useRef, useState, type FormEvent, type PointerEvent } from 'react';
import type { FieldVisit } from '@fsm/contracts';
import { enqueue, type QueueItem } from '@/lib/field-queue';
import { primaryButton, secondaryButton } from '@/components/ui';

const DEFAULT_STATEMENT = 'I confirm the work described was completed to my satisfaction.';

/**
 * TEC-005: the signer signs on the screen. The image, signer, role, purpose and the words they
 * were shown are queued together and stored unchanged; the server records a checksum.
 */
export function SignaturePad({
  visit,
  organizationId,
  mine,
}: {
  visit: FieldVisit;
  organizationId: string;
  mine: QueueItem[];
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [open, setOpen] = useState(false);
  const [inked, setInked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const waiting = mine.filter(
    (i) => i.kind === 'post' && i.endpoint === 'signatures' && i.state !== 'failed',
  );
  const signedCount = visit.signatures.length + waiting.length;

  function point(e: PointerEvent<HTMLCanvasElement>) {
    const c = canvas.current!;
    const rect = c.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * c.width,
      y: ((e.clientY - rect.top) / rect.height) * c.height,
    };
  }
  function down(e: PointerEvent<HTMLCanvasElement>) {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    canvas.current!.setPointerCapture(e.pointerId);
    drawing.current = true;
    const p = point(e);
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#111';
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x + 0.1, p.y + 0.1);
    ctx.stroke();
    setInked(true);
  }
  function move(e: PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    const p = point(e);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  }
  function up() {
    drawing.current = false;
  }
  function clear() {
    const c = canvas.current;
    c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
    setInked(false);
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const signerName = String(data.get('signer-name') ?? '').trim();
    if (!signerName) return setError('Enter the signer’s name.');
    if (!inked || !canvas.current) return setError('Ask the signer to sign in the box.');
    // White background, so the PNG reads well anywhere it is shown.
    const out = document.createElement('canvas');
    out.width = canvas.current.width;
    out.height = canvas.current.height;
    const ctx = out.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(canvas.current, 0, 0);
    const imagePng = out.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
    setError(null);
    await enqueue({
      kind: 'post',
      endpoint: 'signatures',
      id: crypto.randomUUID(),
      organizationId,
      visitId: visit.id,
      label: `Signature of ${signerName} · ${visit.job.number}`,
      occurredAt: new Date().toISOString(),
      body: {
        signerName,
        signerRole: String(data.get('signer-role') ?? 'customer'),
        purpose: String(data.get('signer-purpose') ?? '').trim() || 'Work completed',
        statement: String(data.get('signer-statement') ?? '').trim(),
        imagePng,
      },
    });
    form.reset();
    clear();
    setOpen(false);
  }

  return (
    <section
      aria-labelledby="signature-heading"
      className="rounded-md border border-border bg-surface p-3"
    >
      <h2 id="signature-heading" className="text-label font-semibold">
        Signature
      </h2>
      <p className="text-caption text-secondary" data-testid="signature-status">
        {signedCount === 0
          ? visit.signatureRequired
            ? 'A signature is needed before the job can be completed.'
            : 'No signature yet.'
          : `${signedCount} ${signedCount === 1 ? 'signature' : 'signatures'} captured${
              waiting.length > 0 ? ` · ${waiting.length} waiting to sync` : ''
            }`}
      </p>
      {!open ? (
        <button
          type="button"
          className={`${secondaryButton} mt-2 h-11 w-full`}
          onClick={() => setOpen(true)}
        >
          Capture signature
        </button>
      ) : (
        <form onSubmit={(e) => void save(e)} className="mt-2 flex flex-col gap-2">
          <label htmlFor="signer-name" className="text-caption font-medium">
            Signer’s name
          </label>
          <input
            id="signer-name"
            name="signer-name"
            maxLength={120}
            autoComplete="off"
            className="h-11 rounded-md border border-border-strong bg-surface px-2"
          />
          <label htmlFor="signer-role" className="text-caption font-medium">
            Signing as
          </label>
          <select
            id="signer-role"
            name="signer-role"
            className="h-11 rounded-md border border-border-strong bg-surface px-2"
          >
            <option value="customer">Customer</option>
            <option value="site_contact">Site contact</option>
            <option value="other">Other</option>
          </select>
          <label htmlFor="signer-purpose" className="text-caption font-medium">
            Signing for
          </label>
          <input
            id="signer-purpose"
            name="signer-purpose"
            defaultValue="Work completed"
            maxLength={200}
            className="h-11 rounded-md border border-border-strong bg-surface px-2"
          />
          <label htmlFor="signer-statement" className="text-caption font-medium">
            Statement shown to the signer
          </label>
          <textarea
            id="signer-statement"
            name="signer-statement"
            rows={2}
            maxLength={2000}
            defaultValue={DEFAULT_STATEMENT}
            className="rounded-md border border-border-strong bg-surface p-2 text-body"
          />
          <canvas
            ref={canvas}
            width={600}
            height={200}
            role="img"
            aria-label="Signature box. Sign with a finger or stylus."
            data-testid="signature-canvas"
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
            className="h-36 w-full touch-none rounded-md border border-border-strong bg-white"
          />
          {error ? (
            <p role="alert" className="text-caption text-danger">
              {error}
            </p>
          ) : null}
          <div className="grid grid-cols-3 gap-2">
            <button type="button" className={`${secondaryButton} h-11`} onClick={clear}>
              Clear
            </button>
            <button
              type="button"
              className={`${secondaryButton} h-11`}
              onClick={() => {
                clear();
                setOpen(false);
              }}
            >
              Cancel
            </button>
            <button type="submit" className={`${primaryButton} h-11`}>
              Save
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
