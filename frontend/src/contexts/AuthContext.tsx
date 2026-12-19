import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { AuthUser, MasterBundle } from '../types/erp';
import {
  apiGet,
  apiPost,
  getStoredToken,
  setStoredToken,
  subscribeUnauthorized,
} from '../services/api';

interface AuthContextValue {
  user: AuthUser | null;
  master: MasterBundle | null;
  isLoading: boolean;
  login: (username: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;
  refreshMaster: () => Promise<void>;
  hasPermission: (...codes: string[]) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [master, setMaster] = useState<MasterBundle | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const refreshMaster = useCallback(async () => {
    const bundle = await apiGet<MasterBundle>('/master/bundle');
    setMaster(bundle);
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
      if (!token) {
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
        setUser(null);
      } finally {
        setIsLoading(false);
      }
    }
    restoreSession();
  }, []);

  const login = useCallback(async (username: string, password: string): Promise<AuthUser> => {
    const res = await apiPost<{ token: string; user: AuthUser }>('/auth/login', {
      username,
      password,
    });
    setStoredToken(res.data.token);
    setUser(res.data.user);
    const bundle = await apiGet<MasterBundle>('/master/bundle');
    setMaster(bundle);
    return res.data.user;
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiPost('/auth/logout');
    } catch {
      // ignore if token already expired
    }
    setStoredToken(null);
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
    <AuthContext.Provider value={{ user, master, isLoading, login, logout, refreshMaster, hasPermission }}>
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
