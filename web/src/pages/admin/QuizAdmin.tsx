import { useEffect, useState } from 'react';
import { Copy, FileUp, Pencil, Plus, Trash2 } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { useResource } from '../../lib/live';
import { Dialog, ErrorState, Loading, useConfirm, useToast } from '../../components/ui';

/**
 * Organiser tools for quiz rounds. Ported from the original `main` app's Room Controller and
 * Question Bank, now backed by the server: settings, live per-team progress and the question bank.
 */

const editable = (status: string) => ['draft', 'scheduled', 'ready'].includes(status);
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
export function QuizConfig({ r, onSaved }: { r: any; onSaved: () => void }) {
  const toast = useToast();
  const locked = !editable(r.status);
  const [c, setC] = useState<any>(r.config);
  const [duration, setDuration] = useState(Math.round(r.durationSec / 60));
  useEffect(() => {
    setC(r.config);
    setDuration(Math.round(r.durationSec / 60));
  }, [r.version]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: string, v: unknown) => setC((x: any) => ({ ...x, [k]: v }));
  const rapid = c.mode === 'rapid';
  const save = async (confirmed: boolean) => {
    try {
      const { confirmed: _, ...rest } = c;
      await api.patch(`/api/admin/rounds/${r.key}`, { version: r.version, durationSec: locked ? undefined : duration * 60, config: locked ? { briefing: c.briefing, confirmed } : { ...rest, confirmed } });
      toast(confirmed ? 'Configuration saved and confirmed' : 'Configuration saved', 'ok');
      onSaved();
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Configuration</h2>
        {r.config.confirmed ? <span className="status ok">Confirmed</span> : <span className="status warn">Not confirmed</span>}
        {locked && <span className="xs muted">Locked while the round runs · {rapid ? `rapid fire · streak bonus ${c.streakBonusPct}%` : 'exam mode'}{c.negativeMarking ? ' · negative marking' : ''}</span>}
        <div className="spacer" />
        {!locked && <button className="btn" onClick={() => save(false)}>Save draft</button>}
        <button className="btn primary" onClick={() => save(true)}>{locked ? 'Save briefing' : 'Save and confirm'}</button>
      </div>
      <div className="panel-body config-grid">
        <fieldset disabled={locked} className="config-col">
          <div className="field">
            <label htmlFor="qmode">Format</label>
            <select id="qmode" className="select" value={c.mode} onChange={(e) => set('mode', e.target.value)}>
              <option value="rapid">Rapid fire: one question at a time, timer per question</option>
              <option value="exam">Exam: one timer, free navigation, submit at the end</option>
            </select>
            <span className="hint">{rapid ? 'Correct answers score half their points plus up to half again for speed.' : 'Exam mode has no participant screen in this build.'}</span>
          </div>
          <div className="field"><label htmlFor="qdur">Round time limit (minutes)</label><input id="qdur" className="input" type="number" min={1} value={duration} onChange={(e) => setDuration(Number(e.target.value))} /><span className="hint">{rapid ? 'A hard stop for the whole round. Unanswered questions score zero when it ends.' : ''}</span></div>
          {rapid && <div className="field"><label htmlFor="qstreak">Streak bonus per correct answer in a row (% of the question’s points)</label><input id="qstreak" className="input" type="number" min={0} max={100} value={c.streakBonusPct} onChange={(e) => set('streakBonusPct', Number(e.target.value))} /><span className="hint">5% matches the original app (50 points on a 1000-point question). 0 turns streaks off.</span></div>}
        </fieldset>
        <fieldset disabled={locked} className="config-col">
          <span className="label">Rules</span>
          {rapid && <label className="check"><input type="checkbox" checked={c.revealAfterAnswer} onChange={(e) => set('revealAfterAnswer', e.target.checked)} /> Reveal the correct answer, explanation and running score after each question</label>}
          <label className="check"><input type="checkbox" checked={c.negativeMarking} onChange={(e) => set('negativeMarking', e.target.checked)} /> Negative marking for wrong answers (uses each question’s negative marks)</label>
          <label className="check"><input type="checkbox" checked={c.shuffleQuestions} onChange={(e) => set('shuffleQuestions', e.target.checked)} /> Shuffle question order per team</label>
          {!rapid && <label className="check"><input type="checkbox" checked={c.showScoreAfterSubmit} onChange={(e) => set('showScoreAfterSubmit', e.target.checked)} /> Show the score after submitting</label>}
        </fieldset>
        <div className="field" style={{ gridColumn: '1 / -1' }}>
          <label htmlFor="qbrief">Briefing shown to participants</label>
          <textarea id="qbrief" className="textarea" value={c.briefing} onChange={(e) => set('briefing', e.target.value)} />
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Live monitor (the original Room Controller)
// ---------------------------------------------------------------------------
const STATE: Record<string, { label: string; cls: string }> = {
  not_joined: { label: 'Not joined', cls: 'idle' },
  ready: { label: 'Ready', cls: 'info' },
  playing: { label: 'Playing', cls: 'live' },
  finished: { label: 'Finished', cls: 'ok' },
};

export function QuizMonitor({ r }: { r: any }) {
  const toast = useToast();
  const confirm = useConfirm();
  const live = r.status === 'live' || r.status === 'paused';
  const { data, error, loading, reload } = useResource<any>(`/api/admin/rounds/${r.key}/quiz/progress`, { topics: (t) => t === 'round' || t === 'staff' || t === 'scores' || t.startsWith('team:'), pollMs: live ? 4000 : 15000 });
  if (loading && !data) return <section className="panel"><Loading /></section>;
  if (error && !data) return <section className="panel"><ErrorState error={error} onRetry={reload} /></section>;
  const counts = data.teams.reduce((m: Record<string, number>, t: any) => ({ ...m, [t.state]: (m[t.state] ?? 0) + 1 }), {});
  const finalise = async (t: any) => {
    const c = await confirm({ title: `Finish ${t.name}’s attempt now?`, body: 'Locks their answers so far and records their score. Use this only for a team that cannot continue.', confirm: 'Finish attempt', danger: true });
    if (!c.ok) return;
    try {
      await api.post(`/api/admin/rounds/${r.key}/quiz/${t.teamId}/finalise`, {});
      toast(`${t.name}: attempt finished`, 'ok');
      void reload();
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Teams</h2>
        <span className="xs muted">{['not_joined', 'ready', 'playing', 'finished'].map((s) => `${counts[s] ?? 0} ${STATE[s]!.label.toLowerCase()}`).join(' · ')}</span>
      </div>
      {data.teams.length === 0 ? (
        <p className="empty">Teams are entered when you mark the round ready. Signed-in teams then show as Ready.</p>
      ) : (
        <table className="table">
          <thead><tr><th>Team</th><th>State</th><th>Progress</th><th className="num">Correct</th><th className="num">Best streak</th><th className="num">Time</th><th className="num">Points</th><th /></tr></thead>
          <tbody>
            {data.teams.map((t: any) => (
              <tr key={t.teamId}>
                <td><span className="mono xs muted">{t.code}</span> {t.name}</td>
                <td><span className={`status ${STATE[t.state]!.cls}`}>{STATE[t.state]!.label}</span>{t.state !== 'finished' && !t.online && t.state !== 'not_joined' && <span className="xs muted"> · offline</span>}</td>
                <td>
                  <div className="quiz-mini"><span style={{ width: `${(t.answered / Math.max(1, t.total)) * 100}%` }} /></div>
                  <span className="xs muted mono">{t.answered}/{t.total}</span>
                </td>
                <td className="num mono">{t.correct}</td>
                <td className="num mono">{t.maxStreak}×</td>
                <td className="num mono">{(t.timeTakenMs / 1000).toFixed(1)}s</td>
                <td className="num mono"><strong>{fmt(t.score)}</strong></td>
                <td className="right">{live && t.state !== 'finished' && t.state !== 'not_joined' && <button className="btn sm" onClick={() => finalise(t)}>Finish</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Question bank
// ---------------------------------------------------------------------------
interface Q {
  id?: string;
  seq?: number;
  type: 'single' | 'multiple';
  category: string;
  prompt: string;
  code: string | null;
  codeLanguage: string | null;
  options: string[];
  correct: number[];
  marks: number;
  negativeMarks: number;
  timeLimitSec: number;
  explanation: string | null;
  active: boolean;
}
const blank = (rapid: boolean): Q => ({ type: 'single', category: 'General', prompt: '', code: null, codeLanguage: null, options: ['', '', '', ''], correct: [0], marks: rapid ? 10 : 4, negativeMarks: rapid ? 0 : 1, timeLimitSec: 20, explanation: null, active: true });
const toInput = (q: any): Q => ({ type: q.type, category: q.category, prompt: q.prompt, code: q.code, codeLanguage: q.codeLanguage, options: q.options, correct: q.correct, marks: Number(q.marks), negativeMarks: Number(q.negativeMarks), timeLimitSec: q.timeLimitSec, explanation: q.explanation, active: q.active });

export function QuestionBank({ r }: { r: any }) {
  const toast = useToast();
  const confirm = useConfirm();
  const { data, error, loading, reload } = useResource<any[]>(`/api/admin/rounds/${r.key}/questions`, { topics: (t) => t === 'staff' });
  const [edit, setEdit] = useState<{ id?: string; q: Q } | null>(null);
  const [importing, setImporting] = useState(false);
  const canEdit = editable(r.status);
  const rapid = r.config.mode === 'rapid';
  if (loading && !data) return <section className="panel"><Loading /></section>;
  if (error && !data) return <section className="panel"><ErrorState error={error} onRetry={reload} /></section>;
  const qs = data ?? [];
  const active = qs.filter((q) => q.active);
  const totalTime = active.reduce((s, q) => s + q.timeLimitSec, 0);

  const remove = async (q: any) => {
    const c = await confirm({ title: `Delete question ${q.seq}?`, body: 'The question is removed from this round. This cannot be undone; untick “Active” instead to keep it.', confirm: 'Delete', danger: true });
    if (!c.ok) return;
    try {
      await api.del(`/api/admin/rounds/${r.key}/questions/${q.id}`);
      toast('Question deleted', 'ok');
      void reload();
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Question bank</h2>
        <span className="xs muted">{active.length} active of {qs.length}{rapid ? ` · up to ${Math.ceil(totalTime / 60)} min of question time` : ''} · answer keys are never sent to participants</span>
        <div className="spacer" />
        {canEdit ? (
          <>
            <button className="btn" onClick={() => setImporting(true)}><FileUp /> Import JSON</button>
            <button className="btn accent" onClick={() => setEdit({ q: blank(rapid) })}><Plus /> Add question</button>
          </>
        ) : (
          <span className="xs muted">Locked once the round starts</span>
        )}
      </div>
      {qs.length === 0 ? (
        <p className="empty">No questions yet. Add them one by one or import a JSON list.</p>
      ) : (
        <table className="table">
          <thead><tr><th style={{ width: 40 }}>#</th><th>Question</th><th>Type</th><th className="num">Points</th>{rapid && <th className="num">Time</th>}<th /></tr></thead>
          <tbody>
            {qs.map((q) => (
              <tr key={q.id} className={q.active ? '' : 'muted'}>
                <td className="mono muted">{q.seq}</td>
                <td>
                  <div><strong>{q.prompt}</strong>{!q.active && <span className="xs muted"> · inactive</span>}</div>
                  <div className="xs muted">{q.category} · answer: {q.correct.map((i: number) => `${String.fromCharCode(65 + i)} (${q.options[i]})`).join(', ')}</div>
                </td>
                <td><span className="chip">{q.type === 'multiple' ? 'Multi' : 'Single'}</span></td>
                <td className="num mono">{fmt(Number(q.marks))}{Number(q.negativeMarks) ? <span className="xs muted"> / −{fmt(Number(q.negativeMarks))}</span> : null}</td>
                {rapid && <td className="num mono">{q.timeLimitSec}s</td>}
                <td className="right nowrap">
                  {canEdit && <button className="btn sm ghost icon" title="Edit" aria-label={`Edit question ${q.seq}`} onClick={() => setEdit({ id: q.id, q: toInput(q) })}><Pencil /></button>}
                  {canEdit && <button className="btn sm ghost icon" title="Duplicate" aria-label={`Duplicate question ${q.seq}`} onClick={() => setEdit({ q: { ...toInput(q), prompt: q.prompt } })}><Copy /></button>}
                  {canEdit && <button className="btn sm ghost icon danger" title="Delete" aria-label={`Delete question ${q.seq}`} onClick={() => remove(q)}><Trash2 /></button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {edit && <QuestionEditor roundKey={r.key} rapid={rapid} id={edit.id} initial={edit.q} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); void reload(); }} />}
      {importing && <ImportDialog roundKey={r.key} onClose={() => setImporting(false)} onDone={() => { setImporting(false); void reload(); }} />}
    </section>
  );
}

function QuestionEditor({ roundKey, rapid, id, initial, onClose, onSaved }: { roundKey: string; rapid: boolean; id?: string; initial: Q; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [q, setQ] = useState<Q>(initial);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Q>(k: K, v: Q[K]) => setQ((x) => ({ ...x, [k]: v }));
  const toggleCorrect = (i: number) => {
    if (q.type === 'single') set('correct', [i]);
    else set('correct', q.correct.includes(i) ? q.correct.filter((x) => x !== i) : [...q.correct, i].sort((a, b) => a - b));
  };
  const setType = (t: Q['type']) => setQ((x) => ({ ...x, type: t, correct: t === 'single' ? [x.correct[0] ?? 0] : x.correct, timeLimitSec: x.timeLimitSec === (t === 'single' ? 30 : 20) ? (t === 'single' ? 20 : 30) : x.timeLimitSec }));
  const removeOption = (i: number) => setQ((x) => ({ ...x, options: x.options.filter((_, k) => k !== i), correct: x.correct.filter((c) => c !== i).map((c) => (c > i ? c - 1 : c)) }));
  const save = async () => {
    setBusy(true);
    try {
      const body = { ...q, code: q.code?.trim() ? q.code : null, codeLanguage: q.code?.trim() ? q.codeLanguage : null, explanation: q.explanation?.trim() ? q.explanation : null, options: q.options.map((o) => o.trim()) };
      if (id) await api.put(`/api/admin/rounds/${roundKey}/questions/${id}`, body);
      else await api.post(`/api/admin/rounds/${roundKey}/questions`, body);
      toast(id ? 'Question saved' : 'Question added', 'ok');
      onSaved();
    } catch (e) {
      toast(errorMessage(e), 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog wide title={id ? 'Edit question' : 'Add question'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !q.prompt.trim() || q.options.some((o) => !o.trim()) || !q.correct.length} onClick={save}>{id ? 'Save' : 'Add question'}</button></>}>
      <div className="stack" style={{ gap: 14 }}>
        <div className="row wrap" style={{ gap: 12 }}>
          <div className="seg" role="tablist" aria-label="Question type">
            <button role="tab" aria-selected={q.type === 'single'} onClick={() => setType('single')}>Single choice</button>
            <button role="tab" aria-selected={q.type === 'multiple'} onClick={() => setType('multiple')}>Multi-select</button>
          </div>
          <div className="field" style={{ flex: 1, minWidth: 160 }}><label htmlFor="qe-cat">Category</label><input id="qe-cat" className="input" value={q.category} onChange={(e) => set('category', e.target.value)} /></div>
        </div>
        <div className="field"><label htmlFor="qe-prompt">Question</label><textarea id="qe-prompt" className="textarea" value={q.prompt} onChange={(e) => set('prompt', e.target.value)} /></div>
        <div className="field">
          <label htmlFor="qe-code">Code snippet (optional)</label>
          <textarea id="qe-code" className="textarea mono" value={q.code ?? ''} onChange={(e) => set('code', e.target.value)} placeholder="int a = 5;" />
          {q.code?.trim() ? (
            <select className="select sm" style={{ width: 160, marginTop: 6 }} value={q.codeLanguage ?? ''} onChange={(e) => set('codeLanguage', e.target.value || null)} aria-label="Snippet language">
              <option value="">Language…</option><option value="c">C</option><option value="cpp">C++</option><option value="java">Java</option><option value="python">Python</option>
            </select>
          ) : null}
        </div>
        <div className="field">
          <span className="label">Options — {q.type === 'single' ? 'mark the one correct answer' : 'tick every correct answer'}</span>
          <div className="stack" style={{ gap: 6 }}>
            {q.options.map((o, i) => (
              <div className="row" key={i}>
                <label className="check" title="Correct answer">
                  <input type={q.type === 'single' ? 'radio' : 'checkbox'} name="qe-correct" checked={q.correct.includes(i)} onChange={() => toggleCorrect(i)} aria-label={`Option ${String.fromCharCode(65 + i)} is correct`} />
                  <span className="mono small">{String.fromCharCode(65 + i)}</span>
                </label>
                <input className="input grow" value={o} onChange={(e) => set('options', q.options.map((x, k) => (k === i ? e.target.value : x)))} aria-label={`Option ${String.fromCharCode(65 + i)}`} />
                <button className="btn sm ghost icon" disabled={q.options.length <= 2} onClick={() => removeOption(i)} aria-label={`Remove option ${String.fromCharCode(65 + i)}`}><Trash2 /></button>
              </div>
            ))}
            {q.options.length < 8 && <button className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => set('options', [...q.options, ''])}><Plus /> Add option</button>}
          </div>
        </div>
        <div className="row wrap" style={{ gap: 12 }}>
          <div className="field"><label htmlFor="qe-marks">Points</label><input id="qe-marks" className="input" type="number" min={0} max={100} value={q.marks} onChange={(e) => set('marks', Number(e.target.value))} /></div>
          <div className="field"><label htmlFor="qe-neg">Negative marks</label><input id="qe-neg" className="input" type="number" min={0} max={100} value={q.negativeMarks} onChange={(e) => set('negativeMarks', Number(e.target.value))} /></div>
          {rapid && <div className="field"><label htmlFor="qe-time">Time limit (seconds)</label><input id="qe-time" className="input" type="number" min={5} max={600} value={q.timeLimitSec} onChange={(e) => set('timeLimitSec', Number(e.target.value))} /></div>}
          <label className="check" style={{ alignSelf: 'flex-end', paddingBottom: 8 }}><input type="checkbox" checked={q.active} onChange={(e) => set('active', e.target.checked)} /> Active</label>
        </div>
        <div className="field"><label htmlFor="qe-exp">Explanation (shown after the answer locks)</label><textarea id="qe-exp" className="textarea" value={q.explanation ?? ''} onChange={(e) => set('explanation', e.target.value)} /></div>
      </div>
    </Dialog>
  );
}

const IMPORT_EXAMPLE = `[
  {
    "type": "single",
    "category": "C",
    "prompt": "What does this print?",
    "code": "printf(\\"%d\\", 7 / 2);",
    "codeLanguage": "c",
    "options": ["3.5", "3", "4", "Error"],
    "correct": [1],
    "marks": 10,
    "timeLimitSec": 20,
    "explanation": "Integer division truncates."
  }
]`;

function ImportDialog({ roundKey, onClose, onDone }: { roundKey: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    let questions: unknown;
    try {
      questions = JSON.parse(text);
    } catch {
      toast('That is not valid JSON', 'err');
      return;
    }
    if (!Array.isArray(questions)) {
      toast('Paste a JSON array of questions', 'err');
      return;
    }
    setBusy(true);
    try {
      const r = await api.post(`/api/admin/rounds/${roundKey}/questions/import`, { questions, replace });
      toast(`Imported ${r.imported} question${r.imported === 1 ? '' : 's'}`, 'ok');
      onDone();
    } catch (e) {
      toast(errorMessage(e), 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog wide title="Import questions" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !text.trim()} onClick={run}>Import</button></>}>
      <div className="stack" style={{ gap: 12 }}>
        <p className="small muted">Paste a JSON array. <span className="mono">correct</span> lists zero-based option indexes. Every question is checked before anything is saved.</p>
        <textarea className="textarea mono" style={{ minHeight: 220 }} value={text} onChange={(e) => setText(e.target.value)} placeholder={IMPORT_EXAMPLE} aria-label="Questions JSON" />
        <label className="check"><input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /> Replace every existing question in this round</label>
      </div>
    </Dialog>
  );
}
