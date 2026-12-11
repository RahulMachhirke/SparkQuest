import { Link } from 'react-router-dom';
import { useResource } from '../../lib/live';
import { ErrorState, Loading, RoundStatus } from '../../components/ui';
import { clock } from '../../lib/format';

const KIND: Record<string, string> = { quiz: 'Quiz', code: 'Code · Judge0', blind: 'Blind coding', manual: 'Manual evaluation', relay: 'Relay', sprint: 'Tie-breaker' };

export default function RoundsList() {
  const { data, error, loading, reload } = useResource<any[]>('/api/admin/rounds', { topics: (t) => t === 'round' });
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="page-head" style={{ marginBottom: 0 }}><div><h1>Rounds</h1><p className="sub">Configure, start, pause and publish each round.</p></div></div>
      <section className="panel">
        <table className="table">
          <thead><tr><th>#</th><th>Round</th><th>Format</th><th>Status</th><th>Duration</th><th className="num">Weight</th><th /></tr></thead>
          <tbody>
            {data!.map((r) => (
              <tr key={r.key} className={r.enabled ? '' : 'faint'}>
                <td className="mono muted">{r.key}</td>
                <td><strong>{r.title}</strong>{!r.enabled && <span className="xs muted"> · disabled</span>}</td>
                <td className="muted">{KIND[r.kind]}</td>
                <td><RoundStatus status={r.status} /></td>
                <td className="mono">{clock(r.durationSec)}</td>
                <td className="num mono">{r.weight}</td>
                <td className="right"><Link className="btn sm" to={`/admin/rounds/${r.key}`}>Open</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
