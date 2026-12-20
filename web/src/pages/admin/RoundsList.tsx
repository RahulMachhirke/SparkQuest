import { Link } from 'react-router';
import { api, errorMessage } from '../../lib/api';
import { useResource } from '../../lib/live';
import { ErrorState, Loading, RoundStatus, useConfirm, useToast } from '../../components/ui';
import { clock } from '../../lib/format';

const KIND: Record<string, string> = { quiz: 'Quiz', code: 'Code · Judge0', blind: 'Blind coding', manual: 'Pen and paper', relay: 'Relay', sprint: 'Tie-breaker' };

export default function RoundsList() {
  const { data, error, loading, reload } = useResource<any[]>('/api/admin/rounds', { topics: (t) => t === 'round' });
  const toast = useToast();
  const confirm = useConfirm();
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;

  // Rounds not run on the website are switched off: hidden from teams and the leaderboard.
  const toggle = async (r: any) => {
    const on = !r.enabled;
    const c = await confirm({
      title: `${on ? 'Switch on' : 'Switch off'} ${r.title}?`,
      body: on ? 'Teams will see this round on their dashboard, and it gets a column on the leaderboard.' : 'Teams no longer see this round, and it leaves the leaderboard. Nothing is deleted; switch it on again at any time.',
      confirm: on ? 'Switch on' : 'Switch off',
    });
    if (!c.ok) return;
    try {
      await api.patch(`/api/admin/rounds/${r.key}`, { enabled: on, version: r.version });
      toast(`${r.title} switched ${on ? 'on' : 'off'}`, 'ok');
    } catch (e) {
      toast(errorMessage(e), 'err');
    } finally {
      void reload();
    }
  };
  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="page-head" style={{ marginBottom: 0 }}><div><h1>Rounds</h1><p className="sub">Configure, start, pause and publish each round. Rounds that don’t run on the website can be switched off.</p></div></div>
      <section className="panel">
        <table className="table">
          <thead><tr><th>#</th><th>Round</th><th>Format</th><th>Status</th><th>Duration</th><th className="num">Weight</th><th /></tr></thead>
          <tbody>
            {data!.map((r) => (
              <tr key={r.key} className={r.enabled ? '' : 'faint'}>
                <td className="mono muted">{r.key}</td>
                <td><strong>{r.title}</strong>{!r.enabled && <span className="xs muted"> · switched off</span>}</td>
                <td className="muted">{KIND[r.kind]}</td>
                <td><RoundStatus status={r.status} /></td>
                <td className="mono">{r.quizMode === 'live' ? 'Hosted' : clock(r.durationSec)}</td>
                <td className="num mono">{r.weight}</td>
                <td className="right nowrap">
                  {r.status === 'draft' && <button data-tip={r.enabled ? 'Hide this round from teams. Nothing is deleted.' : 'Show this round to teams'} className="btn sm ghost" onClick={() => toggle(r)}>{r.enabled ? 'Switch off' : 'Switch on'}</button>}{' '}
                  <Link data-tip={`Open ${r.title} to set it up, start it or end it`} className="btn sm" to={`/admin/rounds/${r.key}`}>Open</Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
