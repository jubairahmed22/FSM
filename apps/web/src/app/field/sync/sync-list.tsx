'use client';

import { useState } from 'react';
import { CircleAlert, CloudUpload, LoaderCircle } from 'lucide-react';
import { discard, processQueue, retry, type QueueItem } from '@/lib/field-queue';
import { secondaryButton } from '@/components/ui';
import { useQueue } from '../field-runtime';

function StateLabel({ item }: { item: QueueItem }) {
  if (item.state === 'failed') {
    return (
      <span className="inline-flex items-center gap-1 text-danger">
        <CircleAlert aria-hidden="true" className="size-3.5" /> Not accepted
      </span>
    );
  }
  if (item.state === 'sending') {
    return (
      <span className="inline-flex items-center gap-1 text-info">
        <LoaderCircle aria-hidden="true" className="size-3.5" /> Sending
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-warning">
      <CloudUpload aria-hidden="true" className="size-3.5" /> Waiting
      {item.attempts > 0
        ? ` · tried ${item.attempts} ${item.attempts === 1 ? 'time' : 'times'}`
        : ''}
    </span>
  );
}

export function SyncList() {
  const items = useQueue();
  const [confirming, setConfirming] = useState<string | null>(null);
  if (items === null) return <p className="text-caption text-secondary">Reading this device…</p>;
  if (items.length === 0) {
    return (
      <p role="status" className="text-body text-success">
        All changes saved. Nothing is waiting on this device.
      </p>
    );
  }
  return (
    <>
      <button
        type="button"
        onClick={() => void processQueue(true)}
        className={`${secondaryButton} mb-3 h-11 w-full`}
      >
        Send now
      </button>
      <ul aria-label="Waiting to sync" className="flex flex-col gap-2">
        {items.map((item) => (
          <li key={item.id} className="rounded-md border border-border bg-surface p-3">
            <p className="text-body font-medium">{item.label}</p>
            <p className="text-caption">
              <StateLabel item={item} />
            </p>
            {item.error && <p className="text-caption text-secondary">{item.error}</p>}
            {item.state === 'failed' && (
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void retry(item.id)}
                  className={`${secondaryButton} h-11`}
                >
                  Try again
                </button>
                {confirming === item.id ? (
                  <button
                    type="button"
                    onClick={() => void discard(item.id).then(() => setConfirming(null))}
                    className={`${secondaryButton} h-11 text-danger`}
                  >
                    Discard for good
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirming(item.id)}
                    className={`${secondaryButton} h-11`}
                  >
                    Discard…
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
