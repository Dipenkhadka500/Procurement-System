import axios, { type AxiosError } from 'axios';
import type { ApiEnvelope } from '../types/erp';
import {
  clearOfflineCache,
  enqueueOfflineRequest,
  getOutboxQueue,
  loadCachedResponse,
  markSyncedNow,
  removeQueuedRequest,
  saveCachedResponse,
  setSyncState,
} from './offlineStore';

const TOKEN_KEY = 'dipen_erp_jwt';

type LoadingListener = (delayedActive: boolean) => void;
type UnauthorizedListener = () => void;

const loadingListeners = new Set<LoadingListener>();
const unauthorizedListeners = new Set<UnauthorizedListener>();

let activeRequests = 0;
let delayTimer: ReturnType<typeof setTimeout> | null = null;
let isDelayDialogShown = false;

function notifyLoading(shown: boolean) {
  isDelayDialogShown = shown;
  loadingListeners.forEach((fn) => fn(shown));
}

function beginRequest() {
  activeRequests += 1;
  if (activeRequests === 1 && !delayTimer) {
    delayTimer = setTimeout(() => {
      if (activeRequests > 0) {
        notifyLoading(true);
      }
    }, 250);
  }
}

function endRequest() {
  activeRequests = Math.max(0, activeRequests - 1);
  if (activeRequests === 0) {
    if (delayTimer) {
      clearTimeout(delayTimer);
      delayTimer = null;
    }
    if (isDelayDialogShown) {
      notifyLoading(false);
    }
  }
}

function isOfflineNetworkFailure(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  if (axios.isAxiosError(error)) {
    return !error.response && error.code !== 'ERR_CANCELED';
  }
  return false;
}

export function subscribeDelayedLoading(listener: LoadingListener): () => void {
  loadingListeners.add(listener);
  return () => {
    loadingListeners.delete(listener);
  };
}

export function subscribeUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

let inMemoryToken: string | null = null;

if (typeof window !== 'undefined') {
  try {
    window.localStorage.removeItem(TOKEN_KEY);
    window.sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

export function getStoredToken(): string | null {
  return inMemoryToken;
}

export function setStoredToken(token: string | null): void {
  inMemoryToken = token;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(TOKEN_KEY);
      window.sessionStorage.removeItem(TOKEN_KEY);
    } catch {
      // ignore storage errors
    }
  }
}

export const apiClient = axios.create({
  baseURL: '/api',
  timeout: 30000,
});

apiClient.interceptors.request.use((config) => {
  beginRequest();
  const token = getStoredToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

apiClient.interceptors.response.use(
  (response) => {
    endRequest();
    return response;
  },
  (error: AxiosError<ApiEnvelope<unknown>>) => {
    endRequest();
    if (error.response?.status === 401 && !error.config?.url?.includes('/auth/login')) {
      const currentToken = getStoredToken();
      const rawAuth =
        (error.config?.headers &&
          (typeof error.config.headers.get === 'function'
            ? error.config.headers.get('Authorization')
            : (error.config.headers as Record<string, unknown>).Authorization)) ||
        '';
      const reqAuth = typeof rawAuth === 'string' ? rawAuth.trim() : '';

      // Ignore stale 401 responses from an older/empty token so they cannot wipe a fresh login
      if (currentToken && reqAuth !== `Bearer ${currentToken}`) {
        return Promise.reject(error);
      }

      if (currentToken) {
        setStoredToken(null);
        clearOfflineCache();
        unauthorizedListeners.forEach((fn) => fn());
      }
    }
    return Promise.reject(error);
  }
);

function isActuallyOffline(): boolean {
  return typeof navigator !== 'undefined' && !navigator.onLine;
}

function formatApiError(error: unknown): Error {
  if (axios.isAxiosError<ApiEnvelope<unknown>>(error)) {
    if (!error.response) {
      if (error.code === 'ECONNABORTED') {
        return new Error('Request timed out. Check your connection to the server and try again.');
      }
      return new Error('Could not reach the ERP server. Please check that the server is running and accessible.');
    }
    const msg =
      error.response?.data?.message ||
      error.message ||
      'Network or server error occurred';
    return new Error(msg);
  }
  return error instanceof Error ? error : new Error('Network or server error occurred');
}

function canQueueOffline(url: string, body?: unknown): boolean {
  if (url.startsWith('/auth/')) return false;
  if (typeof FormData !== 'undefined' && body instanceof FormData) return false;
  return true;
}

export async function apiGet<T>(url: string, params?: Record<string, unknown>): Promise<T> {
  if (isActuallyOffline()) {
    const cached = loadCachedResponse<T>(url, params);
    if (cached !== null) return cached;
    throw new Error('Offline mode: this module has not been cached yet. Connect once online to download it.');
  }
  try {
    const res = await apiClient.get<ApiEnvelope<T>>(url, { params });
    saveCachedResponse(url, res.data.data, params);
    return res.data.data;
  } catch (err) {
    if (isOfflineNetworkFailure(err)) {
      const cached = loadCachedResponse<T>(url, params);
      if (cached !== null && isActuallyOffline()) return cached;
    }
    throw formatApiError(err);
  }
}

function queuedEnvelope<T>(message: string): ApiEnvelope<T> {
  return {
    success: true,
    message,
    data: {} as T,
    timestamp: new Date().toISOString(),
  };
}

export async function apiPost<T>(url: string, body?: unknown): Promise<ApiEnvelope<T>> {
  if (isActuallyOffline() && canQueueOffline(url, body)) {
    enqueueOfflineRequest({ method: 'POST', url, body });
    return queuedEnvelope<T>('Saved offline — queued to sync automatically when back online');
  }
  try {
    const res = await apiClient.post<ApiEnvelope<T>>(url, body);
    return res.data;
  } catch (err) {
    if (isActuallyOffline() && canQueueOffline(url, body)) {
      enqueueOfflineRequest({ method: 'POST', url, body });
      return queuedEnvelope<T>('Saved offline — queued to sync automatically when back online');
    }
    throw formatApiError(err);
  }
}

export async function apiPatch<T>(url: string, body?: unknown): Promise<ApiEnvelope<T>> {
  if (isActuallyOffline() && canQueueOffline(url, body)) {
    enqueueOfflineRequest({ method: 'PATCH', url, body });
    return queuedEnvelope<T>('Update saved offline — queued to sync automatically when back online');
  }
  try {
    const res = await apiClient.patch<ApiEnvelope<T>>(url, body);
    return res.data;
  } catch (err) {
    if (isActuallyOffline() && canQueueOffline(url, body)) {
      enqueueOfflineRequest({ method: 'PATCH', url, body });
      return queuedEnvelope<T>('Update saved offline — queued to sync automatically when back online');
    }
    throw formatApiError(err);
  }
}

export async function apiDelete<T>(url: string): Promise<ApiEnvelope<T>> {
  if (isActuallyOffline() && canQueueOffline(url)) {
    enqueueOfflineRequest({ method: 'DELETE', url });
    return queuedEnvelope<T>('Delete saved offline — queued to sync automatically when back online');
  }
  try {
    const res = await apiClient.delete<ApiEnvelope<T>>(url);
    return res.data;
  } catch (err) {
    if (isActuallyOffline() && canQueueOffline(url)) {
      enqueueOfflineRequest({ method: 'DELETE', url });
      return queuedEnvelope<T>('Delete saved offline — queued to sync automatically when back online');
    }
    throw formatApiError(err);
  }
}

export async function syncOfflineQueue(): Promise<{ synced: number; remaining: number; error: string | null }> {
  const queue = getOutboxQueue();
  if (queue.length === 0) {
    return { synced: 0, remaining: 0, error: null };
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { synced: 0, remaining: queue.length, error: 'Still offline' };
  }

  setSyncState(true, null);
  let synced = 0;
  let lastError: string | null = null;

  for (const item of queue) {
    try {
      if (item.method === 'POST') {
        await apiClient.post(item.url, item.body);
      } else if (item.method === 'PATCH') {
        await apiClient.patch(item.url, item.body);
      } else if (item.method === 'DELETE') {
        await apiClient.delete(item.url);
      }
      removeQueuedRequest(item.id);
      synced += 1;
    } catch (err) {
      if (isOfflineNetworkFailure(err)) {
        lastError = 'Connection dropped during sync — remaining items will retry automatically.';
        break;
      }
      // Server returned an explicit validation/conflict error — keep record visible in error message and drop poison item
      lastError = formatApiError(err).message;
      removeQueuedRequest(item.id);
    }
  }

  if (synced > 0) {
    markSyncedNow();
  }
  const remaining = getOutboxQueue().length;
  setSyncState(false, lastError);
  return { synced, remaining, error: lastError };
}

