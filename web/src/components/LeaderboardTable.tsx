export function LeaderboardTable({ lb, staff }: { lb: any; staff?: boolean }) {
  if (!lb.rows.length) return <p className="empty">No teams have scores yet.</p>;
  const rounds = lb.rounds as any[];
  return (
    <div className="table-wrap">
      <table className="table lb">
        <thead>
          <tr>
            <th className="num" style={{ width: 56 }}>Rank</th>
            <th>Team</th>
            {rounds.map((r) => (
              <th key={r.key} className="num" title={r.title}>{r.key === 'tiebreak' ? 'TB' : r.key.toUpperCase()}{staff && !r.published && r.status !== 'draft' ? '*' : ''}</th>
            ))}
            <th className="num">Total</th>
          </tr>
        </thead>
        <tbody>
          {lb.rows.map((r: any) => (
            <tr key={r.teamId}>
              <td className="num mono">{r.tied ? `=${r.rank}` : r.rank}</td>
              <td>
                <div className="row"><span className="mono xs muted">{r.code}</span> <strong>{r.name}</strong></div>
                <div className="xs muted">{r.college}{r.tied ? ' · tied' : ''}{r.pending ? ' · evaluation pending' : ''}{r.resolvedBy ? ` · separated by ${r.resolvedBy.replace('round:', 'round ').replace('tiebreak_round', 'Algorithm Sprint')}` : ''}</div>
              </td>
              {rounds.map((rd) => (
                <td key={rd.key} className="num mono">
                  {r.roundScores[rd.key] ?? <span className="faint">—</span>}
                  {r.roundPending?.[rd.key] && <span className="faint" title="Evaluation pending">*</span>}
                </td>
              ))}
              <td className="num mono"><strong>{r.total}</strong></td>
            </tr>
          ))}
        </tbody>
      </table>
      {staff && <p className="xs muted" style={{ padding: '8px 12px' }}>* Round not yet published, or evaluation pending. Participants only see published rounds.</p>}
    </div>
  );
}
