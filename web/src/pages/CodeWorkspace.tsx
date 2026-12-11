import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ChevronLeft, CloudOff, Copy, Expand, LoaderCircle, Minimize2, Play, RotateCcw, Send, TriangleAlert } from 'lucide-react';
import { api, errorMessage, newKey } from '../lib/api';
import { useResource, useTopics } from '../lib/live';
import { useSession } from '../lib/session';
import { ConnectionNote, ThemeToggle } from '../components/TopBar';
import { Countdown, ErrorState, Loading, Spinner, useConfirm, useToast } from '../components/ui';
import { LANG_LABEL, ago, time, verdictClass, verdictText } from '../lib/format';

const CodeEditor = lazy(() => import('../components/CodeEditor'));

type SaveState = 'saved' | 'saving' | 'unsaved' | 'local';
const MOD = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform) ? '⌘' : 'Ctrl';

function localKey(round: string, team: string, problem: string, lang: string) {
  return `anvay:draft:${round}:${team}:${problem}:${lang}`;
}

export default function CodeWorkspace({ roundKey }: { roundKey: string }) {
  const { user, team, judgeMode } = useSession();
  const toast = useToast();
  const confirm = useConfirm();
  const teamId = user!.teamId!;
  const { data, error, loading, reload } = useResource<any>(`/api/rounds/${roundKey}/problems`, {
    topics: (t) => t === 'round' || t === `submission:${teamId}`,
    pollMs: 30000,
  });

  const [active, setActive] = useState<string | null>(null);
  const [lang, setLang] = useState<string>('python');
  const [sources, setSources] = useState<Record<string, string>>({});
  const [save, setSave] = useState<SaveState>('saved');
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [busy, setBusy] = useState<'run' | 'submit' | null>(null);
  const [tab, setTab] = useState<'result' | 'input' | 'history'>('result');
  const [customInput, setCustomInput] = useState('');
  const [useCustom, setUseCustom] = useState(false);
  const [shownId, setShownId] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [full, setFull] = useState(false);
  const [split, setSplit] = useState(() => Number(localStorage.getItem('anvay:split')) || 42);
  const saveTimer = useRef<number | null>(null);
  const pending = useRef<{ problemId: string; lang: string; source: string } | null>(null);

  const problems: any[] = data?.problems ?? [];
  const problem = problems.find((p) => p.id === active) ?? problems[0];
  const round = data?.round;
  const settings = data?.settings;
  const accepting = round?.status === 'live' && (!round.endsAt || Date.parse(round.endsAt) > Date.now());
  const sk = problem ? `${problem.id}:${lang}` : '';

  // Initialise active problem and language once data arrives.
  useEffect(() => {
    if (!data || active) return;
    const first = data.problems[0];
    if (!first) return;
    setActive(first.id);
    const remembered = localStorage.getItem(`anvay:lang:${roundKey}`);
    setLang(remembered && data.settings.languages.includes(remembered) ? remembered : data.settings.languages[0]);
  }, [data, active, roundKey]);

  // Resolve the source for the current problem/language: newest of server draft and local backup, else starter.
  useEffect(() => {
    if (!problem || sources[sk] !== undefined) return;
    const server = problem.drafts?.[lang];
    let local: { source: string; at: number } | null = null;
    try {
      local = JSON.parse(localStorage.getItem(localKey(roundKey, teamId, problem.id, lang)) ?? 'null');
    } catch {}
    const serverAt = server ? Date.parse(server.updatedAt) : 0;
    const src = local && local.at > serverAt + 1000 ? local.source : server?.source ?? problem.starterCode?.[lang] ?? '';
    setSources((s) => ({ ...s, [sk]: src }));
    if (local && local.at > serverAt + 1000) {
      pending.current = { problemId: problem.id, lang, source: local.source };
      setSave('unsaved');
      void flush();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [problem?.id, lang, sk]);

  const flush = useCallback(async () => {
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    setSave('saving');
    try {
      const r = await api.put(`/api/rounds/${roundKey}/drafts/${p.problemId}`, { language: p.lang, source: p.source });
      setSavedAt(r.savedAt);
      setSave(pending.current ? 'unsaved' : 'saved');
    } catch (e: any) {
      if (e?.code === 'network') {
        pending.current = pending.current ?? p;
        setSave('local');
      } else {
        setSave('local');
      }
    }
  }, [roundKey]);

  // Retry unsaved work when the connection returns.
  useEffect(() => {
    const on = () => void flush();
    window.addEventListener('online', on);
    const id = setInterval(() => save === 'local' && void flush(), 8000);
    return () => {
      window.removeEventListener('online', on);
      clearInterval(id);
    };
  }, [flush, save]);

  const onChange = (v: string) => {
    if (!problem) return;
    setSources((s) => ({ ...s, [sk]: v }));
    localStorage.setItem(localKey(roundKey, teamId, problem.id, lang), JSON.stringify({ source: v, at: Date.now() }));
    if (!accepting) return;
    pending.current = { problemId: problem.id, lang, source: v };
    setSave('unsaved');
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => void flush(), 1200);
  };

  // Submission detail: refetch on events and poll while pending.
  const loadDetail = useCallback(async (id: string) => {
    try {
      setDetail(await api.get(`/api/submissions/${id}`));
    } catch {}
  }, []);
  useEffect(() => {
    if (shownId) void loadDetail(shownId);
  }, [shownId, loadDetail]);
  useTopics((t) => t === `submission:${teamId}`, () => shownId && void loadDetail(shownId));
  const isPending = detail && (detail.status === 'queued' || detail.status === 'running');
  useEffect(() => {
    if (!isPending || !shownId) return;
    const id = setInterval(() => void loadDetail(shownId), 1500);
    return () => clearInterval(id);
  }, [isPending, shownId, loadDetail]);

  const execute = async (kind: 'run' | 'submit') => {
    if (!problem || busy) return;
    const source = sources[sk] ?? '';
    if (kind === 'submit') {
      const used = data.submissions.filter((s: any) => s.problemId === problem.id && s.kind === 'submit' && s.status !== 'invalidated').length;
      const r = await confirm({
        title: `Submit ${problem.title}?`,
        body: (
          <div className="stack">
            <p>Your {LANG_LABEL[lang]} code is evaluated against public and hidden tests. {settings.scoringPolicy === 'best' ? 'Your best submission counts.' : 'Your latest evaluated submission counts.'}</p>
            <p className="small muted">Submissions used: {used} of {settings.maxSubmissions}{settings.penalty ? ` · ${settings.penalty} point penalty per earlier wrong submission` : ''}</p>
          </div>
        ),
        confirm: 'Submit',
      });
      if (!r.ok) return;
    }
    setBusy(kind);
    try {
      await flush();
      const r = await api.post(`/api/rounds/${roundKey}/submissions`, {
        problemId: problem.id,
        language: lang,
        source,
        kind,
        customInput: kind === 'run' && useCustom ? customInput : null,
        idempotencyKey: newKey(),
      });
      setShownId(r.id);
      setDetail({ status: 'queued', kind, verdict: null, tests: [], hidden: { total: 0, passed: 0 } });
      setTab('result');
      if (kind === 'submit') toast('Submitted. Evaluation is in progress.', 'ok');
      void reload();
    } catch (e) {
      toast(errorMessage(e), 'err');
    } finally {
      setBusy(null);
    }
  };

  const reset = async () => {
    if (!problem) return;
    const r = await confirm({ title: 'Reset to the original code?', body: `Your current ${LANG_LABEL[lang]} code for “${problem.title}” will be replaced by the code you were given. Earlier submissions are not affected.`, confirm: 'Reset code', danger: true });
    if (r.ok) onChange(problem.starterCode?.[lang] ?? '');
  };

  const changeLang = (l: string) => {
    setLang(l);
    localStorage.setItem(`anvay:lang:${roundKey}`, l);
  };

  // Global shortcuts (outside the editor too).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key === 's') {
        e.preventDefault();
        void flush();
      } else if (mod && e.key === "'") {
        e.preventDefault();
        void execute('run');
      } else if (mod && e.key === 'Enter') {
        e.preventDefault();
        void execute('submit');
      } else if (e.key === 'Escape' && full) setFull(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (save === 'unsaved' || save === 'saving') e.preventDefault();
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [save]);

  const startDrag = (e: React.PointerEvent) => {
    const host = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      const pct = Math.min(65, Math.max(24, ((ev.clientX - host.left) / host.width) * 100));
      setSplit(pct);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      localStorage.setItem('anvay:split', String(Math.round(split)));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const shortcuts = useMemo(() => [
    { key: "Mod-'", run: () => void execute('run') },
    { key: 'Mod-Enter', run: () => void execute('submit') },
    { key: 'Mod-s', run: () => void flush() },
  ], [problem?.id, lang, sources, busy]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading && !data) return <Loading label="Opening workspace…" />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!problem) return <ErrorState error={new Error('No problems are available in this round.')} />;

  const subsFor = data.submissions as any[];
  const solved = (pid: string) => {
    const p = problems.find((x) => x.id === pid);
    return p?.score && Number(p.score.points) >= Number(p.maxScore) && !p.score.pending;
  };

  return (
    <div className={`ws ${full ? 'ws-full' : ''}`}>
      <header className="topbar ws-top">
        <Link to="/app" className="btn ghost icon" aria-label="Back to rounds"><ChevronLeft /></Link>
        <span className="brand"><span>ANVAY</span><span className="slash">/</span><span className="crumb">{round.title}</span></span>
        <nav className="seg ws-tabs" role="tablist" aria-label="Problems">
          {problems.map((p, i) => (
            <button key={p.id} role="tab" aria-selected={p.id === problem.id} onClick={() => setActive(p.id)}>
              <span className="mono xs muted">{i + 1}</span> {p.title}
              {solved(p.id) && <Check className="tick" aria-label="solved" />}
            </button>
          ))}
        </nav>
        <div className="spacer" />
        <ConnectionNote />
        <Countdown status={round.status} endsAt={round.endsAt} remainingSec={round.remainingSec} />
        <span className="small muted nowrap ws-team"><span className="mono">{team?.code}</span> · {user?.displayName}</span>
        <ThemeToggle />
      </header>

      {judgeMode === 'mock' && <div className="strip warn"><TriangleAlert /> Simulated judge: verdicts are generated for testing and are not real Judge0 results.</div>}
      {round.status === 'paused' && <div className="strip warn"><TriangleAlert /> The round is paused by organisers. You can read and edit locally; running and submitting resume with the clock.</div>}
      {round.status !== 'live' && round.status !== 'paused' && <div className="strip info">The round has ended. Your submissions are listed below; pending ones are still being evaluated and will count.</div>}

      <div className="ws-body" style={{ gridTemplateColumns: full ? '0 0 1fr' : `${split}% 6px 1fr` }}>
        <article className="ws-problem" aria-label="Problem statement">
          <p className="xs muted">Problem {problems.indexOf(problem) + 1} · {Number(problem.maxScore)} points · {problem.timeLimitMs / 1000} s · {Math.round(problem.memoryLimitKb / 1024)} MB</p>
          <h1 className="ws-title">{problem.title}</h1>
          {problem.score && (
            <p className="small" style={{ marginBottom: 12 }}>
              Current score: <strong className="num">{Number(problem.score.points)}</strong> / {Number(problem.maxScore)}
              {problem.score.pending && <span className="muted"> · evaluation pending</span>}
            </p>
          )}
          <Prose text={problem.statement} />
          {problem.inputSpec && <><h3 className="ws-h">Input</h3><Prose text={problem.inputSpec} /></>}
          {problem.outputSpec && <><h3 className="ws-h">Output</h3><Prose text={problem.outputSpec} /></>}
          {problem.constraints && <><h3 className="ws-h">Constraints</h3><pre className="block plain">{problem.constraints}</pre></>}
          {problem.samples.map((s: any, i: number) => (
            <section key={i}>
              <h3 className="ws-h">Sample {i + 1}</h3>
              <div className="sample-grid">
                <IO label="Input" text={s.input} />
                <IO label="Output" text={s.output} />
              </div>
              {s.explanation && <p className="small muted" style={{ marginTop: 6 }}>{s.explanation}</p>}
            </section>
          ))}
        </article>

        <div className="ws-resizer" role="separator" aria-orientation="vertical" aria-label="Resize panels" onPointerDown={startDrag} />

        <section className="ws-editor" aria-label="Code editor">
          <div className="ws-toolbar">
            <label className="sr-only" htmlFor="lang">Language</label>
            <select id="lang" className="select sm" style={{ width: 120 }} value={lang} onChange={(e) => changeLang(e.target.value)}>
              {settings.languages.filter((l: string) => problem.starterCode?.[l] !== undefined || Object.keys(problem.starterCode ?? {}).length === 0).map((l: string) => (
                <option key={l} value={l}>{LANG_LABEL[l]}</option>
              ))}
            </select>
            <SaveIndicator state={save} at={savedAt} />
            <div className="spacer" />
            <button className="btn ghost sm" onClick={reset} disabled={!accepting} title="Restore the original code"><RotateCcw /> Reset</button>
            <button className="btn ghost sm icon" onClick={() => setFull((f) => !f)} title={full ? 'Exit focus mode (Esc)' : 'Focus mode'} aria-pressed={full}>{full ? <Minimize2 /> : <Expand />}</button>
            <button className="btn" onClick={() => execute('run')} disabled={!accepting || !!busy} title={`Run against sample tests (${MOD} ')`}>
              {busy === 'run' ? <Spinner /> : <Play />} Run <kbd>{MOD} '</kbd>
            </button>
            <button className="btn primary" onClick={() => execute('submit')} disabled={!accepting || !!busy} title={`Submit for evaluation (${MOD} Enter)`}>
              {busy === 'submit' ? <Spinner /> : <Send />} Submit <kbd>{MOD} ↵</kbd>
            </button>
          </div>
          <div className="ws-code">
            <Suspense fallback={<div className="skeleton" style={{ height: '100%' }} />}>
              {sources[sk] !== undefined && (
                <CodeEditor
                  key={sk}
                  value={sources[sk]!}
                  language={lang}
                  onChange={onChange}
                  readOnly={!accepting && round.status !== 'paused'}
                  highlighting={settings.syntaxHighlighting}
                  autocomplete={settings.autocomplete}
                  allowPaste={settings.allowPaste}
                  label={`${problem.title} source code`}
                  shortcuts={shortcuts}
                />
              )}
            </Suspense>
          </div>
          <div className="ws-bottom">
            <div className="ws-bottom-tabs seg" role="tablist">
              <button role="tab" aria-selected={tab === 'result'} onClick={() => setTab('result')}>Result</button>
              {settings.customInput && <button role="tab" aria-selected={tab === 'input'} onClick={() => setTab('input')}>Custom input{useCustom ? ' · on' : ''}</button>}
              <button role="tab" aria-selected={tab === 'history'} onClick={() => setTab('history')}>Submissions <span className="muted num">{subsFor.length}</span></button>
            </div>
            <div className="ws-bottom-body">
              {tab === 'result' && <ResultView detail={detail} />}
              {tab === 'input' && (
                <div className="stack">
                  <label className="check"><input type="checkbox" checked={useCustom} onChange={(e) => setUseCustom(e.target.checked)} /> Run with this input as well as the samples</label>
                  <textarea className="textarea mono" rows={5} value={customInput} onChange={(e) => setCustomInput(e.target.value)} aria-label="Custom input" placeholder="Paste input here" spellCheck={false} />
                </div>
              )}
              {tab === 'history' && (
                <History subs={subsFor} problems={problems} selected={shownId} onOpen={(id) => { setShownId(id); setTab('result'); }} />
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

function Prose({ text }: { text: string }) {
  return <>{text.split(/\n{2,}/).map((p, i) => <p key={i} className="ws-p">{p}</p>)}</>;
}

function IO({ label, text }: { label: string; text: string }) {
  const toast = useToast();
  return (
    <div className="io">
      <div className="io-head">
        <span className="xs muted">{label}</span>
        <button className="btn ghost sm icon" onClick={() => navigator.clipboard?.writeText(text).then(() => toast('Copied', 'ok'))} aria-label={`Copy ${label.toLowerCase()}`}><Copy /></button>
      </div>
      <pre className="block">{text}</pre>
    </div>
  );
}

function SaveIndicator({ state, at }: { state: SaveState; at: string | null }) {
  if (state === 'saving') return <span className="xs muted row"><LoaderCircle className="spin" width={12} height={12} /> Saving</span>;
  if (state === 'unsaved') return <span className="xs muted">Unsaved changes</span>;
  if (state === 'local') return <span className="xs row" style={{ color: 'var(--warn)' }}><CloudOff width={13} height={13} /> Saved on this computer only — retrying</span>;
  return <span className="xs muted">{at ? `Saved ${ago(at)}` : 'Draft saved'}</span>;
}

function ResultView({ detail }: { detail: any }) {
  if (!detail) return <p className="empty">Run your code to test it on the sample inputs. Submit when you are confident.</p>;
  const pending = detail.status === 'queued' || detail.status === 'running';
  return (
    <div className="stack">
      <div className="row-3">
        <span className={`verdict ${verdictClass(detail.status, detail.verdict)}`} aria-live="polite">
          {pending && <Spinner label="Evaluating" />} {detail.kind === 'run' && !pending && detail.status === 'completed' ? 'Run finished' : verdictText(detail.status, detail.verdict)}
        </span>
        {detail.kind === 'submit' && detail.score != null && <span className="small">Score <strong className="num">{Number(detail.score)}</strong></span>}
        {detail.total != null && detail.kind === 'submit' && <span className="small muted num">{detail.passed}/{detail.total} tests passed</span>}
        <span className="spacer" />
        {detail.submittedAt && <span className="xs muted">{detail.kind === 'run' ? 'Run' : 'Submission'} at {time(detail.submittedAt)}</span>}
      </div>
      {detail.status === 'infra_error' && <p className="small" style={{ color: 'var(--warn)' }}>The judge could not finish this evaluation. Your code is saved and will be re-evaluated; this is not counted against you.</p>}
      {detail.compileOutput && (
        <div>
          <p className="xs muted" style={{ marginBottom: 4 }}>Compiler output</p>
          <pre className="block err-block">{detail.compileOutput}</pre>
        </div>
      )}
      {detail.tests?.map((t: any) => (
        <div key={t.seq} className="test-row">
          <div className="row">
            <span className={`status ${t.passed ? 'ok' : t.verdict === 'ran' ? 'info' : t.verdict ? 'err' : 'idle'}`}>{t.kind === 'custom' ? 'Custom input' : `Sample ${t.seq + 1}`}</span>
            <span className="xs muted">{t.verdict ? (t.kind === 'custom' && t.verdict === 'ran' ? 'Ran' : verdictText('completed', t.verdict)) : 'Waiting'}{t.timeMs != null ? ` · ${t.timeMs} ms` : ''}</span>
          </div>
          {(t.verdict && !t.passed) || t.kind === 'custom' ? (
            <div className="sample-grid three">
              <IO label="Input" text={t.input ?? ''} />
              {t.expected != null && <IO label="Expected" text={t.expected} />}
              <IO label="Your output" text={t.stdout ?? ''} />
              {t.stderr && <div style={{ gridColumn: '1 / -1' }}><p className="xs muted">Error output</p><pre className="block err-block">{t.stderr}</pre></div>}
            </div>
          ) : null}
        </div>
      ))}
      {detail.hidden?.total > 0 && (
        <p className="small">Hidden tests: <strong className="num">{detail.hidden.passed}</strong> of {detail.hidden.total} passed. <span className="muted">Their inputs are not shown.</span></p>
      )}
    </div>
  );
}

function History({ subs, problems, selected, onOpen }: { subs: any[]; problems: any[]; selected: string | null; onOpen: (id: string) => void }) {
  if (!subs.length) return <p className="empty">No runs or submissions yet.</p>;
  const title = (id: string) => problems.find((p) => p.id === id)?.title ?? '—';
  return (
    <table className="table">
      <thead><tr><th>Time</th><th>Problem</th><th>Type</th><th>Language</th><th>Verdict</th><th className="num">Score</th></tr></thead>
      <tbody>
        {subs.map((s) => (
          <tr key={s.id} className={`clickable ${s.id === selected ? 'selected' : ''}`} onClick={() => onOpen(s.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onOpen(s.id)}>
            <td className="mono">{time(s.submittedAt)}</td>
            <td>{title(s.problemId)}</td>
            <td>{s.kind === 'run' ? 'Run' : 'Submit'}</td>
            <td>{LANG_LABEL[s.language]}</td>
            <td className={`verdict ${verdictClass(s.status, s.verdict)}`}>{s.kind === 'run' && s.status === 'completed' ? 'Ran' : verdictText(s.status, s.verdict)}</td>
            <td className="num mono">{s.score != null ? Number(s.score) : ''}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
