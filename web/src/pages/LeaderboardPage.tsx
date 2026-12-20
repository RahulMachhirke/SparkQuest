import { useState } from 'react';
import { Trophy } from 'lucide-react';
import { useResource } from '../lib/live';
import { useSession } from '../lib/session';
import { TopBar } from '../components/TopBar';
import { Banner, ErrorState, Loading } from '../components/ui';
import { time } from '../lib/format';

/** The current round's standings. The next round's board takes its place when that round starts. */
export default function LeaderboardPage() {
  const { user } = useSession();
  const { data, error, loading, reload } = useResource<any>('/api/leaderboard', { topics: (t) => t === 'leaderboard' || t === 'quiz' || t === 'round', pollMs: 15000 });
  const [filter, setFilter] = useState('');
  const q = filter.trim().toLowerCase();
  const rows = (data?.rows ?? []).filter((r: any) => !q || `${r.code} ${r.name} ${r.college}`.toLowerCase().includes(q));
  return (
    <>
      <TopBar crumb="Leaderboard" nav={[{ to: '/app', label: 'Rounds', end: true }, { to: '/app/leaderboard', label: 'Leaderboard' }]} />
      <main className="page">
        <div className="page-head">
          <div>
            <h1>{data?.round ? `Round ${data.round.seq} leaderboard` : 'Leaderboard'}</h1>
            <p className="sub">{data?.round ? `${data.round.title} points only. ${data.running ? 'Updates live.' : 'This round has ended.'}` : 'Each round has its own leaderboard.'}</p>
          </div>
        </div>
        {loading && !data ? <Loading /> : error && !data ? <ErrorState error={error} onRetry={reload} /> : !data.round ? (
          <div className="panel"><p className="empty">The leaderboard appears here when the first round starts.</p></div>
        ) : (
          <div className="stack">
            {data.frozen && <Banner kind="info">Standings are frozen as of {time(data.frozenAt)}. Final results are announced by organisers.</Banner>}
            <Podium rows={data.rows} />
            <div className="panel">
              {data.rows.length > 3 && (
                <div className="panel-head">
                  <input className="input sm" style={{ maxWidth: 300 }} placeholder="Search by team, code or college" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Search the leaderboard" />
                </div>
              )}
              <div className="table-wrap">
                <table className="table lb">
                  <thead><tr><th className="num" style={{ width: 56 }}>Rank</th><th>Team</th><th className="num">Points</th></tr></thead>
                  <tbody>
                    {rows.length === 0 && <tr><td colSpan={3} className="empty">No team matches “{filter}”.</td></tr>}
                    {rows.map((r: any) => (
                      <tr key={r.teamId} className={r.teamId === user?.teamId ? 'lb-me' : ''}>
                        <td className="num mono">{r.tied ? `=${r.rank}` : r.rank}</td>
                        <td>
                          <div className="row"><span className="mono xs muted">{r.code}</span> <strong>{r.name}</strong>{r.teamId === user?.teamId && <span className="chip accent">You</span>}</div>
                          <div className="xs muted">{r.college}</div>
                        </td>
                        <td className="num mono"><strong>{r.score}</strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </main>
    </>
  );
}

function Podium({ rows }: { rows: any[] }) {
  const top = rows.filter((r) => r.rank <= 3 && r.score > 0).slice(0, 3);
  if (!top.length) return null;
  return (
    <ol className="podium" aria-label="Top three">
      {top.map((r) => (
        <li key={r.teamId} className={`podium-card place-${r.rank}`}>
          <span className="podium-rank"><Trophy /> {r.tied ? `=${r.rank}` : r.rank}</span>
          <strong>{r.name}</strong>
          <span className="xs muted"><span className="mono">{r.code}</span> · {r.college}</span>
          <span className="podium-total num">{r.score}</span>
        </li>
      ))}
    </ol>
  );
}
