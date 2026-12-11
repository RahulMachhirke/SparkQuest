import { useResource } from '../lib/live';
import { TopBar } from '../components/TopBar';
import { Banner, ErrorState, Loading } from '../components/ui';
import { LeaderboardTable } from '../components/LeaderboardTable';
import { time } from '../lib/format';

export default function LeaderboardPage() {
  const { data, error, loading, reload } = useResource<any>('/api/leaderboard', { topics: (t) => t === 'leaderboard', pollMs: 30000 });
  return (
    <>
      <TopBar crumb="Leaderboard" nav={[{ to: '/app', label: 'Rounds', end: true }, { to: '/app/leaderboard', label: 'Leaderboard' }]} />
      <main className="page">
        <div className="page-head"><div><h1>Leaderboard</h1><p className="sub">Only rounds whose results organisers have published are counted here.</p></div></div>
        {loading && !data ? <Loading /> : error && !data ? <ErrorState error={error} onRetry={reload} /> : (
          <div className="stack">
            {data.frozen && <Banner kind="info">Standings are frozen as of {time(data.frozenAt)}. Final results are announced by organisers.</Banner>}
            <div className="panel"><LeaderboardTable lb={data} /></div>
          </div>
        )}
      </main>
    </>
  );
}
