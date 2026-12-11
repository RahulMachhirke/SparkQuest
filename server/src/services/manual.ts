import type { Ctx } from '../context.js';
import { audit, type Actor } from '../lib/audit.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { rubricTotal } from '../domain/scoring.js';
import { getRound, type Round } from './rounds.js';
import { recomputeTeamRound } from './scores.js';

/** Rubric and item list for a manually evaluated round component. */
export function rubricFor(round: Round): { rubric: { key: string; label: string; max: number }[]; items: { key: string; title: string }[] } {
  const c = round.config;
  if (round.kind === 'manual') {
    const listings = (c.listings as { key: string; title: string }[]) ?? [];
    return { rubric: c.rubric, items: listings.length ? listings.map((l) => ({ key: l.key, title: l.title })) : [{ key: 'main', title: 'Answer sheet' }] };
  }
  if (round.kind === 'blind' || round.kind === 'sprint') return { rubric: c.rubric, items: [{ key: 'main', title: round.kind === 'blind' ? 'Blind coding answer' : 'Sprint solution' }] };
  throw badRequest('This round is not manually evaluated');
}

async function canEvaluate(ctx: Ctx, actor: Actor, round: Round, teamId: string) {
  if (actor.role === 'admin' || actor.role === 'organiser') return;
  if (actor.role !== 'evaluator') throw forbidden();
  const assigned = await ctx.sql`select 1 from evaluator_assignments where round_id = ${round.id} and evaluator_id = ${actor.id}`;
  if (!assigned.length) return; // no assignments configured for this evaluator: may evaluate any team
  const mine = await ctx.sql`select 1 from evaluator_assignments where round_id = ${round.id} and evaluator_id = ${actor.id} and team_id = ${teamId}`;
  if (!mine.length) throw forbidden('This team is assigned to another evaluator');
}

export async function evaluationQueue(ctx: Ctx, actor: Actor, key: string) {
  const round = await getRound(ctx.sql, key);
  const { rubric, items } = rubricFor(round);
  const teams = await ctx.sql`
    select t.id, t.code, t.name from round_entries e join teams t on t.id = e.team_id
    where e.round_id = ${round.id} and e.status <> 'disqualified' order by t.code`;
  const assignments = await ctx.sql`select team_id, evaluator_id from evaluator_assignments where round_id = ${round.id}`;
  const evals = await ctx.sql`
    select m.team_id, m.item_key, m.evaluator_id, m.status, m.total, u.display_name evaluator
    from manual_evaluations m join users u on u.id = m.evaluator_id where m.round_id = ${round.id}`;
  const mineOnly = actor.role === 'evaluator' && assignments.some((a) => a.evaluator_id === actor.id);
  return {
    round: { key: round.key, title: round.title, status: round.status, kind: round.kind },
    rubric,
    items,
    maxTotal: rubric.reduce((s, c) => s + c.max, 0),
    teams: teams
      .filter((t) => !mineOnly || assignments.some((a) => a.team_id === t.id && a.evaluator_id === actor.id))
      .map((t) => ({
        ...t,
        evaluators: assignments.filter((a) => a.team_id === t.id).map((a) => a.evaluator_id),
        evaluations: evals.filter((e) => e.team_id === t.id).map((e) => ({ itemKey: e.item_key, evaluatorId: e.evaluator_id, evaluator: e.evaluator, status: e.status, total: actor.role === 'evaluator' && e.evaluator_id !== actor.id ? null : e.total })),
      })),
  };
}

export async function evaluationDetail(ctx: Ctx, actor: Actor, key: string, teamId: string) {
  const round = await getRound(ctx.sql, key);
  await canEvaluate(ctx, actor, round, teamId);
  const { rubric, items } = rubricFor(round);
  const [team] = await ctx.sql`select id, code, name from teams where id = ${teamId}`;
  if (!team) throw notFound('Team not found');
  const mine = await ctx.sql`select * from manual_evaluations where round_id = ${round.id} and team_id = ${teamId} and evaluator_id = ${actor.id}`;
  const others = actor.role === 'evaluator' ? [] : await ctx.sql`
    select m.*, u.display_name evaluator from manual_evaluations m join users u on u.id = m.evaluator_id
    where m.round_id = ${round.id} and m.team_id = ${teamId} and m.evaluator_id <> ${actor.id}`;
  // Typed answers (blind / sprint without execution) are shown to evaluators.
  const typed = await ctx.sql`
    select s.id, s.language, s.source, s.submitted_at, s.verdict, s.score, p.title from submissions s join problems p on p.id = s.problem_id
    where s.round_id = ${round.id} and s.team_id = ${teamId} and s.kind = 'submit' and s.status <> 'invalidated' order by s.submitted_at desc limit 5`;
  const [assignment] = round.kind === 'blind' ? await ctx.sql`select a.language, p.title, u.display_name participant from blind_assignments a join problems p on p.id = a.problem_id left join users u on u.id = a.participant_id where a.round_id = ${round.id} and a.team_id = ${teamId}` : [null];
  const history = await ctx.sql`
    select h.*, u.display_name by_name from manual_evaluation_history h join manual_evaluations m on m.id = h.evaluation_id
    join users u on u.id = h.changed_by where m.round_id = ${round.id} and m.team_id = ${teamId} order by h.changed_at desc limit 50`;
  return {
    round: { key: round.key, title: round.title, status: round.status, kind: round.kind },
    team,
    rubric,
    items,
    listings: round.kind === 'manual' ? round.config.listings : [],
    mine: mine.map(evalView),
    others: others.map((o) => ({ ...evalView(o), evaluator: o.evaluator })),
    typedSubmissions: typed,
    assignment: assignment ?? null,
    history: actor.role === 'evaluator' ? history.filter((h) => h.changed_by === actor.id) : history,
  };
}

const evalView = (m: any) => ({ id: m.id, itemKey: m.item_key, scores: m.scores, total: m.total, comments: m.comments, status: m.status, revision: m.revision, finalisedAt: m.finalised_at, updatedAt: m.updated_at });

/**
 * Save draft marks or finalise them. Changing a finalised evaluation creates a new revision and
 * requires a correction reason; every revision is kept in manual_evaluation_history.
 */
export async function saveEvaluation(ctx: Ctx, actor: Actor & { id: string }, key: string, teamId: string, input: { itemKey: string; scores: Record<string, number>; comments?: string; finalise: boolean; reason?: string }) {
  return ctx.sql.begin(async (tx) => {
    const round = await getRound(tx, key);
    await canEvaluate(ctx, actor, round, teamId);
    const { rubric, items } = rubricFor(round);
    if (!items.some((i) => i.key === input.itemKey)) throw badRequest('Unknown evaluation item');
    if (round.status === 'published') throw conflict('Results for this round are published. Unpublish before changing marks.');
    if (['draft', 'scheduled', 'ready'].includes(round.status)) throw conflict('The round has not started yet');
    const [entry] = await tx`select 1 from round_entries where round_id = ${round.id} and team_id = ${teamId}`;
    if (!entry) throw notFound('Team is not entered in this round');
    let total: number;
    try {
      total = rubricTotal(rubric, input.scores);
    } catch (e: any) {
      throw badRequest(e.message);
    }
    const clean = Object.fromEntries(rubric.map((c) => [c.key, Number(input.scores[c.key] ?? 0)]));
    const [existing] = await tx`select * from manual_evaluations where round_id = ${round.id} and team_id = ${teamId} and item_key = ${input.itemKey} and evaluator_id = ${actor.id} for update`;
    if (existing?.status === 'final' && (!input.reason || input.reason.trim().length < 5)) throw badRequest('Changing finalised marks requires a correction reason');
    const status = input.finalise || existing?.status === 'final' ? 'final' : 'draft';
    let row;
    if (existing) {
      [row] = await tx`
        update manual_evaluations set scores = ${tx.json(clean)}, total = ${total}, comments = ${input.comments ?? existing.comments}, status = ${status},
          revision = revision + 1, finalised_at = case when ${status} = 'final' then coalesce(finalised_at, now()) else null end, updated_at = now()
        where id = ${existing.id} returning *`;
    } else {
      [row] = await tx`
        insert into manual_evaluations (round_id, team_id, item_key, evaluator_id, scores, total, comments, status, finalised_at)
        values (${round.id}, ${teamId}, ${input.itemKey}, ${actor.id}, ${tx.json(clean)}, ${total}, ${input.comments ?? null}, ${status}, ${status === 'final' ? tx`now()` : null})
        returning *`;
    }
    await tx`insert into manual_evaluation_history (evaluation_id, revision, scores, total, status, reason, changed_by)
             values (${row.id}, ${row.revision}, ${tx.json(clean)}, ${total}, ${status}, ${input.reason ?? null}, ${actor.id})`;
    if (existing?.status === 'final' || status === 'final') {
      await audit(tx, actor, existing?.status === 'final' ? 'evaluation.correct' : 'evaluation.finalise', 'team', teamId, { round: key, item: input.itemKey, total, previousTotal: existing?.total ?? null, reason: input.reason ?? null });
    }
    await recomputeTeamRound(ctx, tx, round, teamId, `manual evaluation ${status}`, actor.id);
    await ctx.bus.publish(tx, 'staff');
    return evalView(row);
  });
}

export async function setEvaluatorAssignments(ctx: Ctx, actor: Actor, key: string, pairs: { teamId: string; evaluatorId: string }[]) {
  return ctx.sql.begin(async (tx) => {
    const round = await getRound(tx, key);
    await tx`delete from evaluator_assignments where round_id = ${round.id}`;
    for (const p of pairs) {
      const [u] = await tx`select role from users where id = ${p.evaluatorId}`;
      if (!u || !['evaluator', 'organiser', 'admin'].includes(u.role)) throw badRequest('Assignee must be staff');
      await tx`insert into evaluator_assignments (round_id, team_id, evaluator_id) values (${round.id}, ${p.teamId}, ${p.evaluatorId}) on conflict do nothing`;
    }
    await audit(tx, actor, 'evaluation.assign', 'round', key, { count: pairs.length });
  });
}
