import { useState } from 'react';
import { Trophy } from 'lucide-react';
import { useResource } from '../lib/live';
import { TopBar } from '../components/TopBar';
import { Banner, ErrorState, Loading } from '../components/ui';
import { LeaderboardTable } from '../components/LeaderboardTable';
import { time } from '../lib/format';

/** Live standings. Search and the top-three podium come from the original app's live leaderboard. */
export default function LeaderboardPage() {
  const { data, error, loading, reload } = useResource<any>('/api/leaderboard', { topics: (t) => t === 'leaderboard', pollMs: 30000 });
  const [filter, setFilter] = useState('');
  return (
    <>
      <TopBar crumb="Leaderboard" nav={[{ to: '/app', label: 'Rounds', end: true }, { to: '/app/leaderboard', label: 'Leaderboard' }]} />
      <main className="page">
        <div className="page-head"><div><h1>Leaderboard</h1><p className="sub">Only rounds whose results organisers have published are counted here. Updates live.</p></div></div>
        {loading && !data ? <Loading /> : error && !data ? <ErrorState error={error} onRetry={reload} /> : (
          <div className="stack">
            {data.frozen && <Banner kind="info">Standings are frozen as of {time(data.frozenAt)}. Final results are announced by organisers.</Banner>}
            <Podium rows={data.rows} />
            <div className="panel">
              {data.rows.length > 3 && (
                <div className="panel-head">
                  <input className="input sm" style={{ maxWidth: 300 }} placeholder="Search by team, code or college" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Search the leaderboard" />
                </div>
              )}
              <LeaderboardTable lb={data} filter={filter} />
            </div>
          </div>
        )}
      </main>
    </>
  );
}

function Podium({ rows }: { rows: any[] }) {
  const top = rows.filter((r) => r.rank <= 3 && Number(r.total) > 0).slice(0, 3);
  if (!top.length) return null;
  return (
    <ol className="podium" aria-label="Top three">
      {top.map((r) => (
        <li key={r.teamId} className={`podium-card place-${Math.min(r.rank, 3)}`}>
          <span className="podium-rank"><Trophy /> {r.tied ? `=${r.rank}` : r.rank}</span>
          <strong>{r.name}</strong>
          <span className="xs muted"><span className="mono">{r.code}</span> · {r.college}</span>
          <span className="podium-total num">{r.total}</span>
        </li>
      ))}
    </ol>
  );
}
