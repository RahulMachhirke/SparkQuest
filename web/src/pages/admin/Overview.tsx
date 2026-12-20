import { Link } from 'react-router';
import { useResource } from '../../lib/live';
import { Banner, Countdown, ErrorState, Loading, RoundStatus } from '../../components/ui';
import { Fold } from '../../components/Tips';
import { ago, clock } from '../../lib/format';

export default function Overview() {
  const { data, error, loading, reload } = useResource<any>('/api/admin/overview', { topics: (t) => t === 'round' || t === 'staff' || t === 'leaderboard', pollMs: 10000 });
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  const q = data.queue;
  const workerFresh = q.workers.some((w: any) => Date.now() - Date.parse(w.last_beat_at) < 15000);
  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div><h1>Event control</h1><p className="sub">Server time {new Date(data.serverNow).toLocaleTimeString()}</p></div>
      </div>
      {!data.configConfirmedAt && <Banner kind="warn">Competition settings are not confirmed. Rounds cannot start until an organiser reviews them in <Link to="/admin/settings">Settings</Link>.</Banner>}
      {data.judge.mode === 'mock' && <Banner kind="warn">Judge mode is <strong>mock</strong>. Code is not executed; verdicts are simulated for testing. Configure JUDGE0_MODE=http before the event.</Banner>}
      {!data.judge.ok && data.judge.mode !== 'mock' && <Banner kind="err">Judge0 is unreachable: {data.judge.error}. Submissions are stored and will be evaluated when it recovers.</Banner>}
      {!workerFresh && <Banner kind="err">No evaluation worker heartbeat in the last 15 seconds. Start it with <code>npm run start:worker</code>; queued submissions are safe.</Banner>}

      <section className="kpis">
        <div><span className="xs muted">Verified teams</span><strong className="num">{data.teams.verified}</strong><span className="xs muted">{data.teams.pending} awaiting verification · capacity {data.capacity}</span></div>
        <div><span className="xs muted">Teams online</span><strong className="num">{data.onlineTeams}</strong><span className="xs muted">active in the last 3 minutes</span></div>
      </section>

      <section className="panel">
        <div className="panel-head"><h2>Rounds</h2></div>
        <table className="table">
          <thead><tr><th>Round</th><th>Status</th><th>Time</th><th className="num">Entered</th><th className="num">Submitted</th><th>Configuration</th><th /></tr></thead>
          <tbody>
            {data.rounds.filter((r: any) => r.enabled).map((r: any) => (
              <tr key={r.key}>
                <td><strong>{r.title}</strong> <span className="xs muted mono">{r.key}</span></td>
                <td><RoundStatus status={r.status} /></td>
                <td className="mono">{r.status === 'live' || r.status === 'paused' ? <Countdown compact status={r.status} endsAt={r.endsAt} remainingSec={r.remainingSec} /> : r.quizMode === 'live' ? 'Hosted' : clock(r.durationSec)}</td>
                <td className="num">{r.entered}</td>
                <td className="num">{r.submitted}</td>
                <td>{r.confirmed ? <span className="status ok">Confirmed</span> : <span className="status warn">Needs review</span>}</td>
                <td className="right"><Link data-tip={`Open ${r.title} to set it up, start it or end it`} className="btn sm" to={`/admin/rounds/${r.key}`}>Manage</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <Fold key={String(q.failed > 0)} title="System status" note={`Judge ${data.judge.ok ? 'healthy' : 'unavailable'} · ${q.pending + q.processing} in queue${q.failed ? ` · ${q.failed} failed` : ''}`} open={q.failed > 0}>
        <div className="kpis in-panel">
        <div><span className="xs muted">Evaluation queue</span><strong className="num">{q.pending + q.processing}</strong><span className="xs muted">{q.processing} running · {q.failed} failed{q.oldest_open ? ` · oldest ${ago(q.oldest_open)}` : ''}</span></div>
        <div><span className="xs muted">Judge0</span><strong className={data.judge.ok ? '' : 'err-text'}>{data.judge.ok ? 'Healthy' : 'Unavailable'}</strong><span className="xs muted">{data.judge.mode}{data.judge.latencyMs != null ? ` · ${data.judge.latencyMs} ms` : ''}</span></div>
        </div>
      </Fold>
    </div>
  );
}
