import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, getToken, setToken } from './api';

export interface User { id: string; email: string; displayName: string; role: 'user' | 'admin' | string; avatar?: string | null }

interface AuthCtx {
  user: User | null;
  ready: boolean;
  login(email: string, password: string): Promise<void>;
  loginWithKey(apiKey: string): Promise<void>;
  /** Create an owner account (email and password). The joining bonus is paid to the account once. */
  register(email: string, password: string): Promise<void>;
  /** Adopt a session handed out by the server (pairing). */
  setSession(token: string, user: User): void;
  logout(): void;
}

const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!getToken()) { setReady(true); return; }
    api<{ user: User }>('/auth/me').then((r) => setUser(r.user)).catch(() => setToken(null)).finally(() => setReady(true));
  }, []);
  // roles can change on the server (an admin is set at boot): reload the account on request and on tab focus
  useEffect(() => {
    const reload = () => { if (getToken()) api<{ user: User }>('/auth/me').then((r) => setUser(r.user)).catch(() => { /* keep */ }); };
    const vis = () => { if (document.visibilityState === 'visible') reload(); };
    window.addEventListener('sax:auth-refresh', reload);
    document.addEventListener('visibilitychange', vis);
    return () => { window.removeEventListener('sax:auth-refresh', reload); document.removeEventListener('visibilitychange', vis); };
  }, []);

  const value: AuthCtx = {
    user, ready,
    async login(email, password) {
      const r = await api<{ token: string; user: User }>('/auth/login', { body: { email, password } });
      setToken(r.token); setUser(r.user);
    },
    async loginWithKey(apiKey) {
      const r = await api<{ token: string; user: User }>('/auth/key', { body: { apiKey: apiKey.trim() } });
      setToken(r.token); setUser(r.user);
    },
    async register(email, password) {
      const r = await api<{ token: string; user: User }>('/auth/register', { body: { email, password } });
      setToken(r.token); setUser(r.user);
    },
    setSession(token, u) { setToken(token); setUser(u); },
    logout() { setToken(null); setUser(null); },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth outside AuthProvider');
  return c;
}
