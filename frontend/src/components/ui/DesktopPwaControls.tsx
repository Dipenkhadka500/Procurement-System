import React, { useState } from 'react';
import { Download, MonitorDown, RefreshCw, Wifi, WifiOff, X } from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { useNotification } from '../../contexts/NotificationContext';

export const PWAInstallButton: React.FC<{ variant?: 'light' | 'dark' }> = ({ variant = 'light' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  // Already running as an installed standalone desktop/mobile app
  if (isInstalled) {
    return null;
  }

  const btnClasses =
    variant === 'dark'
      ? 'inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 transition-colors whitespace-nowrap'
      : 'inline-flex items-center gap-1.5 rounded-lg bg-[#0d2b22] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#143c30] transition-colors whitespace-nowrap';

  if (isInstallable) {
    return (
      <button type="button" onClick={() => void install()} className={btnClasses}>
        <MonitorDown className="h-3.5 w-3.5" />
        <span>Install Desktop App</span>
      </button>
    );
  }

  return (
    <>
      <button type="button" onClick={() => setShowGuide(true)} className={btnClasses}>
        <Download className="h-3.5 w-3.5" />
        <span>{isIOS ? 'Install on iOS' : 'Desktop App'}</span>
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#091e17]/60 p-4">
          <div className="w-full max-w-md rounded-xl border border-[#d8e2dc] bg-white p-6 text-[#0f241d] shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[#0f241d] dark:text-white">
                  {isIOS ? 'Install on iPhone / iPad' : 'Install Yantra Desktop App'}
                </h3>
                <p className="mt-1 text-xs text-[#5e7368] dark:text-[#e2ebe6]">
                  Run online and offline in a dedicated window with its own desktop icon.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="rounded-lg p-1 text-[#738a7e] hover:bg-[#e9efeb] hover:text-[#0f241d] dark:text-[#e2ebe6] dark:hover:bg-[#19382d]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="mt-4 space-y-2 text-xs leading-relaxed text-[#223d33] dark:text-[#f1f5f3]">
                <li>1. Tap the <strong>Share</strong> icon in Safari&apos;s toolbar.</li>
                <li>2. Scroll down and tap <strong>Add to Home Screen</strong>.</li>
                <li>3. Open Yantra from your home screen for offline-ready access.</li>
              </ol>
            ) : (
              <ol className="mt-4 space-y-2.5 text-xs leading-relaxed text-[#223d33] dark:text-[#f1f5f3]">
                <li>
                  1. Open this app in <strong>Google Chrome</strong> or <strong>Microsoft Edge</strong> on your computer.
                </li>
                <li>
                  2. Click the <strong>Install icon</strong> in the right side of the browser address bar (or open the browser menu <strong>⋮ → Cast, save, and share → Install Yantra</strong>).
                </li>
                <li>
                  3. Sign in once while online so your data caches locally. After that, the desktop app opens and lets you browse and queue changes even with <strong>no internet</strong>.
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full rounded-lg bg-[#0d2b22] py-2 text-xs font-semibold text-white hover:bg-[#143c30]"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineStatusBanner: React.FC = () => {
  const { isOnline, pendingCount, isSyncing, lastSyncError, syncNow } = useOnlineStatus();
  const { notifySuccess, notifyError } = useNotification();

  const handleManualSync = async () => {
    const res = await syncNow();
    if (res.synced > 0) {
      notifySuccess('Synced Offline Changes', `Uploaded ${res.synced} queued change(s) to the server.`);
    } else if (res.error) {
      notifyError('Sync paused', res.error);
    }
  };

  if (isOnline && pendingCount === 0 && !isSyncing) {
    return null;
  }

  return (
    <div
      className={`fixed bottom-4 left-4 z-50 flex flex-wrap items-center gap-2.5 rounded-xl border px-3.5 py-2 text-xs font-medium shadow-lg ${
        !isOnline
          ? 'border-amber-400 bg-amber-50 text-amber-950 dark:border-amber-700 dark:bg-amber-950/90 dark:text-amber-100'
          : 'border-emerald-300 bg-white text-[#0f241d] dark:border-emerald-700 dark:bg-[#0f221b] dark:text-white'
      }`}
    >
      {!isOnline ? (
        <>
          <WifiOff className="h-3.5 w-3.5 text-amber-700 dark:text-orange-300" />
          <span>
            Offline Mode — Using cached data
            {pendingCount > 0 ? ` (${pendingCount} change${pendingCount > 1 ? 's' : ''} queued)` : ''}
          </span>
        </>
      ) : (
        <>
          <Wifi className="h-3.5 w-3.5 text-emerald-700 dark:text-green-300" />
          <span>
            {isSyncing
              ? `Syncing ${pendingCount} offline change(s)...`
              : `${pendingCount} offline change(s) ready to sync`}
          </span>
          <button
            type="button"
            disabled={isSyncing}
            onClick={() => void handleManualSync()}
            className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
          >
            <RefreshCw className={`h-3 w-3 ${isSyncing ? 'animate-spin' : ''}`} />
            Sync Now
          </button>
        </>
      )}
      {lastSyncError && (
        <span className="text-[11px] text-rose-600 dark:text-red-300">{lastSyncError}</span>
      )}
    </div>
  );
};
