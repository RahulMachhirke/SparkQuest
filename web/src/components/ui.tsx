import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, LoaderCircle, XCircle } from 'lucide-react';
import { clock, STATUS_LABEL, statusClass } from '../lib/format';
import { errorMessage } from '../lib/api';
import { useNow } from '../lib/live';

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------
type Toast = { id: number; text: string; kind: 'ok' | 'err' | 'info' };
const ToastCtx = createContext<(text: string, kind?: Toast['kind']) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: Toast['kind'] = 'info') => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x.slice(-3), { id, text, kind }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), kind === 'err' ? 7000 : 4000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.kind === 'err' ? <XCircle /> : t.kind === 'ok' ? <CheckCircle2 /> : <Info />}
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// ---------------------------------------------------------------------------
// Dialog
// ---------------------------------------------------------------------------
export function Dialog({ title, children, footer, onClose, wide }: { title: string; children: ReactNode; footer: ReactNode; onClose: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>('input, textarea, select, button.primary, button.accent, button.danger, button');
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab' && ref.current) {
        const f = [...ref.current.querySelectorAll<HTMLElement>('button, input, textarea, select, a[href]')].filter((x) => !x.hasAttribute('disabled'));
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) {
          e.preventDefault();
          f[f.length - 1]!.focus();
        } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) {
          e.preventDefault();
          f[0]!.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
  }, [onClose]);
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`dialog ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <header>
          <h2>{title}</h2>
        </header>
        <div className="body">{children}</div>
        <footer>{footer}</footer>
      </div>
    </div>
  );
}

type ConfirmOpts = { title: string; body: ReactNode; confirm: string; danger?: boolean; requireReason?: boolean; reasonLabel?: string };
const ConfirmCtx = createContext<(o: ConfirmOpts) => Promise<{ ok: boolean; reason: string }>>(async () => ({ ok: false, reason: '' }));
export const useConfirm = () => useContext(ConfirmCtx);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<(ConfirmOpts & { resolve: (r: { ok: boolean; reason: string }) => void }) | null>(null);
  const [reason, setReason] = useState('');
  const ask = useCallback((o: ConfirmOpts) => new Promise<{ ok: boolean; reason: string }>((resolve) => {
    setReason('');
    setState({ ...o, resolve });
  }), []);
  const close = (ok: boolean) => {
    state?.resolve({ ok, reason });
    setState(null);
  };
  const blocked = !!state?.requireReason && reason.trim().length < 5;
  return (
    <ConfirmCtx.Provider value={ask}>
      {children}
      {state && (
        <Dialog
          title={state.title}
          onClose={() => close(false)}
          footer={
            <>
              <button data-tip="Close this box without doing anything" className="btn" onClick={() => close(false)}>Cancel</button>
              <button data-tip={state.danger ? `${state.confirm}. Read the text above first.` : `Yes: ${state.confirm}`} className={`btn ${state.danger ? 'danger solid' : 'primary'}`} disabled={blocked} onClick={() => close(true)}>{state.confirm}</button>
            </>
          }
        >
          <div className="stack">
            <div>{state.body}</div>
            {state.requireReason && (
              <div className="field">
                <label htmlFor="confirm-reason">{state.reasonLabel ?? 'Reason (recorded in the audit log)'}</label>
                <textarea id="confirm-reason" className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} />
              </div>
            )}
          </div>
        </Dialog>
      )}
    </ConfirmCtx.Provider>
  );
}

// ---------------------------------------------------------------------------
// Small pieces
// ---------------------------------------------------------------------------
export function Spinner({ label = 'Loading' }: { label?: string }) {
  return <LoaderCircle className="spin" width={16} height={16} aria-label={label} />;
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="center-note" aria-busy="true">
      <div className="row muted"><Spinner /> {label}</div>
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="center-note">
      <div>
        <h2>Couldn’t load this</h2>
        <p>{errorMessage(error)}</p>
        {onRetry && <button data-tip="Load this again" className="btn" style={{ marginTop: 12 }} onClick={onRetry}>Try again</button>}
      </div>
    </div>
  );
}

export function RoundStatus({ status }: { status: string }) {
  return <span className={`status ${statusClass(status)}`}>{STATUS_LABEL[status] ?? status}</span>;
}

export function Banner({ kind, children }: { kind: 'info' | 'warn' | 'err' | 'ok'; children: ReactNode }) {
  const Icon = kind === 'err' ? XCircle : kind === 'warn' ? AlertTriangle : kind === 'ok' ? CheckCircle2 : Info;
  return (
    <div className={`banner ${kind}`} role={kind === 'err' ? 'alert' : undefined}>
      <Icon />
      <div>{children}</div>
    </div>
  );
}

/** Countdown driven by the server's absolute end time (or a frozen value while paused). */
export function Countdown({ status, endsAt, remainingSec, compact }: { status: string; endsAt: string | null; remainingSec: number; compact?: boolean }) {
  const now = useNow(500);
  // A hosted quiz has no round deadline: say where it is instead of showing 00:00.
  if ((status === 'live' && !endsAt) || (status === 'paused' && remainingSec <= 0)) return <span className="timer"><span className="tag">{status === 'live' ? 'LIVE' : 'PAUSED'}</span></span>;
  const left = status === 'live' && endsAt ? Math.max(0, (Date.parse(endsAt) - now) / 1000) : status === 'paused' ? remainingSec : ['draft', 'scheduled', 'ready'].includes(status) ? remainingSec : 0;
  const done = status === 'live' ? left <= 0 : !['paused', 'draft', 'scheduled', 'ready'].includes(status);
  const cls = done ? 'done' : status === 'paused' ? 'paused' : left <= 60 ? 'low' : '';
  const tag = done ? 'TIME' : status === 'paused' ? 'PAUSED' : status === 'live' ? 'LIVE' : '';
  return (
    <span className={`timer ${cls}`} role="timer" aria-label={`${tag || 'Duration'} ${clock(left)}`}>
      {!compact && tag && <span className="tag">{tag}</span>}
      <span>{done && status !== 'live' ? '00:00' : clock(left)}</span>
    </span>
  );
}

export function useInterval(fn: () => void, ms: number | null) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (ms == null) return;
    const id = setInterval(() => ref.current(), ms);
    return () => clearInterval(id);
  }, [ms]);
}
