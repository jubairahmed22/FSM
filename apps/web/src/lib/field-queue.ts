'use client';

import type { FieldAction } from '@fsm/domain';
import type { Media, UploadSession } from '@fsm/contracts';
import { sendJson } from './client-api';

/**
 * The technician's durable write queue (TEC-006, C-2, VIS-004). Every change made in the field
 * is first written to IndexedDB with an id generated on the device, then sent in order. The
 * server treats a repeated id as the same change, so sending again after a lost response,
 * a crash or a day offline never duplicates anything. Items leave the queue only when the
 * server has confirmed them; anything the server refuses stays visible as failed.
 */

type Base = {
  /** The operation id (actions, notes) or the asset id (media); also the IndexedDB key. */
  id: string;
  organizationId: string;
  visitId: string;
  /** Shown in the sync list, e.g. "Arrived · J-0012". */
  label: string;
  createdAt: number;
  state: 'pending' | 'sending' | 'failed';
  attempts: number;
  error?: string;
  nextAttemptAt?: number;
};

export type ActionOp = Base & { kind: 'action'; action: FieldAction; occurredAt: string };
export type NoteOp = Base & { kind: 'note'; body: string; occurredAt: string };
export type MediaOp = Base & {
  kind: 'media';
  projectId: string;
  blob: Blob;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  checksumSha256: string;
  capturedAt: string;
  capturedTzOffsetMinutes: number;
  location: {
    latitude: number;
    longitude: number;
    accuracyM: number | null;
    source: 'device';
  } | null;
};
/** Checklist answers and submissions, and signatures (VIS-016, TEC-005). */
export type PostOp = Base & {
  kind: 'post';
  endpoint: 'checklist-responses' | 'checklist-submissions' | 'signatures';
  occurredAt: string;
  body: Record<string, unknown>;
};
export type QueueItem = ActionOp | NoteOp | MediaOp | PostOp;
export type NewQueueItem =
  | Omit<ActionOp, 'createdAt' | 'state' | 'attempts'>
  | Omit<NoteOp, 'createdAt' | 'state' | 'attempts'>
  | Omit<MediaOp, 'createdAt' | 'state' | 'attempts'>
  | Omit<PostOp, 'createdAt' | 'state' | 'attempts'>;

const DB = 'fsm-field';
const STORE = 'queue';
const CHANNEL = 'fsm-field-queue';

let dbPromise: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: 'id' });
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  return dbPromise;
}

async function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>) {
  const store = (await db()).transaction(STORE, mode).objectStore(STORE);
  return new Promise<T>((resolve, reject) => {
    const request = fn(store);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

const listeners = new Set<() => void>();
let channel: BroadcastChannel | null = null;
function notify() {
  for (const l of listeners) l();
  channel?.postMessage('changed');
}

/** Calls `listener` whenever the queue changes, in this tab or another. */
export function subscribe(listener: () => void) {
  if (!channel && typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = () => {
      for (const l of listeners) l();
    };
  }
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function listQueue(): Promise<QueueItem[]> {
  const all = await run<QueueItem[]>('readonly', (s) => s.getAll() as IDBRequest<QueueItem[]>);
  return all.sort((a, b) => a.createdAt - b.createdAt);
}

async function put(item: QueueItem) {
  await run('readwrite', (s) => s.put(item));
  notify();
}

async function remove(id: string) {
  await run('readwrite', (s) => s.delete(id));
  notify();
}

/** Saves a change on the device first; it is sent as soon as there is a connection. */
export async function enqueue(item: NewQueueItem) {
  await put({ ...item, createdAt: Date.now(), state: 'pending', attempts: 0 } as QueueItem);
  void processQueue();
}

/** Puts a failed item back in line. */
export async function retry(id: string) {
  const item = (await listQueue()).find((i) => i.id === id);
  if (!item) return;
  await put({ ...item, state: 'pending', error: undefined, nextAttemptAt: undefined });
  void processQueue();
}

/** Deliberately drops an item that will never succeed; the caller confirms with the user. */
export async function discard(id: string) {
  await remove(id);
}

export async function sha256Hex(blob: Blob) {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

type Outcome = { done: true } | { retry: string } | { fail: string };

/** Network trouble and server overload are retried; refusals are shown to the user. */
function classify(status: number, detail: string | undefined): Outcome {
  if (status === 0 || status === 408 || status === 429 || status >= 500) {
    return { retry: detail ?? 'Waiting for a connection.' };
  }
  return { fail: detail ?? 'The server refused this change.' };
}

async function send(item: QueueItem): Promise<Outcome> {
  const org = { organizationId: item.organizationId };
  if (item.kind === 'post') {
    const result = await sendJson(
      `/api/v1/field/visits/${item.visitId}/${item.endpoint}`,
      { ...item.body, operationId: item.id, occurredAt: item.occurredAt },
      org,
    );
    if (result.ok) return { done: true };
    return classify(result.status, result.problem.detail ?? result.problem.errors?.[0]?.message);
  }
  if (item.kind === 'action' || item.kind === 'note') {
    const path = `/api/v1/field/visits/${item.visitId}/${item.kind === 'action' ? 'actions' : 'notes'}`;
    const body =
      item.kind === 'action'
        ? { operationId: item.id, occurredAt: item.occurredAt, action: item.action }
        : { operationId: item.id, occurredAt: item.occurredAt, body: item.body };
    const result = await sendJson(path, body, org);
    if (result.ok) return { done: true };
    return classify(result.status, result.problem.detail ?? result.problem.errors?.[0]?.message);
  }
  // Media: start (or resume) the session, send the bytes unless already stored, confirm.
  const session = await sendJson<UploadSession>(
    `/api/v1/projects/${item.projectId}/media/upload-sessions`,
    {
      id: item.id,
      fileName: item.fileName,
      contentType: item.contentType,
      sizeBytes: item.sizeBytes,
      checksumSha256: item.checksumSha256,
      visitId: item.visitId,
      capturedAt: item.capturedAt,
      capturedTzOffsetMinutes: item.capturedTzOffsetMinutes,
      location: item.location,
      device: navigator.userAgent.slice(0, 200),
    },
    org,
  );
  if (!session.ok) {
    return classify(session.status, session.problem.detail ?? session.problem.errors?.[0]?.message);
  }
  if (session.data.upload) {
    const res = await fetch(session.data.upload.url, {
      method: 'PUT',
      headers: session.data.upload.headers,
      body: item.blob,
    }).catch(() => null);
    if (!res) return { retry: 'The upload was interrupted.' };
    if (!res.ok) return classify(res.status, 'The file could not be stored.');
  }
  const done = await sendJson<Media>(`/api/v1/media/${item.id}/complete`, undefined, org);
  if (!done.ok) return classify(done.status, done.problem.detail);
  if (done.data.status === 'failed')
    return { fail: 'The file was rejected as damaged or unsupported.' };
  return { done: true };
}

let running: Promise<void> | null = null;

/**
 * Sends waiting items oldest first. One run at a time per tab; a network failure stops the
 * run and backs off, so items keep their order. Failed items are skipped until retried.
 * `force` ignores the backoff, for when the connection has just returned or the user asks.
 */
export function processQueue(force = false): Promise<void> {
  if (running) return running;
  const run = async () => {
    // Re-read after every item, so changes made while sending are picked up in this run.
    for (;;) {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      const item = (await listQueue()).find((i) => i.state !== 'failed');
      if (!item) return;
      if (!force && item.nextAttemptAt && item.nextAttemptAt > Date.now()) return;
      await put({ ...item, state: 'sending' });
      const outcome = await send(item).catch((e: unknown): Outcome => ({
        retry: e instanceof Error ? e.message : 'Unexpected error',
      }));
      if ('done' in outcome) {
        await remove(item.id);
      } else if ('fail' in outcome) {
        await put({ ...item, state: 'failed', error: outcome.fail, attempts: item.attempts + 1 });
      } else {
        const attempts = item.attempts + 1;
        await put({
          ...item,
          state: 'pending',
          error: outcome.retry,
          attempts,
          nextAttemptAt: Date.now() + Math.min(60_000, 1000 * 2 ** Math.min(attempts, 6)),
        });
        return;
      }
    }
  };
  // Cleared asynchronously: a run that returns before its first await (offline) must not
  // clear the slot before it has been filled, or the queue would stay locked.
  running = run().finally(() => {
    running = null;
  });
  return running;
}
