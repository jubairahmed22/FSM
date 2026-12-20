'use client';

import type { FieldVisit, FieldVisitSummary } from '@fsm/contracts';
import type { DisplayFormat } from '@fsm/domain';

/**
 * The technician's offline read cache (TEC-007). Only what a technician needs to keep working
 * without signal is kept: the assigned-visit list for the coming week and the field view
 * (no prices) of visits due today or tomorrow, or still under way. Entries are tied to the
 * signed-in user and organization, expire after three days, and are wiped on sign-out and on
 * the sign-in page. Changes made offline do not live here: they go to the write queue
 * (field-queue.ts), which the server reconciles.
 */

export type CacheMeta = {
  userId: string;
  organizationId: string;
  permissions: string[];
  format: DisplayFormat;
};
export type CachedToday = { today: string; visits: FieldVisitSummary[] };
export type Cached<T> = T & { savedAt: number };

const DB = 'fsm-field-cache';
const STORE = 'entries';
/** Pages and built files for the offline view; no customer data. */
export const SHELL_CACHE = 'fsm-field-shell';
export const OFFLINE_PATH = '/field/offline';
const MAX_AGE_MS = 72 * 60 * 60 * 1000;
/** Visit details saved per refresh, at most. */
export const MAX_DETAILS = 20;

/** A read or write that has not finished by now is treated as stuck. */
const STUCK_MS = 3_000;

let dbPromise: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onsuccess = () => {
      const conn = open.result;
      // Another tab upgrading the database needs this connection out of its way.
      conn.onversionchange = () => {
        conn.close();
        dbPromise = null;
      };
      resolve(conn);
    };
    open.onerror = () => reject(open.error);
  });
  return dbPromise;
}

/** Drops the connection so the next call opens a fresh one. */
function resetDb() {
  const stale = dbPromise;
  dbPromise = null;
  void stale?.then((conn) => conn.close()).catch(() => undefined);
}

function once<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('field cache did not answer')), STUCK_MS);
    db()
      .then((conn) => {
        const request = fn(conn.transaction(STORE, mode).objectStore(STORE));
        request.onsuccess = () => {
          clearTimeout(timer);
          resolve(request.result);
        };
        request.onerror = () => {
          clearTimeout(timer);
          reject(request.error);
        };
      })
      .catch((error: unknown) => {
        clearTimeout(timer);
        reject(error);
      });
  });
}

/**
 * One read or write. A connection can stall, for example while the page that was just left
 * still holds it, so a stuck call reopens the database and tries once more rather than leaving
 * the technician looking at "Loading…" with no signal.
 */
async function tx<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>) {
  try {
    return await once(mode, fn);
  } catch {
    resetDb();
    return once(mode, fn);
  }
}

async function get<T>(key: string): Promise<Cached<T> | null> {
  const value = (await tx('readonly', (s) => s.get(key))) as Cached<T> | undefined;
  if (!value) return null;
  if (Date.now() - value.savedAt > MAX_AGE_MS) {
    await tx('readwrite', (s) => s.delete(key));
    return null;
  }
  return value;
}

function set<T extends object>(key: string, value: T) {
  return tx('readwrite', (s) => s.put({ ...value, savedAt: Date.now() }, key));
}

/** Starts the cache for this user and organization, wiping anything saved for someone else. */
async function claim(meta: CacheMeta) {
  const current = await get<CacheMeta>('meta');
  if (
    current &&
    (current.userId !== meta.userId || current.organizationId !== meta.organizationId)
  ) {
    await tx('readwrite', (s) => s.clear());
  }
  await set('meta', meta);
}

/** Saves the visit list and drops saved details of visits no longer on it. */
export async function saveToday(meta: CacheMeta, today: CachedToday, keep: string[]) {
  await claim(meta);
  await set('today', today);
  const keys = (await tx('readonly', (s) => s.getAllKeys())) as string[];
  const wanted = new Set(keep.map((id) => `visit:${id}`));
  for (const key of keys) {
    if (key.startsWith('visit:') && !wanted.has(key)) await tx('readwrite', (s) => s.delete(key));
  }
}

export async function saveVisit(meta: CacheMeta, visit: FieldVisit) {
  await claim(meta);
  await set(`visit:${visit.id}`, { visit });
}

export async function readMeta() {
  return get<CacheMeta>('meta');
}
export async function readToday() {
  return get<CachedToday>('today');
}
export async function readVisit(id: string) {
  return get<{ visit: FieldVisit }>(`visit:${id}`);
}
export async function savedVisitIds(): Promise<Set<string>> {
  const keys = (await tx('readonly', (s) => s.getAllKeys())) as string[];
  return new Set(keys.filter((k) => k.startsWith('visit:')).map((k) => k.slice(6)));
}

/**
 * Keeps the offline page and the files it loads on the device. The page holds no customer
 * data; it reads this cache when it opens.
 */
export async function saveOfflineShell() {
  if (typeof caches === 'undefined') return;
  const res = await fetch(OFFLINE_PATH, { credentials: 'same-origin' }).catch(() => null);
  if (!res?.ok || res.redirected) return;
  const html = await res.clone().text();
  const cache = await caches.open(SHELL_CACHE);
  await cache.put(OFFLINE_PATH, res);
  const assets = new Set([...html.matchAll(/\/_next\/static\/[^"'\s)\\]+/g)].map((m) => m[0]));
  await Promise.all(
    [...assets].map(async (path) => {
      if (await cache.match(path)) return;
      await cache.add(path).catch(() => undefined);
    }),
  );
}

/** Removes everything this file saved: the read cache and the offline page. */
export async function clearFieldCache() {
  try {
    if (typeof indexedDB !== 'undefined') {
      await tx('readwrite', (s) => s.clear());
    }
  } catch {
    // The database may never have been opened on this device.
  }
  if (typeof caches !== 'undefined') await caches.delete(SHELL_CACHE).catch(() => false);
}
