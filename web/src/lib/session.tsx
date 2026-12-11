import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from './api';
import { resetEvents } from './live';

export interface Me {
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'organiser' | 'evaluator' | 'participant';
  teamId: string | null;
}
interface SessionState {
  user: Me | null;
  team: { id: string; code: string; name: string; college: string } | null;
  judgeMode: string | null;
  ready: boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const Ctx = createContext<SessionState>({ user: null, team: null, judgeMode: null, ready: false, refresh: async () => {}, logout: async () => {} });
export const useSession = () => useContext(Ctx);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Omit<SessionState, 'refresh' | 'logout'>>({ user: null, team: null, judgeMode: null, ready: false });
  const refresh = useCallback(async () => {
    try {
      const r = await api.get('/api/auth/me');
      setState({ user: r.user, team: r.team ?? null, judgeMode: r.judgeMode ?? null, ready: true });
    } catch {
      setState((s) => ({ ...s, ready: true }));
    }
  }, []);
  const logout = useCallback(async () => {
    await api.post('/api/auth/logout').catch(() => {});
    setState({ user: null, team: null, judgeMode: null, ready: true });
    resetEvents();
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return <Ctx.Provider value={{ ...state, refresh, logout }}>{children}</Ctx.Provider>;
}

export const isStaff = (u: Me | null) => !!u && u.role !== 'participant';
