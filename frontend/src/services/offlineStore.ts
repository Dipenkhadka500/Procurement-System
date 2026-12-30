export interface QueuedRequest {
  id: string;
  method: 'POST' | 'PATCH' | 'DELETE';
  url: string;
  body?: unknown;
  createdAt: string;
  label?: string;
}

export interface OfflineStateSnapshot {
  pendingCount: number;
  isSyncing: boolean;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
}

const CACHE_PREFIX = 'dipen_offline_cache:';
const OUTBOX_KEY = 'dipen_offline_outbox';
const AUTH_USER_KEY = 'dipen_offline_auth_user';
const MASTER_KEY = 'dipen_offline_master_bundle';
const LAST_SYNC_KEY = 'dipen_offline_last_sync';

type Listener = (snapshot: OfflineStateSnapshot) => void;
const listeners = new Set<Listener>();

let isSyncingFlag = false;
let lastSyncError: string | null = null;

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Handle quota exhaustion gracefully by pruning oldest cache entries first
    try {
      const cacheKeys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(CACHE_PREFIX)) cacheKeys.push(k);
      }
      if (cacheKeys.length > 0) {
        cacheKeys.slice(0, Math.ceil(cacheKeys.length / 2)).forEach((k) => localStorage.removeItem(k));
        localStorage.setItem(key, JSON.stringify(value));
      }
    } catch {
      // Ignore if storage is disabled
    }
  }
}

export function buildCacheKey(url: string, params?: Record<string, unknown>): string {
  const cleanUrl = url.split('?')[0];
  if (!params || Object.keys(params).length === 0) return `${CACHE_PREFIX}${cleanUrl}`;
  const sorted = Object.keys(params)
    .sort()
    .filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== '')
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(params[k]))}`)
    .join('&');
  return sorted ? `${CACHE_PREFIX}${cleanUrl}?${sorted}` : `${CACHE_PREFIX}${cleanUrl}`;
}

export function saveCachedResponse<T>(url: string, data: T, params?: Record<string, unknown>): void {
  writeJson(buildCacheKey(url, params), { data, savedAt: new Date().toISOString() });
}

export function loadCachedResponse<T>(url: string, params?: Record<string, unknown>): T | null {
  const hit = readJson<{ data: T; savedAt: string }>(buildCacheKey(url, params));
  return hit ? hit.data : null;
}

function purgeLegacyAuthKeys(): void {
  try {
    localStorage.removeItem(AUTH_USER_KEY);
    localStorage.removeItem(MASTER_KEY);
  } catch {
    // ignore if storage is disabled
  }
}

export function saveOfflineSession<U, M>(_user: U | null, _master: M | null): void {
  // Auth sessions are strictly ephemeral in memory and must never be persisted to disk.
  purgeLegacyAuthKeys();
}

export function loadOfflineSession<U, M>(): { user: U | null; master: M | null } {
  purgeLegacyAuthKeys();
  return {
    user: null,
    master: null,
  };
}

export function clearOfflineCache(): void {
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX)) toRemove.push(k);
    }
    toRemove.forEach((k) => localStorage.removeItem(k));
    localStorage.removeItem(AUTH_USER_KEY);
    localStorage.removeItem(MASTER_KEY);
    if (typeof window !== 'undefined' && 'caches' in window) {
      window.caches.delete('dipen-api-get-cache').catch(() => {});
    }
  } catch {
    // ignore
  }
}

export function getOutboxQueue(): QueuedRequest[] {
  return readJson<QueuedRequest[]>(OUTBOX_KEY) || [];
}

function saveOutboxQueue(queue: QueuedRequest[]): void {
  writeJson(OUTBOX_KEY, queue);
  emitSnapshot();
}

export function enqueueOfflineRequest(req: Omit<QueuedRequest, 'id' | 'createdAt'>): QueuedRequest {
  const entry: QueuedRequest = {
    ...req,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
  };
  const queue = getOutboxQueue();
  queue.push(entry);
  saveOutboxQueue(queue);
  return entry;
}

export function getOfflineSnapshot(): OfflineStateSnapshot {
  return {
    pendingCount: getOutboxQueue().length,
    isSyncing: isSyncingFlag,
    lastSyncedAt: localStorage.getItem(LAST_SYNC_KEY),
    lastSyncError,
  };
}

function emitSnapshot(): void {
  const snap = getOfflineSnapshot();
  listeners.forEach((fn) => fn(snap));
}

export function subscribeOfflineState(listener: Listener): () => void {
  listeners.add(listener);
  listener(getOfflineSnapshot());
  return () => {
    listeners.delete(listener);
  };
}

export function setSyncState(syncing: boolean, error: string | null = null): void {
  isSyncingFlag = syncing;
  lastSyncError = error;
  emitSnapshot();
}

export function removeQueuedRequest(id: string): void {
  const next = getOutboxQueue().filter((q) => q.id !== id);
  saveOutboxQueue(next);
}

export function markSyncedNow(): void {
  try {
    localStorage.setItem(LAST_SYNC_KEY, new Date().toISOString());
  } catch {
    // ignore
  }
  emitSnapshot();
}
