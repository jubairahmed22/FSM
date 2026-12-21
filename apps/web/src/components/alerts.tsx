'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { Alert, AlertList } from '@fsm/contracts';
import { useDisplayFormat } from '@/components/display-format';
import { getJson, sendJson } from '@/lib/client-api';

/** Fired when alerts are read here, so every unread badge on the page updates at once. */
const READ_EVENT = 'fsm:alerts-read';
const POLL_MS = 60_000;

/** The member's unread alert count, refreshed every minute, on focus and after reading. */
export function useUnreadAlerts(organizationId: string): number {
  const [unread, setUnread] = useState(0);
  const refresh = useCallback(async () => {
    const result = await getJson<AlertList>('/api/v1/me/alerts?limit=1', organizationId);
    if (result.ok) setUnread(result.data.unread);
  }, [organizationId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- first load after hydration
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, POLL_MS);
    const onFocus = () => void refresh();
    const onRead = (e: Event) => setUnread((e as CustomEvent<number>).detail);
    window.addEventListener('focus', onFocus);
    window.addEventListener(READ_EVENT, onRead);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener(READ_EVENT, onRead);
    };
  }, [refresh]);
  return unread;
}

/** A count badge for a navigation item; announces the number to screen readers. */
export function UnreadBadge({ count, className = '' }: { count: number; className?: string }) {
  if (count <= 0) return null;
  return (
    <span
      data-testid="unread-alerts"
      className={`inline-flex min-w-5 items-center justify-center rounded-full bg-danger px-1.5 text-[11px] font-semibold leading-5 text-white ${className}`}
    >
      {count > 99 ? '99+' : count}
      <span className="sr-only"> unread</span>
    </span>
  );
}

function ago(iso: string, now: number, locale: string): string | null {
  const minutes = Math.round((now - Date.parse(iso)) / 60_000);
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (minutes < 1) return rtf.format(0, 'second');
  if (minutes < 60) return rtf.format(-minutes, 'minute');
  if (minutes < 24 * 60) return rtf.format(-Math.round(minutes / 60), 'hour');
  if (minutes < 7 * 24 * 60) return rtf.format(-Math.round(minutes / 1440), 'day');
  return null;
}

/**
 * The member's alerts, newest first. Opening the list marks everything shown as read, but the
 * ones that were new keep their marker until the page is left, so it is clear what arrived.
 */
export function AlertFeed({
  organizationId,
  locale,
  initial,
}: {
  organizationId: string;
  locale: string;
  initial: AlertList;
}) {
  const fmt = useDisplayFormat();
  const [alerts, setAlerts] = useState<Alert[]>(initial.data);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    if (initial.unread === 0) return;
    void sendJson<{ unread: number }>('/api/v1/me/alerts/read', {}, { organizationId }).then(
      (r) => {
        if (r.ok) window.dispatchEvent(new CustomEvent(READ_EVENT, { detail: r.data.unread }));
      },
    );
  }, [initial.unread, organizationId]);

  async function more() {
    if (!cursor) return;
    setLoading(true);
    setFailed(false);
    const r = await getJson<AlertList>(
      `/api/v1/me/alerts?limit=30&cursor=${cursor}`,
      organizationId,
    );
    setLoading(false);
    if (!r.ok) return setFailed(true);
    setAlerts((a) => [...a, ...r.data.data]);
    setCursor(r.data.nextCursor);
  }

  return (
    <div className="grid gap-3">
      <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface">
        {alerts.map((a) => {
          const fresh = a.readAt === null;
          const when = ago(a.createdAt, now, locale) ?? fmt.dateTime(a.createdAt);
          const body = (
            <>
              <span
                aria-hidden="true"
                className={`mt-2 size-2 shrink-0 rounded-full ${fresh ? 'bg-brand' : 'bg-transparent'}`}
              />
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className={`text-body ${fresh ? 'font-semibold' : ''}`}>
                  {fresh ? <span className="sr-only">New: </span> : null}
                  {a.headline}
                </span>
                <time dateTime={a.createdAt} className="text-caption text-secondary">
                  {when}
                </time>
              </span>
            </>
          );
          return (
            <li key={a.id}>
              {a.path ? (
                <Link
                  href={a.path}
                  className="flex min-h-[var(--fsm-touch-target)] gap-3 px-4 py-3 hover:bg-surface-muted"
                >
                  {body}
                </Link>
              ) : (
                <div className="flex gap-3 px-4 py-3">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
      {failed ? (
        <p role="alert" className="text-label text-danger">
          More alerts could not be loaded. Try again.
        </p>
      ) : null}
      {cursor ? (
        <button
          type="button"
          onClick={() => void more()}
          disabled={loading}
          className="h-11 justify-self-center rounded-md border border-border-strong px-4 font-medium hover:bg-surface-muted disabled:opacity-60"
        >
          {loading ? 'Loading…' : 'Show older alerts'}
        </button>
      ) : null}
    </div>
  );
}
