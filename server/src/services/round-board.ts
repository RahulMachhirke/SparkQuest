import type { Db } from '../lib/db.js';
import { getCompetition } from './competition.js';
import { isLive, liveStandings } from './live-quiz.js';
import { listRounds, type Round } from './rounds.js';

/**
 * The leaderboard teams see: one round at a time. When the next round starts, its own board
 * replaces this one. Every score starts at 0; until teams score, they are listed in the order
 * they finished the previous round. The combined board (scores.ts) is for admins only.
 */
export interface BoardRow {
  teamId: string;
  code: string;
  name: string;
  college: string;
  avatar: string | null;
  rank: number;
  tied: boolean;
  /** Worked out from answers, submissions or marks. */
  earned: number;
  /** Sum of the admin's manual changes. */
  adjustment: number;
  score: number;
}
export interface RoundBoard {
  round: { key: string; seq: number; title: string; status: string } | null;
  rows: BoardRow[];
  /** Scores can still change. */
  running: boolean;
  frozen: boolean;
  frozenAt: string | null;
  generatedAt: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const isRunning = (r: Round) => r.status === 'live' || r.status === 'paused';
/** Rounds run on the site count from their start; pen-and-paper rounds from publication. */
const shownSince = (r: Round) => (r.kind === 'manual' ? (r.status === 'published' ? r.publishedAt : null) : r.startedAt);

export async function roundRows(db: Db, round: Round, rounds: Round[]): Promise<BoardRow[]> {
  const teams = await db`
    select t.id, t.code, t.name, t.college, t.avatar,
      coalesce((select sum(s.points) from round_scores s where s.round_id = ${round.id} and s.team_id = t.id), 0)::float8 earned,
      coalesce((select sum(a.points) from score_adjustments a where a.round_id = ${round.id} and a.team_id = t.id and a.voided_at is null), 0)::float8 adjustment
    from teams t join round_entries e on e.team_id = t.id and e.round_id = ${round.id}
    where t.status = 'verified' and e.status <> 'disqualified' order by t.code`;
  // The live quiz stores results when it ends; until then score the closed questions.
  const live = isLive(round) && isRunning(round) ? new Map((await liveStandings(db, round)).map((s) => [s.teamId, s.earned])) : null;

  const before = new Map<string, number>();
  if (isRunning(round)) {
    const previous = rounds.filter((r) => r.enabled && r.seq < round.seq && shownSince(r)).at(-1);
    if (previous) for (const r of await roundRows(db, previous, rounds)) before.set(r.teamId, r.rank);
  }

  const rows = teams.map((t) => {
    const earned = round2(live?.get(t.id) ?? t.earned);
    const adjustment = round2(t.adjustment);
    return { teamId: t.id as string, code: t.code as string, name: t.name as string, college: t.college as string, avatar: (t.avatar ?? null) as string | null, rank: 0, tied: false, earned, adjustment, score: round2(earned + adjustment) };
  });
  // Only teams still on 0 are held in last round's order; equal scores that were earned stay tied.
  const place = (r: BoardRow) => (r.score === 0 ? before.get(r.teamId) ?? Infinity : 0);
  const same = (a: BoardRow, b: BoardRow) => a.score === b.score && place(a) === place(b);
  rows.sort((a, b) => b.score - a.score || (same(a, b) ? 0 : place(a) - place(b)) || a.code.localeCompare(b.code));
  rows.forEach((r, i) => (r.rank = i > 0 && same(rows[i - 1]!, r) ? rows[i - 1]!.rank : i + 1));
  for (const r of rows) r.tied = rows.some((x) => x !== r && x.rank === r.rank);
  return rows;
}

/** The board of the most recently started round; ignores a freeze. */
export async function currentBoard(db: Db, now = new Date()): Promise<RoundBoard> {
  const rounds = (await listRounds(db)).filter((r) => r.enabled && r.key !== 'tiebreak');
  const round = rounds.filter(shownSince).sort((a, b) => shownSince(a)!.getTime() - shownSince(b)!.getTime()).at(-1) ?? null;
  return {
    round: round && { key: round.key, seq: round.seq, title: round.title, status: round.status },
    rows: round ? await roundRows(db, round, rounds) : [],
    running: !!round && isRunning(round),
    frozen: false,
    frozenAt: null,
    generatedAt: now.toISOString(),
  };
}

/** What teams and spectators get: the current board, or the snapshot while it is frozen. */
export async function publicBoard(db: Db, now = new Date()): Promise<RoundBoard> {
  const comp = await getCompetition(db);
  if (comp.leaderboardFrozenAt && comp.leaderboardSnapshot && 'round' in comp.leaderboardSnapshot) {
    return { ...comp.leaderboardSnapshot, frozen: true, frozenAt: comp.leaderboardFrozenAt.toISOString() };
  }
  return currentBoard(db, now);
}
