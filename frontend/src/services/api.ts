import axios, { type AxiosError } from 'axios';
import type { ApiEnvelope } from '../types/erp';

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

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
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
      setStoredToken(null);
      unauthorizedListeners.forEach((fn) => fn());
    }
    const msg =
      error.response?.data?.message ||
      error.message ||
      'Network or server error occurred';
    return Promise.reject(new Error(msg));
  }
);

export async function apiGet<T>(url: string, params?: Record<string, unknown>): Promise<T> {
  const res = await apiClient.get<ApiEnvelope<T>>(url, { params });
  return res.data.data;
}

export async function apiPost<T>(url: string, body?: unknown): Promise<ApiEnvelope<T>> {
  const res = await apiClient.post<ApiEnvelope<T>>(url, body);
  return res.data;
}

export async function apiPatch<T>(url: string, body?: unknown): Promise<ApiEnvelope<T>> {
  const res = await apiClient.patch<ApiEnvelope<T>>(url, body);
  return res.data;
}

export async function apiDelete<T>(url: string): Promise<ApiEnvelope<T>> {
  const res = await apiClient.delete<ApiEnvelope<T>>(url);
  return res.data;
}
