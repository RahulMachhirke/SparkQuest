import { Link } from 'react-router';
import { ArrowRight, Lock } from 'lucide-react';
import { useResource } from '../lib/live';
import { useSession } from '../lib/session';
import { TopBar } from '../components/TopBar';
import { Banner, Countdown, ErrorState, Loading, RoundStatus } from '../components/ui';
import { ago, clock } from '../lib/format';

const AVAILABLE_KINDS = new Set(['code', 'quiz']); // interfaces shipped in this build

export default function Dashboard() {
  const { user } = useSession();
  const { data, error, loading, reload } = useResource<any>('/api/me/dashboard', {
    topics: (t) => t === 'round' || t === 'announcement' || t === `team:${user?.teamId}`,
    pollMs: 20000,
  });
  if (loading && !data) return <><TopBar crumb="Team" /><Loading /></>;
  if (error && !data) return <><TopBar crumb="Team" /><ErrorState error={error} onRetry={reload} /></>;
  const live = data.rounds.find((r: any) => (r.status === 'live' || r.status === 'paused') && r.entered);
  return (
    <>
      <TopBar crumb="Team" nav={[{ to: '/app', label: 'Rounds', end: true }, ...(data.leaderboardVisible ? [{ to: '/app/leaderboard', label: 'Leaderboard' }] : [])]} />
      <main className="page">
        {data.judgeMode === 'mock' && <div style={{ marginBottom: 16 }}><Banner kind="warn">Practice environment: code is checked by a simulated judge, not Judge0. Results here are not real.</Banner></div>}
        <div className="page-head">
          <span className="team-avatar" aria-hidden>{data.team.name.split(/\s+/).map((w: string) => w[0]).join('').slice(0, 2).toUpperCase()}</span>
          <div>
            <p className="eyebrow mono">{data.team.code}</p>
            <h1>{data.team.name}</h1>
            <p className="sub">{data.team.college} · {data.team.members.map((m: any) => m.name).join(', ')}</p>
          </div>
        </div>

        {live && (
          <section className="now-card" aria-label="Current round">
            <div>
              <p className="hero-live"><span className="live-dot" /> Round {live.seq} in progress</p>
              <h2>{live.title}</h2>
              <p className="muted small">{live.briefing}</p>
            </div>
            <div className="now-side">
              <Countdown status={live.status} endsAt={live.endsAt} remainingSec={live.remainingSec} />
              {AVAILABLE_KINDS.has(live.kind) ? (
                <Link className="btn accent lg" to={`/app/round/${live.key}`}>Enter round <ArrowRight /></Link>
              ) : (
                <span className="muted small">This round runs at your table.</span>
              )}
            </div>
          </section>
        )}

        <div className="dash-grid">
          <section className="panel">
            <div className="panel-head"><h2>Rounds</h2></div>
            <ol className="dash-rounds">
              {data.rounds.map((r: any) => {
                // Quiz rounds open their waiting screen once organisers mark the round ready.
                const open = r.entered && (['live', 'paused', 'ended', 'evaluating', 'under_review', 'published'].includes(r.status) || (r.kind === 'quiz' && r.status === 'ready'));
                return (
                  <li key={r.key} className={r.entered ? '' : 'not-entered'}>
                    <span className="round-no mono">{r.key === 'tiebreak' ? 'TB' : String(r.seq).padStart(2, '0')}</span>
                    <div className="grow">
                      <strong>{r.title}</strong>
                      <div className="muted xs">{r.entered ? r.briefing : ['draft', 'scheduled'].includes(r.status) ? 'Not open yet. Organisers start each round on the day.' : 'Your team is not entered in this round.'}</div>
                    </div>
                    <RoundStatus status={r.status} />
                    <span className="mono small muted dash-time">{r.status === 'live' || r.status === 'paused' ? <Countdown compact status={r.status} endsAt={r.endsAt} remainingSec={r.remainingSec} /> : r.quizMode === 'live' ? 'Hosted' : clock(r.durationSec)}</span>
                    {open && AVAILABLE_KINDS.has(r.kind) ? (
                      <Link className="btn sm" to={`/app/round/${r.key}`}>{r.status === 'live' || r.status === 'paused' ? 'Open' : r.status === 'ready' ? 'Wait here' : 'Review'}</Link>
                    ) : (
                      <span className="btn sm ghost" aria-disabled="true" style={{ visibility: r.entered && !open ? 'visible' : 'hidden' }}><Lock /> Locked</span>
                    )}
                  </li>
                );
              })}
            </ol>
          </section>
          <section className="panel">
            <div className="panel-head"><h2>Announcements</h2></div>
            {data.announcements.length === 0 ? (
              <p className="empty">No announcements yet. Messages from organisers appear here.</p>
            ) : (
              <ul className="ann-list">
                {data.announcements.map((a: any) => (
                  <li key={a.id} className={`ann ${a.severity}`}>
                    <p>{a.body}</p>
                    <span className="xs muted">{ago(a.created_at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </main>
    </>
  );
}
