import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';

// ---------------------------------------------------------------------------
// Server clock: every countdown is computed from server time, never the local clock alone.
// ---------------------------------------------------------------------------
let offsetMs = 0;
export function syncServerTime(serverNowIso: string | undefined | null) {
  if (!serverNowIso) return;
  const t = Date.parse(serverNowIso);
  if (Number.isFinite(t)) offsetMs = t - Date.now();
}
export const serverNow = () => Date.now() + offsetMs;

export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(serverNow());
  useEffect(() => {
    const id = setInterval(() => setNow(serverNow()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

// ---------------------------------------------------------------------------
// Live events (SSE) with reconnect; consumers subscribe to topic prefixes.
// ---------------------------------------------------------------------------
type Listener = (topic: string) => void;
const listeners = new Set<Listener>();
const statusListeners = new Set<(s: ConnState) => void>();
export type ConnState = 'connecting' | 'live' | 'offline';
let source: EventSource | null = null;
let state: ConnState = 'connecting';

function setState(s: ConnState) {
  state = s;
  statusListeners.forEach((l) => l(s));
}

function ensureSource() {
  if (source || typeof EventSource === 'undefined') return;
  source = new EventSource('/api/events');
  source.onopen = () => setState('live');
  source.onerror = () => setState(navigator.onLine ? 'connecting' : 'offline');
  source.onmessage = (e) => {
    try {
      const { topic } = JSON.parse(e.data);
      listeners.forEach((l) => l(topic));
    } catch {}
  };
  const onPing = (e: MessageEvent) => {
    try {
      syncServerTime(JSON.parse(e.data).serverNow);
    } catch {}
  };
  source.addEventListener('hello', onPing as any);
  source.addEventListener('ping', onPing as any);
}

/** Reconnect after login/logout so the stream carries the new session's permissions. */
export function resetEvents() {
  source?.close();
  source = null;
  if (listeners.size) ensureSource();
}

export function useTopics(match: (topic: string) => boolean, onHit: () => void) {
  const ref = useRef({ match, onHit });
  ref.current = { match, onHit };
  useEffect(() => {
    ensureSource();
    const l: Listener = (t) => ref.current.match(t) && ref.current.onHit();
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
}

export function useConnection(): ConnState {
  const [s, set] = useState<ConnState>(state);
  useEffect(() => {
    ensureSource();
    statusListeners.add(set);
    const on = () => set(navigator.onLine ? state : 'offline');
    window.addEventListener('online', on);
    window.addEventListener('offline', on);
    return () => {
      statusListeners.delete(set);
      window.removeEventListener('online', on);
      window.removeEventListener('offline', on);
    };
  }, []);
  return s;
}

// ---------------------------------------------------------------------------
// Resource hook: load, refetch on matching topics, poll as fallback.
// ---------------------------------------------------------------------------
export function useResource<T>(url: string | null, opts: { topics?: (t: string) => boolean; pollMs?: number } = {}) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const running = useRef<{ url: string; again: boolean; started: number; done: Promise<void> } | null>(null);
  // One request at a time. Events that arrive meanwhile ask for one more afterwards; a request
  // per event would pile up on a slow connection and leave the screen behind.
  const load = useCallback((): Promise<void> => {
    if (!url) return Promise.resolve();
    const now = running.current;
    if (now?.url === url && Date.now() - now.started < 15_000) {
      now.again = true;
      return now.done;
    }
    const me = { url, again: false, started: 0, done: Promise.resolve() };
    running.current = me;
    const once = async () => {
      const my = ++seq.current;
      try {
        const d = await api.get<T>(url);
        if (my !== seq.current) return;
        if (d && typeof d === 'object' && 'serverNow' in (d as any)) syncServerTime((d as any).serverNow);
        else if (d && typeof d === 'object' && (d as any).round?.serverNow) syncServerTime((d as any).round.serverNow);
        setData(d);
        setError(null);
      } catch (e) {
        if (my === seq.current) setError(e);
      } finally {
        if (my === seq.current) setLoading(false);
      }
    };
    me.done = (async () => {
      do {
        me.again = false;
        me.started = Date.now();
        await once();
      } while (me.again && running.current === me);
      if (running.current === me) running.current = null;
    })();
    return me.done;
  }, [url]);
  /** Show a newer state at once; a reply already on its way is older, so it is dropped and asked again. */
  const replace = useCallback((d: T | null) => {
    seq.current++;
    if (running.current) running.current.again = true;
    setData(d);
  }, []);
  useEffect(() => {
    setLoading(true);
    setData(null);
    void load();
  }, [load]);
  useTopics(opts.topics ?? (() => false), () => void load());
  useEffect(() => {
    if (!opts.pollMs) return;
    const id = setInterval(() => document.visibilityState === 'visible' && void load(), opts.pollMs);
    return () => clearInterval(id);
  }, [opts.pollMs, load]);
  return { data, error, loading, reload: load, setData: replace };
}
