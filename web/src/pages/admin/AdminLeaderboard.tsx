import { useState } from 'react';
import { Download, Lock, Minus, Plus, ShieldCheck, Unlock } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { useResource } from '../../lib/live';
import { useSession } from '../../lib/session';
import { Banner, Dialog, ErrorState, Loading, useConfirm, useToast } from '../../components/ui';
import { LeaderboardTable } from '../../components/LeaderboardTable';
import { dateTime, time } from '../../lib/format';

export default function AdminLeaderboard() {
  const toast = useToast();
  const confirm = useConfirm();
  const { data: lb, error, loading, reload } = useResource<any>('/api/admin/leaderboard', { topics: (t) => t === 'scores' || t === 'staff' || t === 'round', pollMs: 15000 });
  const [check, setCheck] = useState<any>(null);
  const [filter, setFilter] = useState('');
  const [adjusting, setAdjusting] = useState<any>(null);
  const { user } = useSession();
  const canAdjust = user?.role === 'admin' || user?.role === 'organiser';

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

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="page-head" style={{ marginBottom: 0, alignItems: 'center' }}>
        <div>
          <h1>Leaderboard</h1>
          <p className="sub">Live organiser view of every round, published or not. Updated {time(lb.generatedAt)}.</p>
        </div>
        <span className="spacer" />
        <div className="row">
          <button className="btn" onClick={verify}><ShieldCheck /> Verify scores</button>
          <a className="btn" href="/api/admin/export/leaderboard.csv"><Download /> CSV</a>
          <button className={`btn ${lb.frozen ? 'accent' : ''}`} onClick={freeze}>{lb.frozen ? <><Unlock /> Unfreeze</> : <><Lock /> Freeze</>}</button>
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
      <section className="panel">
        <div className="panel-head">
          <input className="input sm" style={{ maxWidth: 300 }} placeholder="Search by team, code or college" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Search the leaderboard" />
          <span className="xs muted">{canAdjust ? 'Adjust adds an audited bonus, penalty or correction to one round.' : ''}</span>
        </div>
        <LeaderboardTable lb={lb} staff filter={filter} onAdjust={canAdjust ? setAdjusting : undefined} />
      </section>
      {adjusting && <AdjustDialog row={adjusting} rounds={lb.rounds} onClose={() => setAdjusting(null)} onDone={() => { setAdjusting(null); void reload(); }} />}
    </div>
  );
}

/**
 * Score adjuster (from the original app's Quick Adjust): bonus, penalty or correction for one
 * team in one round. Every adjustment needs a reason, is written to the score ledger and the
 * audit log, and can be voided later instead of being edited.
 */
function AdjustDialog({ row, rounds, onClose, onDone }: { row: any; rounds: any[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const scored = rounds.filter((r: any) => r.key !== 'tiebreak' && r.status !== 'draft');
  const [roundKey, setRoundKey] = useState(scored[0]?.key ?? rounds[0]?.key ?? 'r1');
  const [points, setPoints] = useState(0);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const history = useResource<any>(`/api/admin/scores/team/${row.teamId}`);
  const kind = points > 0 ? 'bonus' : 'penalty';
  const save = async () => {
    setBusy(true);
    try {
      await api.post('/api/admin/scores/adjust', { roundKey, teamId: row.teamId, points, kind, reason });
      toast(`${row.name}: ${points > 0 ? '+' : ''}${points} in ${roundKey.toUpperCase()}`, 'ok');
      onDone();
    } catch (e) {
      toast(errorMessage(e), 'err');
    } finally {
      setBusy(false);
    }
  };
  const voidIt = async (a: any) => {
    const c = await confirm({ title: `Void ${Number(a.points) > 0 ? '+' : ''}${Number(a.points)} for ${row.name}?`, body: 'The adjustment stops counting. It stays in the history with your reason.', confirm: 'Void adjustment', danger: true, requireReason: true });
    if (!c.ok) return;
    try {
      await api.post(`/api/admin/scores/adjust/${a.id}/void`, { reason: c.reason });
      toast('Adjustment voided', 'ok');
      onDone();
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };
  const live = (history.data?.adjustments ?? []).filter((a: any) => !a.voided_at);
  return (
    <Dialog title={`Adjust score · ${row.name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || points === 0 || reason.trim().length < 5} onClick={save}>Apply {points > 0 ? `+${points}` : points || ''}</button></>}>
      <div className="stack" style={{ gap: 14 }}>
        <p className="small muted"><span className="mono">{row.code}</span> · current total <strong className="mono">{row.total}</strong></p>
        <div className="field">
          <label htmlFor="adj-round">Round</label>
          <select id="adj-round" className="select" value={roundKey} onChange={(e) => setRoundKey(e.target.value)}>
            {rounds.filter((r: any) => r.key !== 'tiebreak').map((r: any) => <option key={r.key} value={r.key}>{r.key.toUpperCase()} · {r.title}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="adj-pts">Points (negative for a penalty)</label>
          <div className="row">
            {[-10, -5].map((d) => <button key={d} className="btn sm" aria-label={`Subtract ${Math.abs(d)}`} onClick={() => setPoints((p) => p + d)}><Minus /> {Math.abs(d)}</button>)}
            <input id="adj-pts" className="input mono" style={{ width: 110, textAlign: 'center' }} type="number" min={-1000} max={1000} value={points} onChange={(e) => setPoints(Number(e.target.value))} />
            {[5, 10].map((d) => <button key={d} className="btn sm" aria-label={`Add ${d}`} onClick={() => setPoints((p) => p + d)}><Plus /> {d}</button>)}
          </div>
          <span className="hint">{points ? `Recorded as a ${kind}. ` : ''}Use the same scale as the round’s own points (each question or problem shows its value).</span>
        </div>
        <div className="field">
          <label htmlFor="adj-reason">Reason (required, shown in the audit log)</label>
          <input id="adj-reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Verified disconnection during Q12" />
        </div>
        {live.length > 0 && (
          <div className="field">
            <span className="label">Active adjustments</span>
            <ul className="stack" style={{ listStyle: 'none', margin: 0, padding: 0, gap: 6 }}>
              {live.map((a: any) => (
                <li key={a.id} className="row small">
                  <span className="mono">{a.round_key.toUpperCase()}</span>
                  <strong className="mono">{Number(a.points) > 0 ? '+' : ''}{Number(a.points)}</strong>
                  <span className="grow muted">{a.reason} · {a.by_name}</span>
                  <button className="btn sm ghost" onClick={() => voidIt(a)}>Void</button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Dialog>
  );
}
