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
  loadOfflineSession,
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
    setUser((curr) => {
      if (curr) saveOfflineSession(curr, bundle);
      return curr;
    });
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
    async function restoreSession() {
      const token = getStoredToken();
      const cached = loadOfflineSession<AuthUser, MasterBundle>();

      if (!token) {
        setIsLoading(false);
        return;
      }

      // If launching desktop app offline, restore last verified session immediately
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (cached.user) {
          setUser(cached.user);
          if (cached.master) setMaster(cached.master);
        }
        setIsLoading(false);
        return;
      }

      try {
        const me = await apiGet<AuthUser>('/auth/me');
        setUser(me);
        const bundle = await apiGet<MasterBundle>('/master/bundle');
        setMaster(bundle);
        saveOfflineSession(me, bundle);
      } catch {
        // Only clear session if token was cleared by an explicit HTTP 401; otherwise keep cached offline session
        if (!getStoredToken()) {
          setUser(null);
          setMaster(null);
        } else if (cached.user) {
          setUser(cached.user);
          if (cached.master) setMaster(cached.master);
        }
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
    saveOfflineSession(authUser, bundle);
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

