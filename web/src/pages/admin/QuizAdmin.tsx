import { useCallback, useEffect, useState } from 'react';
import { FileUp } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { useResource } from '../../lib/live';
import { Banner, Dialog, ErrorState, Loading, useConfirm, useToast } from '../../components/ui';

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
  const hosted = c.mode === 'live';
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
        {locked && <span className="xs muted">Locked while the round runs · {hosted ? 'live quiz' : rapid ? `self-paced · streak bonus ${c.streakBonusPct}%` : 'exam mode'}{c.negativeMarking && !hosted ? ' · negative marking' : ''}</span>}
        <div className="spacer" />
        {!locked && <button data-tip="Save your changes but do not allow the round to start yet" className="btn" onClick={() => save(false)}>Save draft</button>}
        <button data-tip={locked ? 'Save the text teams read' : 'Save, and allow this round to be started'} className="btn primary" onClick={() => save(true)}>{locked ? 'Save briefing' : 'Save and confirm'}</button>
      </div>
      <div className="panel-body config-grid">
        <fieldset disabled={locked} className="config-col">
          <div className="field">
            <label htmlFor="qmode">Format</label>
            <select id="qmode" className="select" value={c.mode} onChange={(e) => set('mode', e.target.value)}>
              <option value="live">Live: all teams answer the same question together, you host</option>
              <option value="rapid">Self-paced: each team moves through the questions alone</option>
              <option value="exam">Exam: one timer, free navigation, submit at the end</option>
            </select>
            <span className="hint">{hosted ? 'A correct answer is worth up to 1000 points, falling to 500 as time runs out. No streak bonus or negative marks.' : rapid ? 'Correct answers score half their points plus up to half again for speed.' : 'Exam mode has no participant screen in this build.'}</span>
          </div>
          {!hosted && <div className="field"><label htmlFor="qdur">Round time limit (minutes)</label><input id="qdur" className="input" type="number" min={1} value={duration} onChange={(e) => setDuration(Number(e.target.value))} /><span className="hint">{rapid ? 'A hard stop for the whole round. Unanswered questions score zero when it ends.' : ''}</span></div>}
          {rapid && <div className="field"><label htmlFor="qstreak">Streak bonus per correct answer in a row (% of the question’s points)</label><input id="qstreak" className="input" type="number" min={0} max={100} value={c.streakBonusPct} onChange={(e) => set('streakBonusPct', Number(e.target.value))} /><span className="hint">5% matches the original app (50 points on a 1000-point question). 0 turns streaks off.</span></div>}
        </fieldset>
        {!hosted && <fieldset disabled={locked} className="config-col">
          <span className="label">Rules</span>
          {rapid && <label className="check"><input type="checkbox" checked={c.revealAfterAnswer} onChange={(e) => set('revealAfterAnswer', e.target.checked)} /> Reveal the correct answer, explanation and running score after each question</label>}
          <label className="check"><input type="checkbox" checked={c.negativeMarking} onChange={(e) => set('negativeMarking', e.target.checked)} /> Negative marking for wrong answers (uses each question’s negative marks)</label>
          <label className="check"><input type="checkbox" checked={c.shuffleQuestions} onChange={(e) => set('shuffleQuestions', e.target.checked)} /> Shuffle question order per team</label>
          {!rapid && <label className="check"><input type="checkbox" checked={c.showScoreAfterSubmit} onChange={(e) => set('showScoreAfterSubmit', e.target.checked)} /> Show the score after submitting</label>}
        </fieldset>}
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
  const streaks = r.config.mode !== 'live';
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
          <thead><tr><th>Team</th><th>State</th><th>Progress</th><th className="num">Correct</th>{streaks && <th className="num">Best streak</th>}<th className="num">Time</th><th className="num">Points</th><th /></tr></thead>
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
                {streaks && <td className="num mono">{t.maxStreak}×</td>}
                <td className="num mono">{(t.timeTakenMs / 1000).toFixed(1)}s</td>
                <td className="num mono"><strong>{fmt(t.score)}</strong></td>
                <td className="right">{live && t.state !== 'finished' && t.state !== 'not_joined' && <button data-tip="End the quiz for this team only and save its score" className="btn sm" onClick={() => finalise(t)}>Finish</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Question bank (read-only: questions are loaded from a file on the server)
// ---------------------------------------------------------------------------
export function QuestionBank({ r }: { r: any }) {
  const { data, error, loading, reload } = useResource<any[]>(`/api/admin/rounds/${r.key}/questions`, { topics: (t) => t === 'staff' });
  const [importing, setImporting] = useState(false);
  const closeImport = useCallback(() => setImporting(false), []);
  const hosted = r.config.mode === 'live';
  const rapid = r.config.mode === 'rapid' || hosted; // both time each question
  if (loading && !data) return <section className="panel"><Loading /></section>;
  if (error && !data) return <section className="panel"><ErrorState error={error} onRetry={reload} /></section>;
  const qs = data ?? [];
  const active = qs.filter((q) => q.active);
  const totalTime = active.reduce((s, q) => s + q.timeLimitSec, 0);

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Questions</h2>
        <span className="xs muted">{active.length} active of {qs.length}{rapid ? ` · up to ${Math.ceil(totalTime / 60)} min of question time` : ''} · answer keys are never sent to participants</span>
        <div className="spacer" />
        {editable(r.status) ? <button data-tip="Choose an Excel file to replace all questions. You see a check before anything changes." className="btn" onClick={() => setImporting(true)}><FileUp /> Upload Excel file</button> : <span className="xs muted">Locked: the round has started</span>}
      </div>
      {importing && <QuestionUpload roundKey={r.key} current={qs.length} onClose={closeImport} onDone={() => { setImporting(false); void reload(); }} />}
      {qs.length === 0 ? (
        <p className="empty">No questions loaded. Upload an Excel file to add them.</p>
      ) : (
        <table className="table">
          <thead><tr><th style={{ width: 40 }}>#</th><th>Question</th><th>Type</th><th className="num">Points</th>{rapid && <th className="num">Time</th>}</tr></thead>
          <tbody>
            {qs.map((q) => (
              <tr key={q.id} className={q.active ? '' : 'muted'}>
                <td className="mono muted">{q.seq}</td>
                <td>
                  <div><strong>{q.prompt}</strong>{!q.active && <span className="xs muted"> · inactive</span>}</div>
                  <div className="xs muted">{q.category} · answer: {q.correct.map((i: number) => `${String.fromCharCode(65 + i)} (${q.options[i]})`).join(', ')}</div>
                </td>
                <td><span className="chip">{q.type === 'multiple' ? 'Multi' : 'Single'}</span></td>
                <td className="num mono">{hosted ? '1000' : fmt(Number(q.marks))}{!hosted && Number(q.negativeMarks) ? <span className="xs muted"> / −{fmt(Number(q.negativeMarks))}</span> : null}</td>
                {rapid && <td className="num mono">{q.timeLimitSec}s</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

type Sheet = {
  questions: { row: number; type: string; prompt: string; options: string[]; correct: number[]; timeLimitSec: number }[];
  errors: { row: number; message: string }[];
  warnings: { row: number; message: string }[];
};

/** Choose an .xlsx, see what the server read from it, then replace the question set. */
function QuestionUpload({ roundKey, current, onClose, onDone }: { roundKey: string; current: number; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [file, setFile] = useState<Blob | null>(null);
  const [name, setName] = useState('');
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const url = `/api/admin/rounds/${roundKey}/questions/file`;

  const choose = async (input: HTMLInputElement) => {
    const f = input.files?.[0];
    if (!f) return;
    setBusy(true);
    setError('');
    setSheet(null);
    setFile(null);
    setName(f.name);
    try {
      // Keep a copy, so editing the file in Excel after the check cannot change what is uploaded.
      const copy = new Blob([await f.arrayBuffer()]);
      setSheet(await api.post<Sheet>(url, copy));
      setFile(copy);
    } catch (e) {
      setError(errorMessage(e));
    }
    input.value = ''; // the same file can be chosen again after fixing it
    setBusy(false);
  };
  const apply = async () => {
    setBusy(true);
    setError('');
    try {
      const done = await api.post<Sheet>(`${url}?apply=1`, file);
      toast(`${done.questions.length} question${done.questions.length === 1 ? '' : 's'} uploaded`, 'ok');
      onDone();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  const n = sheet?.questions.length ?? 0;
  const ready = !!file && !!sheet && n > 0 && sheet.errors.length === 0;

  return (
    <Dialog
      title="Upload questions from Excel"
      wide
      onClose={onClose}
      footer={
        <>
          <button data-tip="Close without changing the questions" className="btn" onClick={onClose}>Cancel</button>
          <button data-tip={ready ? 'Replace all questions of this round with the ones below' : 'Choose a file without errors first'} className="btn primary" disabled={!ready || busy} onClick={apply}>{current ? `Replace ${current} with ${n}` : `Add ${n}`} question{n === 1 ? '' : 's'}</button>
        </>
      }
    >
      <div className="stack" style={{ gap: 14 }}>
        <p className="small muted">
          Use the quiz template: Question (120 characters), Answer 1–4 (75 characters, at least two), Time limit in seconds, and Correct answer(s). One correct answer makes a single-choice question; several, like 1,3, make a multi-select one. Uploading replaces every question in this round.
        </p>
        <div className="row">
          <label data-tip="Pick the .xlsx question file from this computer" className="btn"><FileUp /> Choose Excel file<input type="file" accept=".xlsx" hidden disabled={busy} onChange={(e) => choose(e.target)} /></label>
          <span className="small muted">{busy ? 'Checking…' : name}</span>
        </div>
        {error && <Banner kind="err"><span>{error}</span></Banner>}
        {sheet && sheet.errors.length > 0 && (
          <Banner kind="err">
            <div>
              <strong>Fix these in Excel, save, and choose the file again. Nothing has been changed.</strong>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{sheet.errors.map((e, i) => <li key={i}>Row {e.row}: {e.message}</li>)}</ul>
            </div>
          </Banner>
        )}
        {sheet?.warnings.map((w, i) => <Banner key={i} kind="warn"><span>Row {w.row}: {w.message}</span></Banner>)}
        {sheet && n > 0 && (
          <div className="panel" style={{ maxHeight: 320, overflow: 'auto' }}>
            <table className="table">
              <thead><tr><th>Row</th><th>Question</th><th>Type</th><th className="num">Time</th></tr></thead>
              <tbody>
                {sheet.questions.map((q) => (
                  <tr key={q.row}>
                    <td className="mono muted">{q.row}</td>
                    <td>
                      <strong>{q.prompt}</strong>
                      <div className="xs muted">{q.options.map((o, i) => <span key={i} style={{ marginRight: 12 }}>{q.correct.includes(i) ? <strong className="ok-text">✓ {o}</strong> : o}</span>)}</div>
                    </td>
                    <td><span className="chip">{q.type === 'multiple' ? 'Multi' : 'Single'}</span></td>
                    <td className="num mono">{q.timeLimitSec}s</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Dialog>
  );
}
