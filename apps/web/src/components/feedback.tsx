'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';

type Tone = 'success' | 'error' | 'info';
interface Toast {
  id: number;
  tone: Tone;
  message: string;
}
interface ConfirmRequest {
  title: string;
  body?: string;
  confirmLabel: string;
  destructive?: boolean;
  resolve: (ok: boolean) => void;
}

interface Feedback {
  /** A short, non-blocking message (PRD 13.4); errors stay until dismissed. */
  toast: (message: string, tone?: Tone) => void;
  /** An accessible replacement for window.confirm; resolves true when confirmed. */
  confirm: (request: Omit<ConfirmRequest, 'resolve'>) => Promise<boolean>;
}

const FeedbackContext = createContext<Feedback | null>(null);

export function useFeedback(): Feedback {
  const value = useContext(FeedbackContext);
  if (!value) throw new Error('useFeedback must be used inside <FeedbackProvider>');
  return value;
}

const TONE_CLASSES: Record<Tone, string> = {
  success: 'border-success/40 bg-success-subtle text-success',
  error: 'border-danger/40 bg-danger-subtle text-danger',
  info: 'border-info/40 bg-info-subtle text-info',
};

export function FeedbackProvider({
  children,
  aboveTabs = false,
}: {
  children: ReactNode;
  /** The field app has a bottom tab bar; toasts sit above it instead of covering it. */
  aboveTabs?: boolean;
}) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const toast = useCallback(
    (message: string, tone: Tone = 'success') => {
      const id = nextId.current++;
      setToasts((t) => [...t.slice(-2), { id, tone, message }]);
      if (tone !== 'error') setTimeout(() => dismiss(id), 5000);
    },
    [dismiss],
  );
  const confirm = useCallback(
    (r: Omit<ConfirmRequest, 'resolve'>) =>
      new Promise<boolean>((resolve) => setRequest({ ...r, resolve })),
    [],
  );

  return (
    <FeedbackContext.Provider value={{ toast, confirm }}>
      {children}
      {/* Polite live region: always mounted so additions are announced. */}
      <div
        aria-live="polite"
        className={`pointer-events-none fixed inset-x-0 z-50 flex flex-col items-center gap-2 px-4 ${aboveTabs ? 'bottom-[calc(5rem+env(safe-area-inset-bottom))]' : 'bottom-4'}`}
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.tone === 'error' ? 'alert' : 'status'}
            className={`pointer-events-auto flex max-w-md items-start gap-3 rounded-md border px-4 py-3 text-label shadow-[var(--fsm-shadow-overlay)] ${TONE_CLASSES[t.tone]}`}
          >
            <span className="flex-1">{t.message}</span>
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              aria-label="Dismiss"
              className="-m-1 rounded p-1 hover:bg-black/5"
            >
              ×
            </button>
          </div>
        ))}
      </div>
      {request ? (
        <ConfirmDialog
          request={request}
          onClose={(ok) => {
            request.resolve(ok);
            setRequest(null);
          }}
        />
      ) : null}
    </FeedbackContext.Provider>
  );
}

function ConfirmDialog({
  request,
  onClose,
}: {
  request: ConfirmRequest;
  onClose: (ok: boolean) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const opener = document.activeElement as HTMLElement | null;
    dialog.showModal();
    return () => opener?.focus();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby="confirm-title"
      aria-describedby={request.body ? 'confirm-body' : undefined}
      // Escape fires "cancel"; treat it as "no".
      onCancel={(e) => {
        e.preventDefault();
        onClose(false);
      }}
      className="m-auto w-full max-w-sm rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40"
    >
      <h2 id="confirm-title" className="text-title-sm font-semibold">
        {request.title}
      </h2>
      {request.body ? (
        <p id="confirm-body" className="mt-2 text-body text-secondary">
          {request.body}
        </p>
      ) : null}
      <div className="mt-5 flex justify-end gap-2">
        <button
          type="button"
          autoFocus
          onClick={() => onClose(false)}
          className="h-10 rounded-md border border-border-strong px-4 font-medium hover:bg-surface-muted"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => onClose(true)}
          className={`h-10 rounded-md px-4 font-medium ${
            request.destructive
              ? 'bg-danger text-white hover:opacity-90'
              : 'bg-brand text-brand-contrast hover:bg-brand-hover'
          }`}
        >
          {request.confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
