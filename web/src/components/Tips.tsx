import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

/**
 * Explains a control while the cursor (or keyboard focus) is on it. Any element with a
 * `data-tip` attribute gets one; this layer is mounted once for the whole app.
 */
export function TipLayer() {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [text, setText] = useState('');
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let current: HTMLElement | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = (el: HTMLElement | null) => {
      if (el === current) return;
      current = el;
      clearTimeout(timer);
      setTarget(null);
      if (el) timer = setTimeout(() => { setText(el.dataset.tip ?? ''); setTarget(el); }, 200);
    };
    const find = (n: EventTarget | null) => (n instanceof Element ? n.closest<HTMLElement>('[data-tip]') : null);
    // Looked up by position, because disabled buttons do not send events of their own.
    const move = (e: PointerEvent) => e.pointerType !== 'touch' && show(find(document.elementFromPoint(e.clientX, e.clientY)));
    const focus = (e: FocusEvent) => e.target instanceof Element && e.target.matches(':focus-visible') && show(find(e.target));
    const hide = () => show(null);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && hide();
    // The button may change its meaning or disappear while the cursor stays still.
    const watch = setInterval(() => {
      if (!current) return;
      if (!current.isConnected) hide();
      else setText(current.dataset.tip ?? '');
    }, 200);
    document.addEventListener('pointermove', move);
    document.addEventListener('focusin', focus);
    document.addEventListener('focusout', hide);
    document.addEventListener('keydown', key);
    document.addEventListener('scroll', hide, true);
    document.documentElement.addEventListener('pointerleave', hide);
    return () => {
      clearTimeout(timer);
      clearInterval(watch);
      document.removeEventListener('pointermove', move);
      document.removeEventListener('focusin', focus);
      document.removeEventListener('focusout', hide);
      document.removeEventListener('keydown', key);
      document.removeEventListener('scroll', hide, true);
      document.documentElement.removeEventListener('pointerleave', hide);
    };
  }, []);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !target) return;
    const t = target.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    const beside = !!target.closest('.side');
    const left = beside ? t.right + 8 : t.left + t.width / 2 - b.width / 2;
    let top = beside ? t.top + t.height / 2 - b.height / 2 : t.bottom + 8;
    if (top + b.height > innerHeight - 8) top = t.top - b.height - 8;
    el.style.left = `${Math.max(8, Math.min(left, innerWidth - b.width - 8))}px`;
    el.style.top = `${Math.max(8, top)}px`;
    target.setAttribute('aria-describedby', 'app-tip');
    return () => target.removeAttribute('aria-describedby');
  }, [target, text]);

  return target && text ? <div ref={box} id="app-tip" role="tooltip" className="tip">{text}</div> : null;
}

/** A panel that starts folded, for things an admin rarely needs. */
export function Fold({ title, note, open = false, children }: { title: string; note?: ReactNode; open?: boolean; children: ReactNode }) {
  const [shown, setShown] = useState(open);
  return (
    <section className="panel">
      <button type="button" className="fold-head" aria-expanded={shown} data-tip={`${shown ? 'Hide' : 'Show'}: ${title.toLowerCase()}`} onClick={() => setShown(!shown)}>
        <h2>{title}</h2>
        {note && <span className="xs muted">{note}</span>}
        <span className="spacer" />
        <ChevronDown className={shown ? 'up' : ''} />
      </button>
      {shown && <div className="fold-body">{children}</div>}
    </section>
  );
}

/** Less-used actions behind one button. */
export function MoreMenu({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  return (
    <div className="more" ref={ref}>
      <button type="button" className="btn" aria-expanded={open} data-tip="Show less-used actions" onClick={() => setOpen(!open)}>More <ChevronDown /></button>
      {open && <div className="more-list" onClick={() => setOpen(false)}>{children}</div>}
    </div>
  );
}
