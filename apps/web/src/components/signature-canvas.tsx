'use client';

import { forwardRef, useImperativeHandle, useRef, type PointerEvent } from 'react';

export interface SignatureCanvasHandle {
  clear(): void;
  /** The drawing on a white background as PNG base64 (no data: prefix); null if blank. */
  toPngBase64(): string | null;
}

/** A box to sign in with a finger, pen or mouse (VIS-025, TEC-005). */
export const SignatureCanvas = forwardRef<
  SignatureCanvasHandle,
  { label: string; onInk?: (inked: boolean) => void }
>(function SignatureCanvas({ label, onInk }, ref) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const inked = useRef(false);

  useImperativeHandle(ref, () => ({
    clear() {
      const c = canvas.current;
      c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
      inked.current = false;
      onInk?.(false);
    },
    toPngBase64() {
      if (!inked.current || !canvas.current) return null;
      const out = document.createElement('canvas');
      out.width = canvas.current.width;
      out.height = canvas.current.height;
      const ctx = out.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(canvas.current, 0, 0);
      return out.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
    },
  }));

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
    if (!inked.current) {
      inked.current = true;
      onInk?.(true);
    }
  }
  function move(e: PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    const p = point(e);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  }

  return (
    <canvas
      ref={canvas}
      width={600}
      height={200}
      role="img"
      aria-label={label}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={() => (drawing.current = false)}
      onPointerLeave={() => (drawing.current = false)}
      className="h-40 w-full touch-none rounded-md border border-border-strong bg-white"
    />
  );
});
