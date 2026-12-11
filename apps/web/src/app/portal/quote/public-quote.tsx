'use client';

import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';
import { CheckCircle2, Clock, MessageSquareWarning, XCircle } from 'lucide-react';
import type { PublicQuote } from '@fsm/contracts';
import { FormAlert } from '@/components/form';
import { PdfDownload } from '@/components/pdf-download';
import { QuoteDocumentView } from '@/components/quote-document';
import { primaryButton, secondaryButton } from '@/components/ui';
import { fieldErrors, sendJson } from '@/lib/client-api';
import { documentDates } from '@/lib/format';

type Action = PublicQuote['allowedResponses'][number];
type State =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'error' }
  | { kind: 'ready'; quote: PublicQuote };

const subscribe = (onChange: () => void) => {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
};
const readToken = () => decodeURIComponent(window.location.hash.slice(1));
/** The server never sees the fragment; null until the browser reads it. */
const serverToken = () => null;

export function PublicQuoteView() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const token = useSyncExternalStore(subscribe, readToken, serverToken);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    void sendJson<PublicQuote>('/api/v1/public/quotes/view', { token }).then((r) => {
      if (cancelled) return;
      if (r.ok) setState({ kind: 'ready', quote: r.data });
      else setState({ kind: r.status === 404 || r.status === 422 ? 'missing' : 'error' });
    });
    return () => {
      cancelled = true;
    };
  }, [token]);

  if (token === '' || state.kind === 'missing') {
    return (
      <Notice title="This link is not available">
        The link may have been replaced or turned off. Ask the business that sent it for a new one.
      </Notice>
    );
  }
  if (token === null || state.kind === 'loading') {
    return (
      <p role="status" className="text-body text-secondary">
        Loading your quote…
      </p>
    );
  }
  if (state.kind === 'error') {
    return (
      <Notice title="Something went wrong">
        The quote could not be loaded. Reload to try again.
      </Notice>
    );
  }
  return (
    <ReadyQuote
      token={token}
      quote={state.quote}
      onChange={(quote) => setState({ kind: 'ready', quote })}
    />
  );
}

function ReadyQuote({
  token,
  quote,
  onChange,
}: {
  token: string;
  quote: PublicQuote;
  onChange: (quote: PublicQuote) => void;
}) {
  // QUO-006: options are chosen while the quote can be approved; afterwards the approval's
  // choices are shown.
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const canChoose = quote.allowedResponses.includes('approve');
  const approval = quote.response?.action === 'approved' ? quote.response : null;
  const shown = canChoose ? chosen : approval ? new Set(approval.selectedOptions) : undefined;
  return (
    <div className="grid gap-6">
      <StatusBanner quote={quote} />
      <div className="flex justify-end">
        <PdfDownload path="/api/v1/public/quotes/pdf" token={token} />
      </div>
      <QuoteDocumentView
        document={quote.document}
        chosen={shown}
        onToggle={
          canChoose
            ? (i) =>
                setChosen((s) => {
                  const next = new Set(s);
                  if (next.has(i)) next.delete(i);
                  else next.add(i);
                  return next;
                })
            : undefined
        }
      />
      {quote.allowedResponses.length > 0 ? (
        <ResponseForm
          token={token}
          quote={quote}
          selectedOptions={[...chosen].sort((a, b) => a - b)}
          onAnswered={onChange}
        />
      ) : null}
    </div>
  );
}

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-xl rounded-lg border border-border bg-surface p-6">
      <h1 className="text-title-sm font-semibold">{title}</h1>
      <p className="mt-2 text-body text-secondary">{children}</p>
    </div>
  );
}

function StatusBanner({ quote }: { quote: PublicQuote }) {
  const r = quote.response;
  const banner = (
    icon: React.ReactNode,
    title: string,
    body?: string,
    tone = 'border-border bg-surface',
  ) => (
    <div
      role="status"
      data-testid="public-quote-status"
      className={`flex gap-3 rounded-lg border p-4 ${tone}`}
    >
      <span aria-hidden="true" className="mt-0.5 [&>svg]:size-5">
        {icon}
      </span>
      <div>
        <h1 className="text-title-sm font-semibold">{title}</h1>
        {body ? <p className="text-body text-secondary">{body}</p> : null}
      </div>
    </div>
  );
  const from = quote.document.business.name;
  switch (quote.status) {
    case 'sent':
      return banner(
        <Clock />,
        `Quote ${quote.document.number} from ${from}`,
        'Review the quote below, then approve it or ask for changes.',
      );
    case 'changes_requested':
      return banner(
        <MessageSquareWarning />,
        'You asked for changes',
        `${from} will send an updated quote.${r?.comment ? ` Your note: “${r.comment}”` : ''}`,
      );
    case 'being_revised':
      return banner(
        <MessageSquareWarning />,
        'This quote is being updated',
        `${from} is preparing a new version. You can answer once it is sent.`,
      );
    case 'approved':
    case 'converted':
      return banner(
        <CheckCircle2 className="text-success" />,
        'Quote approved',
        r
          ? `Approved by ${r.signerName} on ${documentDates(quote.document, Intl.DateTimeFormat().resolvedOptions().timeZone).date(r.at, 'long')}.`
          : undefined,
        'border-success bg-success-subtle',
      );
    case 'declined':
      return banner(<XCircle />, 'Quote declined', 'Thank you for letting us know.');
    case 'expired':
      return banner(<Clock />, 'This quote has expired', `Contact ${from} for an updated quote.`);
  }
}

const ACTION_LABELS: Record<Action, string> = {
  approve: 'Approve quote',
  request_changes: 'Ask for changes',
  decline: 'Decline',
};

function ResponseForm({
  token,
  quote,
  selectedOptions,
  onAnswered,
}: {
  token: string;
  quote: PublicQuote;
  selectedOptions: number[];
  onAnswered: (quote: PublicQuote) => void;
}) {
  const [action, setAction] = useState<Action>(quote.allowedResponses[0]!);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setPending(true);
    setErrors({});
    setAlert(null);
    const result = await sendJson<PublicQuote>('/api/v1/public/quotes/respond', {
      token,
      revision: quote.document.revision,
      action,
      name: String(data.get('name') ?? '').trim(),
      comment: String(data.get('comment') ?? '').trim(),
      ...(action === 'approve' ? { selectedOptions } : {}),
    });
    setPending(false);
    if (result.ok) {
      onAnswered(result.data);
      return;
    }
    if (result.status === 422) setErrors(fieldErrors(result.problem));
    else setAlert(result.problem.detail ?? 'Your answer was not saved. Try again.');
  }

  return (
    <form
      onSubmit={submit}
      aria-labelledby="respond-heading"
      className="grid gap-4 rounded-lg border border-border bg-surface p-6"
    >
      <h2 id="respond-heading" className="text-title-sm font-semibold">
        Your answer
      </h2>
      {alert ? <FormAlert>{alert}</FormAlert> : null}
      <fieldset className="flex flex-wrap gap-4">
        <legend className="sr-only">What would you like to do?</legend>
        {quote.allowedResponses.map((a) => (
          <label key={a} className="flex items-center gap-2 text-body">
            <input
              type="radio"
              name="action"
              value={a}
              checked={action === a}
              onChange={() => setAction(a)}
              className="size-4"
            />
            {ACTION_LABELS[a]}
          </label>
        ))}
      </fieldset>
      <label className="grid max-w-sm gap-1 text-label font-medium">
        Your full name
        <input
          name="name"
          required
          maxLength={200}
          autoComplete="name"
          aria-invalid={errors.name ? true : undefined}
          className="h-10 rounded-md border border-border-strong bg-surface px-3 text-body font-normal"
        />
        {errors.name ? <span className="text-caption text-danger">{errors.name}</span> : null}
      </label>
      <label className="grid gap-1 text-label font-medium">
        {action === 'request_changes' ? 'What should change?' : 'Comment (optional)'}
        <textarea
          name="comment"
          rows={3}
          maxLength={5000}
          required={action === 'request_changes'}
          aria-invalid={errors.comment ? true : undefined}
          className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body font-normal"
        />
        {errors.comment ? <span className="text-caption text-danger">{errors.comment}</span> : null}
      </label>
      {action === 'approve' ? (
        <p className="text-caption text-secondary">
          By approving you accept revision {quote.document.revision} of this quote, including its
          terms
          {quote.document.lines.some((l) => l.optional)
            ? ` and the ${selectedOptions.length} optional ${selectedOptions.length === 1 ? 'item' : 'items'} you ticked`
            : ''}
          . Your name, the time and this device are recorded.
        </p>
      ) : null}
      <div>
        <button
          type="submit"
          disabled={pending}
          className={action === 'approve' ? primaryButton : secondaryButton}
        >
          {ACTION_LABELS[action]}
        </button>
      </div>
    </form>
  );
}
