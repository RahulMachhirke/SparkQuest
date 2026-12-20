import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from './api';
import { resetEvents } from './live';

export interface Me {
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'participant';
  teamId: string | null;
}
interface SessionState {
  user: Me | null;
  team: { id: string; code: string; name: string; college: string } | null;
  judgeMode: string | null;
  ready: boolean;
  /** The server cannot be reached, so it is not known yet who is signed in. */
  reconnecting: boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const Ctx = createContext<SessionState>({ user: null, team: null, judgeMode: null, ready: false, reconnecting: false, refresh: async () => {}, logout: async () => {} });
export const useSession = () => useContext(Ctx);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Omit<SessionState, 'refresh' | 'logout'>>({ user: null, team: null, judgeMode: null, ready: false, reconnecting: false });
  const retry = useRef<ReturnType<typeof setTimeout>>(undefined);
  const refresh = useCallback(async () => {
    clearTimeout(retry.current);
    try {
      const r = await api.get('/api/auth/me');
      setState({ user: r.user, team: r.team ?? null, judgeMode: r.judgeMode ?? null, ready: true, reconnecting: false });
    } catch {
      // Being signed out is a normal answer (user: null). An error only means the server was not reached.
      setState((s) => ({ ...s, ready: !!s.user, reconnecting: !s.user }));
      clearTimeout(retry.current);
      retry.current = setTimeout(() => void refresh(), 2000);
    }
  }, []);
  const logout = useCallback(async () => {
    await api.post('/api/auth/logout').catch(() => {});
    clearTimeout(retry.current);
    setState({ user: null, team: null, judgeMode: null, ready: true, reconnecting: false });
    resetEvents();
  }, []);
  useEffect(() => {
    void refresh();
    return () => clearTimeout(retry.current);
  }, [refresh]);
  return <Ctx.Provider value={{ ...state, refresh, logout }}>{children}</Ctx.Provider>;
}

export const isStaff = (u: Me | null) => !!u && u.role !== 'participant';
