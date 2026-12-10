'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { CloudOff, CloudUpload, CircleAlert, CircleCheck } from 'lucide-react';
import { listQueue, processQueue, subscribe, type QueueItem } from '@/lib/field-queue';

/** The queue as stored on this device, kept current across tabs. `null` until first read. */
export function useQueue(): QueueItem[] | null {
  const [items, setItems] = useState<QueueItem[] | null>(null);
  useEffect(() => {
    let live = true;
    const load = () =>
      listQueue().then(
        (next) => live && setItems(next),
        () => live && setItems([]),
      );
    void load();
    const unsubscribe = subscribe(() => void load());
    return () => {
      live = false;
      unsubscribe();
    };
  }, []);
  return items;
}

function useOnline() {
  const [online, setOnline] = useState(true);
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
 * Registers the service worker and keeps the write queue moving: on load, when the connection
 * returns, and every 15 seconds while anything waits (backoff is applied per item).
 */
export function FieldRuntime() {
  useEffect(() => {
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }
    const kick = () => void processQueue();
    const reconnected = () => void processQueue(true);
    kick();
    window.addEventListener('online', reconnected);
    const timer = setInterval(kick, 15_000);
    return () => {
      window.removeEventListener('online', reconnected);
      clearInterval(timer);
    };
  }, []);
  return null;
}

/** Always-visible sync state in the field header (C-2: never a silent loss). */
export function SyncStatus() {
  const items = useQueue();
  const online = useOnline();
  if (items === null) return null;
  const failed = items.filter((i) => i.state === 'failed').length;
  const waiting = items.length - failed;
  const [Icon, text, tone] =
    failed > 0
      ? [CircleAlert, `${failed} failed to sync`, 'text-danger']
      : waiting > 0
        ? [
            online ? CloudUpload : CloudOff,
            `${waiting} waiting to sync${online ? '' : ' · offline'}`,
            'text-warning',
          ]
        : online
          ? [CircleCheck, 'All changes saved', 'text-success']
          : [CloudOff, 'Offline · nothing waiting', 'text-secondary'];
  return (
    <Link
      href="/field/sync"
      data-testid="sync-status"
      className={`ml-auto flex min-h-[var(--fsm-touch-target)] items-center gap-1.5 text-caption font-medium ${tone}`}
    >
      <Icon aria-hidden="true" className="size-4" />
      <span role="status">{text}</span>
    </Link>
  );
}
