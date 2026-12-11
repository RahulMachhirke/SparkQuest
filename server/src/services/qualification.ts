import type { Ctx } from '../context.js';
import { audit, type Actor } from '../lib/audit.js';
import { badRequest } from '../lib/errors.js';
import { rankTeams, selectTopN } from '../domain/ranking.js';
import { getCompetition } from './competition.js';
import { listRounds } from './rounds.js';

/**
 * Preview progression after Round 3 (top N advance to Rounds 4 and 5). Never applied
 * automatically: an admin reviews the list (including ties at the cut-off) and confirms.
 */
export async function qualificationPreview(ctx: Ctx, topN?: number) {
  const comp = await getCompetition(ctx.sql);
  const n = topN ?? comp.config.qualification.advanceTopN;
  const rounds = await listRounds(ctx.sql);
  const keys = rounds.filter((r) => ['r1', 'r2', 'r3'].includes(r.key) && r.enabled).map((r) => r.key);
  const weights = Object.fromEntries(rounds.filter((r) => keys.includes(r.key)).map((r) => [r.key, r.config.weight]));
  const teams = await ctx.sql`select id, code, name, college, qualification, advanced from teams where status = 'verified' order by code`;
  const scores = await ctx.sql`
    select rs.team_id, r.key, sum(rs.points)::float8 pts, bool_or(rs.pending) pend from round_scores rs join rounds r on r.id = rs.round_id
    where r.key in ${ctx.sql(keys)} group by rs.team_id, r.key`;
  const adj = await ctx.sql`
    select a.team_id, r.key, sum(a.points)::float8 pts from score_adjustments a join rounds r on r.id = a.round_id
    where a.voided_at is null and r.key in ${ctx.sql(keys)} group by a.team_id, r.key`;
  const map = new Map<string, Record<string, number>>();
  for (const s of [...scores, ...adj]) {
    const rec = map.get(s.team_id) ?? map.set(s.team_id, {}).get(s.team_id)!;
    rec[s.key] = (rec[s.key] ?? 0) + s.pts;
  }
  const pending = new Set(scores.filter((s) => s.pend).map((s) => s.team_id));
  const ranked = rankTeams(teams.map((t) => ({ teamId: t.id, code: t.code, roundScores: map.get(t.id) ?? {}, pending: pending.has(t.id) })), { weights, tieBreakers: [], resolutions: [] });
  const sel = selectTopN(ranked, n);
  const byId = new Map(teams.map((t) => [t.id, t]));
  const roundStatus = rounds.filter((r) => keys.includes(r.key)).map((r) => ({ key: r.key, title: r.title, status: r.status }));
  return {
    stage: 'advance',
    method: comp.config.qualification.method,
    topN: n,
    rounds: roundStatus,
    rows: ranked.map((r) => ({ teamId: r.teamId, code: r.code, name: byId.get(r.teamId)!.name, total: r.total, rank: r.rank, tied: r.tied, pending: r.pending, selected: sel.selected.includes(r.teamId), current: byId.get(r.teamId)!.advanced })),
    selected: sel.selected,
    boundaryTie: sel.boundaryTie?.map((r) => r.teamId) ?? null,
    pendingEvaluations: ranked.some((r) => r.pending),
  };
}

export async function applyQualification(ctx: Ctx, actor: Actor, selectedTeamIds: string[], note: string) {
  if (!note || note.trim().length < 5) throw badRequest('Record a confirmation note');
  const comp = await getCompetition(ctx.sql);
  if (comp.config.qualification.method !== 'after_round3') throw badRequest('Set "Top N advance after Round 3" in settings first');
  return ctx.sql.begin(async (tx) => {
    const teams = await tx`select id from teams where status = 'verified'`;
    const ids = new Set(selectedTeamIds);
    for (const t of teams) {
      await tx`update teams set advanced = ${ids.has(t.id) ? 'advanced' : 'eliminated'} where id = ${t.id}`;
    }
    await audit(tx, actor, 'qualification.apply.advance', 'competition', '1', { selected: selectedTeamIds, note });
    await ctx.bus.publish(tx, 'leaderboard');
    await ctx.bus.publish(tx, 'round');
    return { selected: ids.size, eliminated: teams.length - ids.size };
  });
}
