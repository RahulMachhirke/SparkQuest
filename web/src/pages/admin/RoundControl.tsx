import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Clock, MonitorPlay, Pause, Play, RotateCcw, Square } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { useResource } from '../../lib/live';
import { Banner, Countdown, ErrorState, Loading, RoundStatus, useConfirm, useToast } from '../../components/ui';
import { LANG_LABEL, clock, time } from '../../lib/format';
import { QuestionBank, QuizConfig, QuizMonitor } from './QuizAdmin';
import { Fold, MoreMenu } from '../../components/Tips';
import { LiveHost } from './LiveHost';
import { AnswerReview, LobbyPanel, ProjectorPreview } from './LiveExtras';
import { PaperMarks } from './PaperMarks';

const ACTION: Record<string, { label: string; tip: string; confirm?: string; danger?: boolean }> = {
  schedule: { tip: "Mark this round as planned", label: 'Mark scheduled' },
  ready: { tip: "Enter the verified teams and open their waiting screen. The round does not start yet.", label: 'Mark ready', confirm: 'Eligible teams are entered and the round can then be started. Content stays hidden from participants until you start.' },
  start: { tip: "Start this round now for every team", label: 'Start round', confirm: 'The timer starts for every entered team immediately and problems become visible.' },
  pause: { tip: "Stop the clock for every team. Nothing is lost.", label: 'Pause', confirm: 'All teams stop: no runs, submissions or saves until you resume. Remaining time is frozen.' },
  resume: { tip: "Carry on from where the round was paused", label: 'Resume' },
  end: { tip: "Finish this round now for every team and save the scores", label: 'End round now', confirm: 'Ends the round for every team now. Submissions already received are still evaluated and counted.', danger: true },
  evaluate: { tip: "Optional: show that answers are still being checked", label: 'Mark evaluating' },
  review: { tip: "Next step after the round ends: check the scores before making them final", label: 'Move to review' },
  publish: { tip: "Make this round’s results final", label: 'Publish results', confirm: 'Marks this round’s results as final.' },
  unpublish: { tip: "Reopen the results so you can correct them", label: 'Unpublish', confirm: 'Reopens this round’s results so you can correct them.', danger: true },
  reopen_draft: { tip: "Go back to setting up this round", label: 'Back to draft' },
};

export default function RoundControl() {
  const { key = '' } = useParams();
  const toast = useToast();
  const confirm = useConfirm();
  const { data: r, error, loading, reload } = useResource<any>(`/api/admin/rounds/${key}`, { topics: (t) => t === 'round' || t === 'staff', pollMs: 10000 });
  const problems = useResource<any[]>(['code', 'sprint', 'blind', 'relay'].includes(r?.kind) ? `/api/admin/rounds/${key}/problems` : null);
  const [busy, setBusy] = useState(false);

  if (loading && !r) return <Loading />;
  if (error && !r) return <ErrorState error={error} onRetry={reload} />;

  const act = async (action: string) => {
    const meta = ACTION[action]!;
    if (meta.confirm) {
      const c = await confirm({ title: `${meta.label} — ${r.title}?`, body: meta.confirm, confirm: meta.label, danger: meta.danger });
      if (!c.ok) return;
    }
    setBusy(true);
    try {
      await api.post(`/api/admin/rounds/${key}/action`, { action, version: r.version });
      toast(`${r.title}: ${meta.label.toLowerCase()} done`, 'ok');
    } catch (e: any) {
      const issues = e?.details?.issues;
      toast(issues?.length ? `${e.message}: ${issues.join(' ')}` : errorMessage(e), 'err');
    } finally {
      setBusy(false);
      void reload();
    }
  };

  const extend = async (teamId?: string, label?: string) => {
    const c = await confirm({ title: teamId ? `Extra time for ${label}` : 'Extend round time', body: teamId ? 'Adds 2 minutes for this team only (e.g. after a verified disconnection).' : 'Adds 5 minutes for every team.', confirm: 'Add time', requireReason: true });
    if (!c.ok) return;
    try {
      await api.post(`/api/admin/rounds/${key}/extend`, { seconds: teamId ? 120 : 300, teamId, reason: c.reason });
      toast('Time added', 'ok');
      void reload();
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };

  const reset = async () => {
    const c = await confirm({ title: `Reset ${r.title}?`, body: 'Deletes every team’s answers and scores for this round, including manual score changes, and makes it ready to start again. Questions, teams and settings are kept. This cannot be undone.', confirm: 'Reset round', danger: true });
    if (!c.ok) return;
    setBusy(true);
    try {
      await api.post(`/api/admin/rounds/${key}/reset`, { version: r.version });
      toast(`${r.title} is ready to play again`, 'ok');
    } catch (e) {
      toast(errorMessage(e), 'err');
    } finally {
      setBusy(false);
      void reload();
    }
  };

  const primary = ['start', 'resume', 'publish'];
  // Pen-and-paper rounds have no timer: marks are typed in and published from the marks table.
  const paper = r.kind === 'manual';
  const hosted = r.kind === 'quiz' && r.config.mode === 'live';
  const running = r.status === 'live' || r.status === 'paused';
  const actions: string[] = paper ? r.actions.filter((a: string) => a === 'unpublish') : r.actions.filter((a: string) => a !== 'reopen_draft' && a !== 'schedule');
  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="page-head" style={{ marginBottom: 0, alignItems: 'center' }}>
        <div>
          <p className="eyebrow"><Link to="/admin/rounds">Rounds</Link> / <span className="mono">{r.key}</span></p>
          <h1>{r.title}</h1>
          <div className="row-3" style={{ marginTop: 6 }}>
            {r.status !== 'live' && r.status !== 'paused' && <RoundStatus status={r.status} />}
            {paper ? <span className="xs muted">Pen and paper · marks entered here</span> : hosted && !running ? <span className="xs muted">Hosted quiz · you move every team on together</span> : <Countdown status={r.status} endsAt={r.endsAt} remainingSec={r.remainingSec} />}
            {r.startedAt && <span className="xs muted">Started {time(r.startedAt)}</span>}
          </div>
        </div>
        <div className="spacer" />
        <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          {hosted && <a className="btn" href={`/screen/${r.key}`} target="_blank" rel="noopener" data-tip="Opens the projector screen in a new window. Drag it to the projector and press F for full screen."><MonitorPlay /> Projector screen</a>}
          {hosted && r.startedAt && r.status !== 'published' && <button data-tip="Practice again: clears every answer and score of this round. Questions and teams stay." className="btn danger" onClick={reset} disabled={busy}><RotateCcw /> Reset round</button>}
          {running && !hosted && <button data-tip="Give every team 5 more minutes" className="btn" onClick={() => extend()} disabled={busy}><Clock /> +5 min</button>}
          {actions.filter((a) => a !== 'evaluate').map((a: string) => (
            <button key={a} data-tip={ACTION[a]?.tip} className={`btn ${primary.includes(a) ? 'accent' : ACTION[a]?.danger ? 'danger' : ''}`} onClick={() => act(a)} disabled={busy}>
              {a === 'start' || a === 'resume' ? <Play /> : a === 'pause' ? <Pause /> : a === 'end' ? <Square /> : null} {ACTION[a]?.label ?? a}
            </button>
          ))}
          {actions.includes('evaluate') && <MoreMenu><button className="btn" data-tip={ACTION.evaluate!.tip} onClick={() => act('evaluate')} disabled={busy}>{ACTION.evaluate!.label}</button></MoreMenu>}
        </div>
      </div>

      {!paper && r.preflight.length > 0 && ['draft', 'scheduled', 'ready'].includes(r.status) && (
        <Banner kind="warn">
          <strong>Before this round can start</strong>
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{r.preflight.map((p: string) => <li key={p}>{p}</li>)}</ul>
        </Banner>
      )}

      {r.kind === 'code' && <CodeConfig r={r} onSaved={reload} />}
      {hosted && running && <LiveHost r={r} onEnded={reload} />}
      {hosted && r.startedAt && !running && <AnswerReview r={r} />}
      {hosted && ['ready', 'live', 'paused'].includes(r.status) && <LobbyPanel r={r} />}
      {hosted && <ProjectorPreview r={r} />}
      {r.kind === 'quiz' && !(hosted && running) && !r.config.confirmed && <QuizConfig r={r} onSaved={reload} />}
      {r.kind === 'quiz' && !(hosted && running) && <QuizMonitor r={r} />}
      {/* Hidden while hosting: it lists the answers, and this screen may be on a projector. */}
      {r.kind === 'quiz' && !(hosted && running) && <QuestionBank r={r} />}
      {/* Once confirmed, the settings are out of the way but one click from being changed. */}
      {r.kind === 'quiz' && !(hosted && running) && r.config.confirmed && <Fold title="Round settings" note="Confirmed · format and the text teams read"><QuizConfig r={r} onSaved={reload} /></Fold>}
      {paper && <PaperMarks r={r} onChanged={reload} />}

      {problems.data && (
        <section className="panel">
          <div className="panel-head"><h2>Problems</h2><span className="xs muted">Hidden tests and reference solutions are visible to organisers only.</span></div>
          <table className="table">
            <thead><tr><th>#</th><th>Problem</th><th className="num">Version</th><th className="num">Points</th><th className="num">Tests</th><th className="num">Hidden</th><th /></tr></thead>
            <tbody>
              {problems.data.map((p: any) => (
                <tr key={p.id}>
                  <td className="mono muted">{p.seq}</td>
                  <td><strong>{p.title}</strong> <span className="xs muted mono">{p.slug}</span>{!p.active && <span className="xs muted"> · inactive</span>}</td>
                  <td className="num mono">v{p.version}</td>
                  <td className="num mono">{Number(p.max_score)}</td>
                  <td className="num mono">{p.tests}</td>
                  <td className="num mono">{p.hidden_tests}</td>
                  <td className="right"><Link data-tip="See this problem, its tests and its solution" className="btn sm" to={`/admin/problems/${p.id}`}>View</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {!paper && <Fold key={String(running && !hosted)} title="Entered teams" note={`${r.entries.length} teams`} open={running && !hosted}>
        {r.entries.length === 0 ? (
          <p className="empty">Teams are entered automatically when you mark the round ready.</p>
        ) : (
          <table className="table">
            <thead><tr><th>Team</th><th>Status</th><th>Started</th><th>First submission</th><th className="num">Extra time</th><th /></tr></thead>
            <tbody>
              {r.entries.map((e: any) => (
                <tr key={e.teamId}>
                  <td><span className="mono xs muted">{e.code}</span> {e.name}</td>
                  <td><span className={`status ${e.status === 'disqualified' ? 'err' : e.status === 'eligible' ? 'idle' : 'info'}`}>{e.status}</span></td>
                  <td className="mono small">{time(e.startedAt)}</td>
                  <td className="mono small">{time(e.submittedAt)}</td>
                  <td className="num mono">{e.extraSec ? `+${clock(e.extraSec)}` : ''}</td>
                  <td className="right">{(r.status === 'live' || r.status === 'paused') && <button data-tip="Give only this team 2 more minutes" className="btn sm" onClick={() => extend(e.teamId, e.name)}>+2 min</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Fold>}
    </div>
  );
}

function CodeConfig({ r, onSaved }: { r: any; onSaved: () => void }) {
  const toast = useToast();
  const locked = !['draft', 'scheduled', 'ready'].includes(r.status);
  const [c, setC] = useState<any>(r.config);
  const [duration, setDuration] = useState(Math.round(r.durationSec / 60));
  const [open, setOpen] = useState(!locked);
  useEffect(() => setOpen(!locked), [locked]);
  useEffect(() => {
    setC(r.config);
    setDuration(Math.round(r.durationSec / 60));
  }, [r.version]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: string, v: unknown) => setC((x: any) => ({ ...x, [k]: v }));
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
  const langs = ['python', 'cpp', 'c', 'java'];
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Configuration</h2>
        {r.config.confirmed ? <span className="status ok">Confirmed</span> : <span className="status warn">Not confirmed</span>}
        {locked && <span className="xs muted">Locked while the round runs · {c.languages.map((l: string) => LANG_LABEL[l]).join(', ')} · {c.scoringPolicy} submission counts · {c.maxSubmissionsPerProblem} submits per problem</span>}
        <div className="spacer" />
        {locked && <button data-tip="Show or hide the round settings" className="btn sm ghost" onClick={() => setOpen((o) => !o)} aria-expanded={open}>{open ? 'Hide' : 'Show'}</button>}
        {!locked && <button data-tip="Save your changes but do not allow the round to start yet" className="btn" onClick={() => save(false)}>Save draft</button>}
        {open && <button data-tip={locked ? 'Save the text teams read' : 'Save, and allow this round to be started'} className="btn primary" onClick={() => save(true)}>{locked ? 'Save briefing' : 'Save and confirm'}</button>}
      </div>
      {open && <div className="panel-body config-grid">
        <fieldset disabled={locked} className="config-col">
          <div className="field"><label htmlFor="dur">Duration (minutes)</label><input id="dur" className="input" type="number" min={1} value={duration} onChange={(e) => setDuration(Number(e.target.value))} /></div>
          <div className="field">
            <span className="label">Languages</span>
            <div className="row" style={{ flexWrap: 'wrap', gap: 14 }}>
              {langs.map((l) => (
                <label key={l} className="check"><input type="checkbox" checked={c.languages.includes(l)} onChange={(e) => set('languages', e.target.checked ? [...c.languages, l] : c.languages.filter((x: string) => x !== l))} /> {LANG_LABEL[l]}</label>
              ))}
            </div>
          </div>
          <div className="field">
            <label htmlFor="pol">Which submission counts</label>
            <select id="pol" className="select" value={c.scoringPolicy} onChange={(e) => set('scoringPolicy', e.target.value)}>
              <option value="best">Best scoring submission</option>
              <option value="latest">Latest evaluated submission</option>
            </select>
          </div>
          <div className="field"><label htmlFor="pen">Penalty per earlier wrong submission (points)</label><input id="pen" className="input" type="number" min={0} value={c.wrongSubmissionPenalty} onChange={(e) => set('wrongSubmissionPenalty', Number(e.target.value))} /><span className="hint">0 disables penalties. Proposal leaves this to organisers.</span></div>
        </fieldset>
        <fieldset disabled={locked} className="config-col">
          <div className="field"><label htmlFor="max">Max submissions per problem</label><input id="max" className="input" type="number" min={1} value={c.maxSubmissionsPerProblem} onChange={(e) => set('maxSubmissionsPerProblem', Number(e.target.value))} /></div>
          <div className="field"><label htmlFor="rpm">Runs per minute per team</label><input id="rpm" className="input" type="number" min={1} value={c.maxRunsPerMinute} onChange={(e) => set('maxRunsPerMinute', Number(e.target.value))} /></div>
          <span className="label">Editor rules</span>
          <label className="check"><input type="checkbox" checked={c.customInput} onChange={(e) => set('customInput', e.target.checked)} /> Allow custom input runs</label>
          <label className="check"><input type="checkbox" checked={c.syntaxHighlighting} onChange={(e) => set('syntaxHighlighting', e.target.checked)} /> Syntax highlighting</label>
          <label className="check"><input type="checkbox" checked={c.autocomplete} onChange={(e) => set('autocomplete', e.target.checked)} /> Autocompletion</label>
          <label className="check"><input type="checkbox" checked={c.allowPaste} onChange={(e) => set('allowPaste', e.target.checked)} /> Allow paste into editor</label>
          <label className="check"><input type="checkbox" checked={c.revealHiddenVerdicts} onChange={(e) => set('revealHiddenVerdicts', e.target.checked)} /> Show per-test verdicts for hidden tests (never their data)</label>
        </fieldset>
        <div className="field" style={{ gridColumn: '1 / -1' }}>
          <label htmlFor="brief">Briefing shown to participants</label>
          <textarea id="brief" className="textarea" value={c.briefing} onChange={(e) => set('briefing', e.target.value)} />
        </div>
      </div>}
    </section>
  );
}
