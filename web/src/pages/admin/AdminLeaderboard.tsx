import { useState } from 'react';
import { Download, Lock, ShieldCheck, Unlock } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { useResource } from '../../lib/live';
import { Banner, ErrorState, Loading, useConfirm, useToast } from '../../components/ui';
import { LeaderboardTable } from '../../components/LeaderboardTable';
import { dateTime, time } from '../../lib/format';

export default function AdminLeaderboard() {
  const toast = useToast();
  const confirm = useConfirm();
  const { data: lb, error, loading, reload } = useResource<any>('/api/admin/leaderboard', { topics: (t) => t === 'scores' || t === 'staff' || t === 'round', pollMs: 15000 });
  const [check, setCheck] = useState<any>(null);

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
      <section className="panel"><LeaderboardTable lb={lb} staff /></section>
    </div>
  );
}
