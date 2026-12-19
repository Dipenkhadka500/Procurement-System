import { useCallback, useEffect, useState } from 'react';
import {
  getOfflineSnapshot,
  subscribeOfflineState,
  type OfflineStateSnapshot,
} from '../services/offlineStore';
import { syncOfflineQueue } from '../services/api';

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [offlineState, setOfflineState] = useState<OfflineStateSnapshot>(() =>
    getOfflineSnapshot()
  );

  const triggerSync = useCallback(async () => {
    return syncOfflineQueue();
  }, []);

  useEffect(() => {
    const unsub = subscribeOfflineState(setOfflineState);

    const handleOnline = () => {
      setIsOnline(true);
      // Automatically flush queued offline changes once connectivity resumes
      void syncOfflineQueue();
    };
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      unsub();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return {
    isOnline,
    pendingCount: offlineState.pendingCount,
    isSyncing: offlineState.isSyncing,
    lastSyncedAt: offlineState.lastSyncedAt,
    lastSyncError: offlineState.lastSyncError,
    syncNow: triggerSync,
  };
}
