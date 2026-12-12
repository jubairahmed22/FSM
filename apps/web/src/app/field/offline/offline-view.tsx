'use client';

import { useEffect, useState } from 'react';
import { ChevronLeft, CloudOff, Wifi } from 'lucide-react';
import type { FieldVisit, FieldVisitSummary } from '@fsm/contracts';
import { displayFormatter } from '@fsm/domain';
import { DisplayFormatProvider } from '@/components/display-format';
import {
  OFFLINE_PATH,
  readMeta,
  readToday,
  readVisit,
  savedVisitIds,
  type CacheMeta,
  type CachedToday,
} from '@/lib/field-cache';
import { TodayList } from '../today/today-list';
import { VisitWorkspace } from '../visits/[visitId]/visit-workspace';

type State =
  | { kind: 'loading' }
  | { kind: 'missing'; from: string }
  | {
      kind: 'today';
      from: string;
      meta: CacheMeta;
      today: CachedToday & { savedAt: number };
      available: Set<string>;
    }
  | { kind: 'visit'; from: string; meta: CacheMeta; visit: FieldVisit; savedAt: number };

const VISIT_PATH = /^\/field\/visits\/([0-9a-f-]{36})$/i;

function offlineHref(path: string) {
  return `${OFFLINE_PATH}?${new URLSearchParams({ from: path })}`;
}

async function load(from: string): Promise<State> {
  const meta = await readMeta();
  if (!meta) return { kind: 'missing', from };
  const match = VISIT_PATH.exec(from);
  if (match) {
    const saved = await readVisit(match[1]!);
    if (!saved) return { kind: 'missing', from };
    return { kind: 'visit', from, meta, visit: saved.visit, savedAt: saved.savedAt };
  }
  const today = await readToday();
  if (!today) return { kind: 'missing', from };
  return { kind: 'today', from, meta, today, available: await savedVisitIds() };
}

function useOnline() {
  const [online, setOnline] = useState(false);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    const timer = setTimeout(update, 0);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return online;
}

/**
 * The saved copy of the technician's assigned work (TEC-007). Status changes, notes, photos,
 * checklist answers and signatures made here go to the device's queue like any other field
 * change and are sent, in order, when the connection returns; anything the server refuses
 * (the visit was cancelled or reassigned meanwhile, for example) shows as failed in Sync.
 */
export function OfflineView() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const online = useOnline();

  useEffect(() => {
    const from = new URLSearchParams(window.location.search).get('from') ?? '/field/today';
    let live = true;
    load(from.startsWith('/field/') ? from : '/field/today').then(
      (next) => live && setState(next),
      () => live && setState({ kind: 'missing', from }),
    );
    return () => {
      live = false;
    };
  }, []);

  if (state.kind === 'loading') return <p className="text-body text-secondary">Loading…</p>;

  const banner = (savedAt?: number, format?: CacheMeta['format']) => (
    <div
      role="status"
      data-testid="offline-banner"
      className="mb-4 flex flex-col gap-1 rounded-md border border-warning bg-surface p-3 text-caption"
    >
      {online ? (
        <p className="flex items-center gap-1.5 font-medium">
          <Wifi aria-hidden="true" className="size-4" />
          You are back online.{' '}
          <a href={state.from} className="text-brand underline">
            Open the latest version
          </a>
        </p>
      ) : (
        <p className="flex items-center gap-1.5 font-medium">
          <CloudOff aria-hidden="true" className="size-4" />
          You are offline.
        </p>
      )}
      {savedAt && format ? (
        <p className="text-secondary">
          Showing the copy saved on this device at{' '}
          {displayFormatter(format).dateTime(new Date(savedAt))}. It may be out of date. Changes you
          make are kept on this device and sent when you reconnect.
        </p>
      ) : null}
    </div>
  );

  if (state.kind === 'missing') {
    return (
      <>
        <h1 className="mb-4 text-title font-semibold">Not saved on this device</h1>
        {banner()}
        <p className="text-body">
          This page was not saved for offline use. Your visits for today and tomorrow are saved when
          you open Today with a connection.
        </p>
        {state.from !== '/field/today' && (
          <a href={offlineHref('/field/today')} className="mt-3 inline-block text-label text-brand">
            Open the saved visit list
          </a>
        )}
      </>
    );
  }

  if (state.kind === 'today') {
    return (
      <>
        <h1 className="mb-4 text-title font-semibold">Today</h1>
        {banner(state.today.savedAt, state.meta.format)}
        <TodayList
          visits={state.today.visits as FieldVisitSummary[]}
          today={state.today.today}
          format={state.meta.format}
          hrefOf={(v) => offlineHref(`/field/visits/${v.id}`)}
          available={state.available}
        />
      </>
    );
  }

  return (
    <>
      <a
        href={offlineHref('/field/today')}
        className="mb-3 inline-flex min-h-[var(--fsm-touch-target)] items-center gap-1 text-label text-brand"
      >
        <ChevronLeft aria-hidden="true" className="size-4" />
        Today
      </a>
      {banner(state.savedAt, state.meta.format)}
      <DisplayFormatProvider value={state.meta.format}>
        <VisitWorkspace
          visit={state.visit}
          organizationId={state.meta.organizationId}
          organizationTimezone={state.meta.format.timeZone}
          permissions={state.meta.permissions}
        />
      </DisplayFormatProvider>
    </>
  );
}
