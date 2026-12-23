import type { Ctx } from '../context.js';
import type { Db, Tx } from '../lib/db.js';
import { audit, type Actor } from '../lib/audit.js';
import { badRequest, notFound } from '../lib/errors.js';
import { aggregateEvaluations, problemScore, round2, type ScoredSubmission } from '../domain/scoring.js';
import { rankTeams, tiesAffectingPlaces, type RankRow } from '../domain/ranking.js';
import { getCompetition } from './competition.js';
import { currentBoard, roundRows } from './round-board.js';
import { getRound, listRounds, mapRound, type Round } from './rounds.js';

interface Component {
  points: number;
  pending: boolean;
  sourceKind: string;
  sourceId: string | null;
  detail: Record<string, unknown>;
}

async function judgeComponents(db: Db, round: Round, teamId: string, problemFilter: string[] | null, policy: 'best' | 'latest', penalty: number) {
  const out = new Map<string, Component>();
  const problems = await db`select id, slug from problems where round_id = ${round.id} and active order by seq`;
  for (const p of problems) {
    if (problemFilter && !problemFilter.includes(p.id)) continue;
    const subs = await db`
      select id, submitted_at, status, verdict, score from submissions
      where round_id = ${round.id} and team_id = ${teamId} and problem_id = ${p.id} and kind = 'submit'
      order by submitted_at, id`;
    const scored: ScoredSubmission[] = subs.map((s) => ({ id: s.id, submittedAt: s.submitted_at, status: s.status, verdict: s.verdict, score: s.score, onTime: true }));
    const r = problemScore(scored, policy, penalty);
    const chosen = r.chosenId ? subs.find((s) => s.id === r.chosenId) : null;
    out.set(p.slug, {
      points: r.points,
      pending: r.pending,
      sourceKind: 'submission',
      sourceId: r.chosenId,
      detail: { attempts: subs.length, wrongBefore: r.wrongBefore, decisiveAt: chosen?.submitted_at?.toISOString?.() ?? null, verdict: chosen?.verdict ?? null },
    });
  }
  return out;
}

async function manualComponents(db: Db, round: Round, teamId: string, itemKeys: string[], aggregate: 'average' | 'max' | 'single', prefix = 'manual:') {
  const out = new Map<string, Component>();
  for (const item of itemKeys) {
    const evals = await db`
      select id, total from manual_evaluations
      where round_id = ${round.id} and team_id = ${teamId} and item_key = ${item} and status = 'final'
      order by finalised_at, id`;
    const drafts = await db`select 1 from manual_evaluations where round_id = ${round.id} and team_id = ${teamId} and item_key = ${item} and status = 'draft' limit 1`;
    const agg = aggregateEvaluations(evals.map((e) => Number(e.total)), aggregate);
    out.set(prefix + item, {
      points: agg ?? 0,
      pending: agg === null || drafts.length > 0,
      sourceKind: 'manual',
      sourceId: evals.map((e) => e.id).join(',') || null,
      detail: { evaluations: evals.length, aggregate },
    });
  }
  return out;
}

/** Compute every score component for one team in one round from raw records. Pure read. */
export async function computeComponents(db: Db, round: Round, teamId: string): Promise<Map<string, Component>> {
  const c = round.config;
  switch (round.kind) {
    case 'quiz': {
      const [r] = await db`select score, finalised_reason from quiz_results where round_id = ${round.id} and team_id = ${teamId}`;
      return new Map([['quiz', { points: r ? Number(r.score) : 0, pending: !r, sourceKind: r ? 'quiz_result' : 'none', sourceId: r ? `${round.id}:${teamId}` : null, detail: { reason: r?.finalised_reason ?? null } }]]);
    }
    case 'code':
      return judgeComponents(db, round, teamId, null, c.scoringPolicy, c.wrongSubmissionPenalty);
    case 'relay':
      return judgeComponents(db, round, teamId, null, c.scoringPolicy, 0);
    case 'sprint':
      if (c.evaluation === 'manual') return manualComponents(db, round, teamId, ['main'], 'average');
      return judgeComponents(db, round, teamId, null, 'best', 0);
    case 'blind': {
      const [a] = await db`select problem_id from blind_assignments where round_id = ${round.id} and team_id = ${teamId}`;
      const out = new Map<string, Component>();
      if (c.scoring !== 'rubric') {
        if (a) for (const [k, v] of await judgeComponents(db, round, teamId, [a.problem_id], 'best', 0)) out.set(k, v);
        else out.set('assignment', { points: 0, pending: true, sourceKind: 'none', sourceId: null, detail: { note: 'no assignment' } });
      }
      if (c.scoring !== 'judge') for (const [k, v] of await manualComponents(db, round, teamId, ['main'], 'average')) out.set(k, v);
      return out;
    }
    case 'manual': {
      // Default: one total per team typed into the marks table. 'rubric' scores each listing separately.
      const perListing = c.entry === 'rubric' && ((c.listings as { key: string }[] | undefined) ?? []).length > 0;
      const items = perListing ? (c.listings as { key: string }[]).map((l) => l.key) : ['main'];
      return manualComponents(db, round, teamId, items, c.aggregate);
    }
  }
}

/**
 * Deterministically recompute and store a team's round components. Serialised per
 * (round, team) with an advisory lock so concurrent evaluations cannot race; repeated calls
 * are idempotent and every change is appended to the score ledger.
 */
export async function recomputeTeamRound(ctx: Ctx, tx: Tx, round: Round, teamId: string, cause: string, actorId: string | null = null) {
  await tx`select pg_advisory_xact_lock(hashtext(${'score:' + round.id + ':' + teamId}))`;
  const comps = await computeComponents(tx, round, teamId);
  const existing = await tx`select component, points, pending from round_scores where round_id = ${round.id} and team_id = ${teamId}`;
  const prev = new Map(existing.map((e) => [e.component, e]));
  let changed = false;
  for (const [component, v] of comps) {
    const old = prev.get(component);
    prev.delete(component);
    await tx`
      insert into round_scores (round_id, team_id, component, points, pending, source_kind, source_id, detail, computed_at)
      values (${round.id}, ${teamId}, ${component}, ${v.points}, ${v.pending}, ${v.sourceKind}, ${v.sourceId}, ${tx.json(v.detail as any)}, now())
      on conflict (round_id, team_id, component) do update
      set points = excluded.points, pending = excluded.pending, source_kind = excluded.source_kind,
          source_id = excluded.source_id, detail = excluded.detail, computed_at = now()`;
    if (!old || Number(old.points) !== v.points) {
      changed = true;
      await tx`insert into score_ledger (round_id, team_id, component, old_points, new_points, cause, ref, actor_id)
               values (${round.id}, ${teamId}, ${component}, ${old ? Number(old.points) : null}, ${v.points}, ${cause}, ${v.sourceId}, ${actorId})`;
    } else if (old.pending !== v.pending) changed = true;
  }
  for (const [component, old] of prev) {
    await tx`delete from round_scores where round_id = ${round.id} and team_id = ${teamId} and component = ${component}`;
    await tx`insert into score_ledger (round_id, team_id, component, old_points, new_points, cause, actor_id)
             values (${round.id}, ${teamId}, ${component}, ${Number(old.points)}, 0, ${cause + ' (component removed)'}, ${actorId})`;
    changed = true;
  }
  if (changed) await ctx.bus.publish(tx, 'leaderboard');
  return comps;
}

export async function recomputeRound(ctx: Ctx, key: string, cause: string, actorId: string | null) {
  return ctx.sql.begin(async (tx) => {
    const round = await getRound(tx, key);
    const teams = await tx`select team_id from round_entries where round_id = ${round.id}`;
    for (const t of teams) await recomputeTeamRound(ctx, tx, round, t.team_id, cause, actorId);
    return teams.length;
  });
}

// ---------------------------------------------------------------------------
// Leaderboard
// ---------------------------------------------------------------------------

export interface LeaderboardRow extends RankRow {
  name: string;
  college: string;
  qualification: string;
  advanced: string;
  roundPending: Record<string, boolean>;
  adjustments: number;
}

export interface Leaderboard {
  generatedAt: string;
  rounds: { key: string; title: string; status: string; weight: number; included: boolean; published: boolean }[];
  rows: LeaderboardRow[];
  ties: { rank: number; teamIds: string[] }[];
  frozen: boolean;
  frozenAt: string | null;
  finalPublished: boolean;
}

/**
 * The combined leaderboard: every round, live values. For admins only (and the final results once
 * published). Teams see one round at a time: round-board.ts.
 */
export async function buildLeaderboard(db: Db, now = new Date()): Promise<Leaderboard> {
  const comp = await getCompetition(db);
  const rounds = (await listRounds(db)).filter((r) => r.enabled);
  const teams = await db`
    select t.id, t.code, t.name, t.college, t.qualification, t.advanced from teams t
    where t.status = 'verified'
      and exists (select 1 from round_entries e join rounds r on r.id = e.round_id where e.team_id = t.id)
    order by t.code`;
  const scoreRows = await db`
    select rs.team_id, r.key, sum(rs.points)::float8 pts, bool_or(rs.pending) pend
    from round_scores rs join rounds r on r.id = rs.round_id group by rs.team_id, r.key`;
  const adjRows = await db`
    select a.team_id, r.key, sum(a.points)::float8 pts from score_adjustments a join rounds r on r.id = a.round_id
    where a.voided_at is null group by a.team_id, r.key`;
  const visibleKeys = new Set(rounds.map((r) => r.key));
  const scores = new Map<string, Record<string, number>>();
  const pend = new Map<string, Record<string, boolean>>();
  const adj = new Map<string, number>();
  for (const s of scoreRows) {
    if (!visibleKeys.has(s.key)) continue;
    (scores.get(s.team_id) ?? scores.set(s.team_id, {}).get(s.team_id)!)[s.key] = round2(s.pts);
    (pend.get(s.team_id) ?? pend.set(s.team_id, {}).get(s.team_id)!)[s.key] = s.pend;
  }
  for (const a of adjRows) {
    if (!visibleKeys.has(a.key)) continue;
    const rec = scores.get(a.team_id) ?? scores.set(a.team_id, {}).get(a.team_id)!;
    rec[a.key] = round2((rec[a.key] ?? 0) + a.pts);
    adj.set(a.team_id, round2((adj.get(a.team_id) ?? 0) + a.pts));
  }
  const weights: Record<string, number> = {};
  for (const r of rounds) if (r.key !== 'tiebreak') weights[r.key] = r.config.weight;
  const tbRound = rounds.find((r) => r.key === 'tiebreak');
  const tbAt = new Map<string, number>();
  if (tbRound) {
    const rows = await db`select team_id, max((detail->>'decisiveAt')::timestamptz) at from round_scores where round_id = ${tbRound.id} group by team_id`;
    for (const r of rows) if (r.at) tbAt.set(r.team_id, new Date(r.at).getTime());
  }
  const resolutions = (await db`select ordered_team_ids, method from tie_resolutions where voided_at is null order by created_at`).map((r) => ({ orderedTeamIds: r.ordered_team_ids as string[], method: r.method as string }));
  const ranked = rankTeams(
    teams.map((t) => ({ teamId: t.id, code: t.code, roundScores: scores.get(t.id) ?? {}, pending: Object.values(pend.get(t.id) ?? {}).some(Boolean), tiebreakAt: tbAt.get(t.id) ?? null })),
    { weights, tieBreakers: comp.config.ranking.tieBreakers, resolutions, tiebreakEarliestWins: tbRound?.config.winnerRule === 'score_then_earliest_accept' },
  );
  const byId = new Map(teams.map((t) => [t.id, t]));
  const rows: LeaderboardRow[] = ranked.map((r) => {
    const t = byId.get(r.teamId)!;
    return { ...r, name: t.name, college: t.college, qualification: t.qualification, advanced: t.advanced, roundPending: pend.get(r.teamId) ?? {}, adjustments: adj.get(r.teamId) ?? 0 };
  });
  const tieGroups = new Map<number, string[]>();
  for (const r of rows) if (r.tieGroup !== null) tieGroups.set(r.tieGroup, [...(tieGroups.get(r.tieGroup) ?? []), r.teamId]);
  return {
    generatedAt: now.toISOString(),
    rounds: rounds.map((r) => ({ key: r.key, title: r.title, status: r.status, weight: r.config.weight, included: r.key !== 'tiebreak', published: r.status === 'published' })),
    rows,
    ties: [...tieGroups.values()].map((ids) => ({ rank: rows.find((r) => r.teamId === ids[0])!.rank, teamIds: ids })),
    frozen: !!comp.leaderboardFrozenAt,
    frozenAt: comp.leaderboardFrozenAt?.toISOString() ?? null,
    finalPublished: !!comp.finalResultsPublishedAt,
  };
}

export async function podiumTies(db: Db) {
  const lb = await buildLeaderboard(db);
  const comp = await getCompetition(db);
  const places = comp.config.prizes.length;
  return tiesAffectingPlaces(lb.rows, places).map((g) => ({ rank: g[0]!.rank, teams: g.map((r) => ({ teamId: r.teamId, code: r.code, name: (r as LeaderboardRow).name, total: r.total })) }));
}

/**
 * Score verification: recompute every component from raw records inside a read-only pass and
 * compare with the stored values. Returns all mismatches; does not modify anything.
 */
export async function verifyScores(db: Db) {
  const rounds = await listRounds(db);
  const mismatches: { round: string; teamId: string; component: string; stored: number | null; recomputed: number }[] = [];
  let checked = 0;
  for (const round of rounds) {
    const entries = await db`select team_id from round_entries where round_id = ${round.id}`;
    for (const e of entries) {
      const comps = await computeComponents(db, round, e.team_id);
      const stored = await db`select component, points from round_scores where round_id = ${round.id} and team_id = ${e.team_id}`;
      const sm = new Map(stored.map((s) => [s.component, Number(s.points)]));
      for (const [k, v] of comps) {
        checked++;
        if (sm.get(k) !== v.points) mismatches.push({ round: round.key, teamId: e.team_id, component: k, stored: sm.get(k) ?? null, recomputed: v.points });
        sm.delete(k);
      }
      for (const [k, v] of sm) mismatches.push({ round: round.key, teamId: e.team_id, component: k, stored: v, recomputed: 0 });
    }
  }
  const [{ pending }] = await db`select count(*)::int pending from submissions where kind = 'submit' and status in ('queued','running','infra_error')`;
  return { checked, mismatches, pendingEvaluations: pending, ok: mismatches.length === 0 && pending === 0 };
}

type AdjustmentInput = { roundKey: string; teamId: string; points: number; kind: 'correction' | 'penalty' | 'bonus' | 'manual_evaluation'; reason: string };

/**
 * Manual changes to one team's score happen one at a time, so "set to 500" always works from the
 * latest score. The round is locked first, as everywhere else, to avoid deadlocks.
 */
async function lockTeamScore(tx: Tx, roundId: string, teamId: string) {
  await tx`select 1 from rounds where id = ${roundId} for key share`;
  const [team] = await tx`select 1 from teams where id = ${teamId} for no key update`;
  if (!team) throw notFound('Team not found');
}

export const addAdjustment = (ctx: Ctx, actor: Actor, input: AdjustmentInput) =>
  ctx.sql.begin(async (tx) => {
    const round = await getRound(tx, input.roundKey);
    await lockTeamScore(tx, round.id, input.teamId);
    return insertAdjustment(ctx, tx, actor, round, input);
  });

async function insertAdjustment(ctx: Ctx, tx: Tx, actor: Actor, round: Round, input: AdjustmentInput) {
  if (!Number.isFinite(input.points) || input.points === 0) throw badRequest('Points must be a non-zero number');
  if (!input.reason || input.reason.trim().length < 5) throw badRequest('A reason of at least 5 characters is required');
  const [row] = await tx`
    insert into score_adjustments (round_id, team_id, points, kind, reason, created_by)
    values (${round.id}, ${input.teamId}, ${input.points}, ${input.kind}, ${input.reason.trim()}, ${actor.id!}) returning *`;
  await tx`insert into score_ledger (round_id, team_id, component, old_points, new_points, cause, ref, actor_id)
           values (${round.id}, ${input.teamId}, ${'adjustment'}, ${null}, ${input.points}, ${'adjustment: ' + input.reason.trim()}, ${row.id}, ${actor.id})`;
  await audit(tx, actor, 'score.adjust', 'team', input.teamId, { round: round.key, points: input.points, kind: input.kind, reason: input.reason });
  await ctx.bus.publish(tx, 'leaderboard');
  return row;
}

/** Replace a team's score in one round: records the difference as a correction. */
export async function setScore(ctx: Ctx, actor: Actor, input: { roundKey: string; teamId: string; score: number; reason: string }) {
  return ctx.sql.begin(async (tx) => {
    const { id } = await getRound(tx, input.roundKey);
    await lockTeamScore(tx, id, input.teamId);
    const rounds = await listRounds(tx);
    const round = rounds.find((r) => r.key === input.roundKey)!;
    const row = (await roundRows(tx, round, rounds)).find((r) => r.teamId === input.teamId);
    if (!row) throw badRequest('This team is not in that round');
    const points = round2(input.score - row.score);
    if (points === 0) throw badRequest(`The score is already ${row.score}`);
    return insertAdjustment(ctx, tx, actor, round, { roundKey: input.roundKey, teamId: input.teamId, points, kind: 'correction', reason: input.reason });
  });
}

export async function voidAdjustment(ctx: Ctx, actor: Actor, id: string, reason: string) {
  if (!reason || reason.trim().length < 5) throw badRequest('A reason of at least 5 characters is required');
  return ctx.sql.begin(async (tx) => {
    const [target] = await tx`select round_id, team_id from score_adjustments where id = ${id}`;
    if (!target) throw notFound('Adjustment not found or already voided');
    await lockTeamScore(tx, target.round_id, target.team_id);
    const [row] = await tx`update score_adjustments set voided_at = now(), voided_by = ${actor.id}, void_reason = ${reason} where id = ${id} and voided_at is null returning *`;
    if (!row) throw notFound('Adjustment not found or already voided');
    await tx`insert into score_ledger (round_id, team_id, component, old_points, new_points, cause, ref, actor_id)
             values (${row.round_id}, ${row.team_id}, ${'adjustment'}, ${Number(row.points)}, 0, ${'adjustment voided: ' + reason}, ${row.id}, ${actor.id})`;
    await audit(tx, actor, 'score.adjust.void', 'team', row.team_id, { id, reason });
    await ctx.bus.publish(tx, 'leaderboard');
    return row;
  });
}

export async function setFreeze(ctx: Ctx, actor: Actor, frozen: boolean) {
  return ctx.sql.begin(async (tx) => {
    if (frozen) {
      // Snapshot what participants could see at the moment of freezing.
      await tx`update competition set leaderboard_frozen_at = null, leaderboard_snapshot = null where id = 1`;
      const snap = await currentBoard(tx);
      await tx`update competition set leaderboard_frozen_at = now(), leaderboard_snapshot = ${tx.json(snap as any)} where id = 1`;
    } else {
      await tx`update competition set leaderboard_frozen_at = null, leaderboard_snapshot = null where id = 1`;
    }
    await audit(tx, actor, frozen ? 'leaderboard.freeze' : 'leaderboard.unfreeze', 'competition', '1');
    await ctx.bus.publish(tx, 'leaderboard');
  });
}

export async function publishFinalResults(ctx: Ctx, actor: Actor, publish: boolean, opts: { acknowledgeIssues?: boolean } = {}) {
  return ctx.sql.begin(async (tx) => {
    if (publish) {
      const issues: string[] = [];
      const rounds = (await listRounds(tx)).filter((r) => r.enabled);
      for (const r of rounds) {
        const [{ n }] = await tx`select count(*)::int n from round_entries where round_id = ${r.id}`;
        if (n > 0 && r.status !== 'published') issues.push(`${r.title} results are not published (status: ${r.status.replace('_', ' ')}).`);
      }
      const v = await verifyScores(tx);
      if (v.mismatches.length) issues.push(`${v.mismatches.length} score mismatch(es) found by verification.`);
      if (v.pendingEvaluations) issues.push(`${v.pendingEvaluations} submission(s) still awaiting evaluation.`);
      const ties = await podiumTies(tx);
      if (ties.length) issues.push(`Unresolved tie at rank ${ties.map((t) => t.rank).join(', ')} affects prize positions.`);
      if (issues.length && !opts.acknowledgeIssues) throw badRequest('Final results cannot be published yet', { issues });
      await tx`update competition set final_results_published_at = now() where id = 1`;
      await audit(tx, actor, 'results.publish', 'competition', '1', { acknowledgedIssues: issues });
    } else {
      await tx`update competition set final_results_published_at = null where id = 1`;
      await audit(tx, actor, 'results.unpublish', 'competition', '1');
    }
    await ctx.bus.publish(tx, 'leaderboard');
  });
}

export async function finalResults(db: Db) {
  const comp = await getCompetition(db);
  if (!comp.finalResultsPublishedAt) return null;
  const lb = await buildLeaderboard(db);
  const prizes = comp.config.prizes;
  return {
    publishedAt: comp.finalResultsPublishedAt.toISOString(),
    eventName: comp.config.eventName,
    rounds: lb.rounds.filter((r) => r.key !== 'tiebreak' || lb.rows.some((x) => 'tiebreak' in x.roundScores)),
    rows: lb.rows.map((r) => ({
      rank: r.rank,
      tied: r.tied,
      code: r.code,
      name: r.name,
      college: r.college,
      total: r.total,
      roundScores: r.roundScores,
      prize: prizes.find((p) => p.place === r.rank && !r.tied) ?? null,
    })),
  };
}

export { mapRound };
