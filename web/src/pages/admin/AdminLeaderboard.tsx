import { useState } from 'react';
import { Download, Lock, ShieldCheck, Unlock } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { useResource } from '../../lib/live';
import { useSession } from '../../lib/session';
import { Banner, Dialog, ErrorState, Loading, useConfirm, useToast } from '../../components/ui';
import { LeaderboardTable } from '../../components/LeaderboardTable';
import { MoreMenu } from '../../components/Tips';
import { dateTime, time } from '../../lib/format';

export default function AdminLeaderboard() {
  const toast = useToast();
  const confirm = useConfirm();
  const { data: lb, error, loading, reload } = useResource<any>('/api/admin/leaderboard', { topics: (t) => t === 'leaderboard' || t === 'quiz' || t === 'round', pollMs: 15000 });
  const [check, setCheck] = useState<any>(null);
  const [filter, setFilter] = useState('');
  const [adjusting, setAdjusting] = useState<any>(null);
  const [tab, setTab] = useState<string | null>(null);
  const { user } = useSession();
  const canAdjust = user?.role === 'admin';

  if (loading && !lb) return <Loading />;
  if (error && !lb) return <ErrorState error={error} onRetry={reload} />;

  const freeze = async () => {
    const next = !lb.frozen;
    const c = await confirm({
      title: next ? 'Freeze the participant leaderboard?' : 'Unfreeze the leaderboard?',
      body: next ? 'Participants and the projector keep seeing the current standings. Scoring continues; organisers still see live values.' : 'Participants and the projector will see live published standings again.',
      confirm: next ? 'Freeze' : 'Unfreeze',
    });
    if (!c.ok) return;
    try {
      await api.post('/api/admin/leaderboard/freeze', { frozen: next });
      toast(next ? 'Leaderboard frozen' : 'Leaderboard unfrozen', 'ok');
      void reload();
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };
  const verify = async () => {
    try {
      setCheck(await api.post('/api/admin/scores/verify', {}));
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };

  const rounds = lb.rounds.filter((r: any) => r.key !== 'tiebreak');
  // Open on the round being played (or played last); the combined table is one click away.
  const shown = tab ?? [...rounds].reverse().find((r: any) => r.status !== 'draft' && r.status !== 'scheduled')?.key ?? 'all';
  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="page-head" style={{ marginBottom: 0, alignItems: 'center' }}>
        <div>
          <h1>Leaderboard</h1>
          <p className="sub">Teams see only the current round. The combined table is for admins. Updated {time(lb.generatedAt)}.</p>
        </div>
        <span className="spacer" />
        <div className="row">
          <button data-tip={lb.frozen ? 'Show teams the live standings again' : 'Teams keep seeing the standings as they are now, while scoring goes on'} className={`btn ${lb.frozen ? 'accent' : ''}`} onClick={freeze}>{lb.frozen ? <><Unlock /> Unfreeze</> : <><Lock /> Freeze</>}</button>
          <MoreMenu>
            <button data-tip="Work out every score again and report any that do not match" className="btn" onClick={verify}><ShieldCheck /> Verify scores</button>
            <a data-tip="Download the combined leaderboard as a spreadsheet" className="btn" href="/api/admin/export/leaderboard.csv"><Download /> Download CSV</a>
          </MoreMenu>
        </div>
      </div>
      {lb.frozen && <Banner kind="info">Frozen since {dateTime(lb.frozenAt)}. Participants and the projector see the snapshot from that moment.</Banner>}
      {check && (
        <Banner kind={check.ok ? 'ok' : 'warn'}>
          Checked {check.checked} stored score components against a full recomputation: {check.mismatches.length} mismatch{check.mismatches.length === 1 ? '' : 'es'}, {check.pendingEvaluations} evaluation{check.pendingEvaluations === 1 ? '' : 's'} pending.
          {check.mismatches.length > 0 && <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{check.mismatches.slice(0, 10).map((m: any, i: number) => <li key={i} className="mono xs">{m.round} · {m.teamId.slice(0, 8)} · {m.component}: stored {m.stored ?? '—'} vs {m.recomputed}</li>)}</ul>}
        </Banner>
      )}
      {lb.ties.length > 0 && <Banner kind="warn">{lb.ties.length} unresolved tie{lb.ties.length === 1 ? '' : 's'} at rank{lb.ties.length === 1 ? '' : 's'} {lb.ties.map((t: any) => t.rank).join(', ')}. Ties are never broken by registration order.</Banner>}
      <div className="row" role="group" aria-label="Leaderboard" style={{ flexWrap: 'wrap' }}>
        {rounds.map((r: any) => <button data-tip={`See and edit the scores of ${r.title}`} key={r.key} className={`btn ${shown === r.key ? 'primary' : ''}`} aria-pressed={shown === r.key} onClick={() => setTab(r.key)}>Round {r.key.slice(1)} · {r.title}</button>)}
        <button data-tip="All rounds added together. Only admins can see this." className={`btn ${shown === 'all' ? 'primary' : ''}`} aria-pressed={shown === 'all'} onClick={() => setTab('all')}><Lock /> Combined</button>
      </div>
      <section className="panel">
        <div className="panel-head">
          <input className="input sm" style={{ maxWidth: 300 }} placeholder="Search by team, code or college" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Search the leaderboard" />
          <span className="xs muted">{shown === 'all' ? 'All rounds added together, for admins only. Change scores from a round’s own table.' : 'Every manual change needs a reason and is logged.'}</span>
        </div>
        {shown === 'all' ? <LeaderboardTable lb={lb} staff filter={filter} /> : <RoundTable key={shown} roundKey={shown} filter={filter} onEdit={canAdjust ? setAdjusting : undefined} />}
      </section>
      {adjusting && <ScoreDialog row={adjusting} round={rounds.find((r: any) => r.key === shown)} onClose={() => setAdjusting(null)} onDone={() => { setAdjusting(null); void reload(); }} />}
    </div>
  );
}

function RoundTable({ roundKey, filter, onEdit }: { roundKey: string; filter: string; onEdit?: (row: any) => void }) {
  const { data, error, reload } = useResource<any>(`/api/admin/leaderboard/${roundKey}`, { topics: (t) => t === 'leaderboard' || t === 'quiz' || t === 'round', pollMs: 10000 });
  if (!data) return error ? <ErrorState error={error} onRetry={reload} /> : <Loading />;
  const q = filter.trim().toLowerCase();
  const rows = data.rows.filter((r: any) => !q || `${r.code} ${r.name} ${r.college}`.toLowerCase().includes(q));
  if (!data.rows.length) return <p className="empty">No teams are in this round yet. They are entered when you mark it ready.</p>;
  return (
    <div className="table-wrap">
      <table className="table lb">
        <thead><tr><th className="num" style={{ width: 56 }}>Rank</th><th>Team</th><th className="num">Calculated</th><th className="num">Manual change</th><th className="num">Score</th>{onEdit && <th />}</tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={6} className="empty">No team matches “{filter}”.</td></tr>}
          {rows.map((r: any) => (
            <tr key={r.teamId}>
              <td className="num mono">{r.tied ? `=${r.rank}` : r.rank}</td>
              <td><div className="row"><span className="mono xs muted">{r.code}</span> <strong>{r.name}</strong></div><div className="xs muted">{r.college}</div></td>
              <td className="num mono">{r.earned}</td>
              <td className="num mono">{r.adjustment ? signed(r.adjustment) : <span className="faint">—</span>}</td>
              <td className="num mono"><strong>{r.score}</strong></td>
              {onEdit && <td className="right"><button data-tip="Add, subtract or replace this team’s points" className="btn sm" onClick={() => onEdit(r)}>Edit score</button></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

/**
 * Manual score entry for one team in one round: type a new score, or add and subtract points.
 * Both are stored as a separate change on top of the calculated score, with a reason, so they
 * can be undone and never overwrite the team's answers.
 */
function ScoreDialog({ row, round, onClose, onDone }: { row: any; round: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [mode, setMode] = useState<'add' | 'subtract' | 'set'>('add');
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const history = useResource<any>(`/api/admin/scores/team/${row.teamId}`);
  const n = Number(value);
  const valid = value.trim() !== '' && Number.isFinite(n) && n >= 0;
  const result = Math.round((mode === 'set' ? n : row.score + (mode === 'add' ? n : -n)) * 100) / 100;
  const save = async () => {
    setBusy(true);
    try {
      if (mode === 'set') await api.post('/api/admin/scores/set', { roundKey: round.key, teamId: row.teamId, score: n, reason });
      else await api.post('/api/admin/scores/adjust', { roundKey: round.key, teamId: row.teamId, points: mode === 'add' ? n : -n, kind: mode === 'add' ? 'bonus' : 'penalty', reason });
      toast(`${row.name}: score is now ${result}`, 'ok');
      onDone();
    } catch (e) {
      toast(errorMessage(e), 'err');
    } finally {
      setBusy(false);
    }
  };
  const undo = async (a: any) => {
    const c = await confirm({ title: `Undo ${signed(Number(a.points))} for ${row.name}?`, body: 'The change stops counting. It stays in the history with your reason.', confirm: 'Undo change', danger: true, requireReason: true });
    if (!c.ok) return;
    try {
      await api.post(`/api/admin/scores/adjust/${a.id}/void`, { reason: c.reason });
      toast('Change undone', 'ok');
      onDone();
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };
  const active = (history.data?.adjustments ?? []).filter((a: any) => !a.voided_at && a.round_key === round.key);
  const ready = valid && reason.trim().length >= 5 && result !== row.score;
  return (
    <Dialog title={`Edit score · ${row.name}`} onClose={onClose} footer={<><button data-tip="Close without changing the score" className="btn" onClick={onClose}>Cancel</button><button data-tip={ready ? 'Save the new score. It is logged and can be undone.' : 'Enter points and a reason first'} className="btn primary" disabled={busy || !ready} onClick={save}>Save score</button></>}>
      <div className="stack" style={{ gap: 14 }}>
        <p className="small muted"><span className="mono">{row.code}</span> · {round.title} · current score <strong className="mono">{row.score}</strong></p>
        <div className="row" role="group" aria-label="Kind of change">
          {([['add', 'Add points'], ['subtract', 'Subtract points'], ['set', 'Replace score']] as const).map(([k, l]) => <button data-tip={{ add: 'Give this team extra points', subtract: 'Take points away from this team', set: 'Type the exact score this team should have' }[k]} key={k} className={`btn sm ${mode === k ? 'primary' : ''}`} aria-pressed={mode === k} onClick={() => setMode(k)}>{l}</button>)}
        </div>
        <div className="field">
          <label htmlFor="score-value">{mode === 'set' ? 'New score' : 'Points'}</label>
          <input id="score-value" className="input mono" style={{ width: 160 }} type="number" min={0} value={value} onChange={(e) => setValue(e.target.value)} />
          <span className="hint">{valid ? `${row.score} → ${result}` : ' '}</span>
        </div>
        <div className="field">
          <label htmlFor="score-reason">Reason (at least 5 characters, kept in the log)</label>
          <input id="score-reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Internet failed during question 12" />
        </div>
        {active.length > 0 && (
          <div className="field">
            <span className="label">Manual changes in this round</span>
            <ul className="stack" style={{ listStyle: 'none', margin: 0, padding: 0, gap: 6 }}>
              {active.map((a: any) => (
                <li key={a.id} className="row small">
                  <strong className="mono">{signed(Number(a.points))}</strong>
                  <span className="grow muted">{a.reason} · {a.by_name}</span>
                  <button data-tip="Cancel this manual change" className="btn sm ghost" onClick={() => undo(a)}>Undo</button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Dialog>
  );
}
