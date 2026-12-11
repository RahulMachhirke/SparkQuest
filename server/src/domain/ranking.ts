/**
 * Leaderboard ranking. Ties are never broken by database order: teams that remain equal
 * after the configured criteria share a rank and are flagged as tied. Display order inside an
 * unresolved tie is by team code purely for stable rendering.
 */
export interface RankInput {
  teamId: string;
  code: string;
  roundScores: Record<string, number>; // round key -> points
  pending: boolean;
  /** Time (ms) of the decisive Algorithm Sprint submission, when the earliest-accept rule applies. */
  tiebreakAt?: number | null;
}

export interface RankRow extends RankInput {
  total: number;
  rank: number;
  tied: boolean;
  tieGroup: number | null;
  resolvedBy: string | null;
}

export interface RankOptions {
  weights: Record<string, number>; // round key -> weight (rounds absent are excluded from total)
  tieBreakers: string[]; // 'round:<key>' | 'tiebreak_round'
  tieBreakRoundKey?: string; // default 'tiebreak'
  /** Organiser-confirmed orderings of tied groups (team ids, best first). */
  resolutions: { orderedTeamIds: string[]; method: string }[];
  /** Among equal sprint scores, the earlier decisive submission wins. */
  tiebreakEarliestWins?: boolean;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function computeTotal(scores: Record<string, number>, weights: Record<string, number>) {
  let t = 0;
  for (const [k, w] of Object.entries(weights)) t += (scores[k] ?? 0) * w;
  return r2(t);
}

function criterionValue(row: RankInput, criterion: string, tbKey: string): number | null {
  if (criterion === 'tiebreak_round') return tbKey in row.roundScores ? row.roundScores[tbKey]! : null;
  if (criterion.startsWith('round:')) return row.roundScores[criterion.slice(6)] ?? 0;
  return null;
}

export function rankTeams(inputs: RankInput[], opts: RankOptions): RankRow[] {
  const tbKey = opts.tieBreakRoundKey ?? 'tiebreak';
  const rows = inputs.map((i) => ({ ...i, total: computeTotal(i.roundScores, opts.weights) }));

  // Compare using total then configured criteria. 0 => still tied.
  const cmp = (a: (typeof rows)[number], b: (typeof rows)[number]): { d: number; by: string | null } => {
    if (a.total !== b.total) return { d: b.total - a.total, by: null };
    for (const c of opts.tieBreakers) {
      const va = criterionValue(a, c, tbKey);
      const vb = criterionValue(b, c, tbKey);
      if (va === null || vb === null) continue; // criterion not applicable to both
      if (va !== vb) return { d: vb - va, by: c };
      if (c === 'tiebreak_round' && opts.tiebreakEarliestWins && va > 0 && a.tiebreakAt && b.tiebreakAt && a.tiebreakAt !== b.tiebreakAt) {
        return { d: a.tiebreakAt - b.tiebreakAt, by: 'tiebreak_round:earliest' };
      }
    }
    // Explicit organiser resolution containing both teams.
    for (const res of opts.resolutions) {
      const ia = res.orderedTeamIds.indexOf(a.teamId);
      const ib = res.orderedTeamIds.indexOf(b.teamId);
      if (ia >= 0 && ib >= 0 && ia !== ib) return { d: ia - ib, by: `resolution:${res.method}` };
    }
    return { d: 0, by: null };
  };

  const sorted = [...rows].sort((a, b) => cmp(a, b).d || a.code.localeCompare(b.code));
  const out: RankRow[] = [];
  let group = 0;
  for (let i = 0; i < sorted.length; i++) {
    const row = sorted[i]!;
    const prev = out[i - 1];
    const vsPrev = prev ? cmp(prev, row) : null;
    let rank: number;
    let tieGroup: number | null = null;
    if (prev && vsPrev && vsPrev.d === 0) {
      rank = prev.rank;
      if (prev.tieGroup === null) {
        group++;
        prev.tieGroup = group;
        prev.tied = true;
      }
      tieGroup = prev.tieGroup;
    } else {
      rank = i + 1;
    }
    // resolvedBy: the reason this team is separated from the previous team with equal total.
    const resolvedBy = prev && prev.total === row.total && vsPrev && vsPrev.d !== 0 ? vsPrev.by : null;
    out.push({ ...row, rank, tied: tieGroup !== null, tieGroup, resolvedBy });
  }
  return out;
}

/** Groups of tied teams whose shared rank falls within the top `places` positions. */
export function tiesAffectingPlaces(rows: RankRow[], places: number): RankRow[][] {
  const groups = new Map<number, RankRow[]>();
  for (const r of rows) if (r.tieGroup !== null && r.rank <= places) groups.set(r.tieGroup, [...(groups.get(r.tieGroup) ?? []), r]);
  return [...groups.values()];
}

/** Pick the top N teams for qualification / progression; reports ties straddling the cut-off. */
export function selectTopN(rows: RankRow[], n: number): { selected: string[]; boundaryTie: RankRow[] | null } {
  const selected = rows.filter((r) => r.rank <= n);
  if (selected.length <= n) {
    return { selected: selected.map((r) => r.teamId), boundaryTie: null };
  }
  // Tie group crossing the boundary: include ranks strictly better, report the straddling group.
  const boundaryRank = rows[n - 1]!.rank;
  const clear = rows.filter((r) => r.rank < boundaryRank).map((r) => r.teamId);
  return { selected: clear, boundaryTie: rows.filter((r) => r.rank === boundaryRank) };
}
