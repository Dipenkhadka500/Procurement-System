import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { subscribeDelayedLoading } from '../services/api';
import { CheckCircle2, AlertTriangle, XCircle, X } from 'lucide-react';

interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'info';
  title: string;
  message: string;
}

interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  tone?: 'primary' | 'danger';
}

interface NotificationContextValue {
  notifySuccess: (title: string, message?: string) => void;
  notifyError: (title: string, message?: string) => void;
  confirmAction: (opts: ConfirmOptions) => Promise<boolean>;
}

const NotificationContext = createContext<NotificationContextValue | null>(null);

export const NotificationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [delayedLoading, setDelayedLoading] = useState(false);
  const [confirmState, setConfirmState] = useState<{
    opts: ConfirmOptions;
    resolve: (ok: boolean) => void;
  } | null>(null);

  useEffect(() => {
    return subscribeDelayedLoading(setDelayedLoading);
  }, []);

  const pushToast = useCallback((type: ToastItem['type'], title: string, message = '') => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((prev) => [...prev.slice(-3), { id, type, title, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const notifySuccess = useCallback(
    (title: string, message = '') => pushToast('success', title, message),
    [pushToast]
  );
  const notifyError = useCallback(
    (title: string, message = '') => pushToast('error', title, message),
    [pushToast]
  );

  const confirmAction = useCallback((opts: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      setConfirmState({ opts, resolve });
    });
  }, []);

  const handleConfirmChoice = (ok: boolean) => {
    if (confirmState) {
      confirmState.resolve(ok);
      setConfirmState(null);
    }
  };

  return (
    <NotificationContext.Provider value={{ notifySuccess, notifyError, confirmAction }}>
      {children}

      {/* Centered Circular Loading Notification Dialog (static non-animated indicator on delay) */}
      {delayedLoading && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#091e17]/40 backdrop-blur-[1px]"
          role="status"
          aria-live="polite"
        >
          <div className="flex flex-col items-center gap-3 rounded-xl border border-[#d8e2dc] bg-white px-7 py-6 shadow-xl dark:border-[#1f4236] dark:bg-[#0f221b]">
            <div className="flex h-14 w-14 items-center justify-center rounded-full border-4 border-emerald-600/25 bg-emerald-50 dark:bg-emerald-950/60">
              <div className="h-7 w-7 rounded-full border-4 border-emerald-700 dark:border-emerald-400" />
            </div>
            <div className="text-center">
              <p className="text-sm font-semibold text-[#0f241d] dark:text-white">Processing Request</p>
              <p className="mt-0.5 text-xs text-[#5e7368] dark:text-[#e2ebe6]">Synchronizing with Yantra database...</p>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Dialog */}
      {confirmState && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#091e17]/50 p-4 backdrop-blur-[1px] dark:bg-black/65">
          <div className="w-full max-w-md rounded-xl border border-[#d8e2dc] bg-white p-6 shadow-xl dark:border-[#1f4236] dark:bg-[#0f221b]">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-orange-300">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="flex-1">
                <h3 className="text-base font-semibold text-[#0f241d] dark:text-white">{confirmState.opts.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[#3c5649] dark:text-[#e2ebe6]">{confirmState.opts.message}</p>
              </div>
            </div>
            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => handleConfirmChoice(false)}
                className="rounded-lg border border-[#d8e2dc] bg-white px-4 py-2 text-sm font-medium text-[#1b3a30] hover:bg-[#e9efeb] whitespace-nowrap dark:border-[#244c3d] dark:bg-[#142d24] dark:text-white dark:hover:bg-[#1b3d30]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleConfirmChoice(true)}
                className={`rounded-lg px-4 py-2 text-sm font-medium text-white whitespace-nowrap ${
                  confirmState.opts.tone === 'danger'
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500'
                }`}
              >
                {confirmState.opts.confirmLabel || 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Stack */}
      <div className="fixed right-5 bottom-5 z-50 flex max-w-sm flex-col gap-2.5">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`flex items-start gap-3 rounded-lg border bg-white p-3.5 shadow-lg dark:bg-[#0f221b] ${
              t.type === 'error'
                ? 'border-red-200 dark:border-red-900/70'
                : 'border-emerald-200 dark:border-emerald-800/70'
            }`}
          >
            {t.type === 'error' ? (
              <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-300" />
            ) : (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-green-300" />
            )}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-[#0f241d] dark:text-white">{t.title}</p>
              {t.message && <p className="mt-0.5 text-xs text-[#3c5649] dark:text-[#e2ebe6]">{t.message}</p>}
            </div>
            <button
              type="button"
              onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
              className="text-slate-400 hover:text-slate-600 dark:text-orange-200 dark:hover:text-[#ebf5f0]"
              aria-label="Dismiss notification"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
    </NotificationContext.Provider>
  );
};

export function useNotification() {
  const ctx = useContext(NotificationContext);
  if (!ctx) throw new Error('useNotification must be used inside NotificationProvider');
  return ctx;
}
