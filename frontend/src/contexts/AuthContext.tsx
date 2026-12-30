import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { AuthUser, LoginChallengeResponse, MasterBundle } from '../types/erp';
import {
  apiGet,
  apiPost,
  getStoredToken,
  setStoredToken,
  subscribeUnauthorized,
} from '../services/api';
import {
  clearOfflineCache,
  saveOfflineSession,
} from '../services/offlineStore';

interface AuthContextValue {
  user: AuthUser | null;
  master: MasterBundle | null;
  isLoading: boolean;
  login: (username: string, password: string) => Promise<LoginChallengeResponse>;
  completeSession: (token: string, authUser: AuthUser) => Promise<AuthUser>;
  logout: () => Promise<void>;
  refreshMaster: () => Promise<MasterBundle>;
  hasPermission: (...codes: string[]) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [master, setMaster] = useState<MasterBundle | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const refreshMaster = useCallback(async (): Promise<MasterBundle> => {
    const bundle = await apiGet<MasterBundle>('/master/bundle');
    setMaster(bundle);
    return bundle;
  }, []);

  useEffect(() => {
    const unsub = subscribeUnauthorized(() => {
      setUser(null);
      setMaster(null);
    });
    return unsub;
  }, []);

  useEffect(() => {
    const handlePageHide = (event: PageTransitionEvent) => {
      if (event.persisted) return;
      setStoredToken(null);
      clearOfflineCache();
      setUser(null);
      setMaster(null);
    };
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, []);

  useEffect(() => {
    async function restoreSession() {
      const token = getStoredToken();
      saveOfflineSession(null, null);

      if (!token) {
        clearOfflineCache();
        setIsLoading(false);
        return;
      }

      try {
        const me = await apiGet<AuthUser>('/auth/me');
        setUser(me);
        const bundle = await apiGet<MasterBundle>('/master/bundle');
        setMaster(bundle);
      } catch {
        setStoredToken(null);
        clearOfflineCache();
        setUser(null);
        setMaster(null);
      } finally {
        setIsLoading(false);
      }
    }
    restoreSession();
  }, []);

  const login = useCallback(async (username: string, password: string): Promise<LoginChallengeResponse> => {
    const res = await apiPost<LoginChallengeResponse>('/auth/login', {
      username,
      password,
    });
    return res.data;
  }, []);

  const completeSession = useCallback(async (token: string, authUser: AuthUser): Promise<AuthUser> => {
    setStoredToken(token);
    setUser(authUser);
    const bundle = await apiGet<MasterBundle>('/master/bundle');
    setMaster(bundle);
    return authUser;
  }, []);

  const logout = useCallback(async () => {
    if (typeof navigator === 'undefined' || navigator.onLine) {
      try {
        await apiPost('/auth/logout');
      } catch {
        // ignore if token already expired or offline
      }
    }
    setStoredToken(null);
    clearOfflineCache();
    setUser(null);
    setMaster(null);
  }, []);

  const hasPermission = useCallback(
    (...codes: string[]) => {
      if (!user) return false;
      if (user.roles.includes('SUPER_ADMIN')) return true;
      return codes.some((c) => user.permissions.includes(c));
    },
    [user]
  );

  return (
    <AuthContext.Provider value={{ user, master, isLoading, login, completeSession, logout, refreshMaster, hasPermission }}>
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

