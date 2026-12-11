import type { Ctx } from '../context.js';
import { audit, type Actor } from '../lib/audit.js';
import { badRequest, conflict } from '../lib/errors.js';
import { getRound, type Round } from './rounds.js';
import { recomputeTeamRound } from './scores.js';

/**
 * Pen-and-paper rounds (Round 4). Faculty mark the papers at the event; an organiser types one
 * total per team here. Marks go through the same evaluation tables and score ledger as every
 * other round, so the leaderboard, audit log and history work unchanged. No timer, no start/end:
 * enter marks, then publish.
 */

const ITEM = 'main';

function assertPaper(round: Round) {
  if (round.kind !== 'manual') throw badRequest('Marks are entered only for pen-and-paper rounds');
}

const maxMarksOf = (round: Round) => Number(round.config.maxMarks ?? 20);

export async function marksSheet(ctx: Ctx, key: string) {
  const round = await getRound(ctx.sql, key);
  assertPaper(round);
  const rows = await ctx.sql`
    select t.id, t.code, t.name, t.college, m.total, m.updated_at, u.display_name entered_by
    from teams t
    left join lateral (
      select total, updated_at, evaluator_id from manual_evaluations
      where round_id = ${round.id} and team_id = t.id and item_key = ${ITEM} and status = 'final'
      order by updated_at desc limit 1
    ) m on true
    left join users u on u.id = m.evaluator_id
    where t.status = 'verified'
    order by t.code`;
  return {
    round: { key: round.key, title: round.title, status: round.status, version: round.version },
    maxMarks: maxMarksOf(round),
    teams: rows.map((t) => ({ id: t.id, code: t.code, name: t.name, college: t.college, marks: t.total === null ? null : Number(t.total), updatedAt: t.updated_at, enteredBy: t.entered_by })),
  };
}

/** Save marks for any number of teams. Unchanged values are skipped; every change is kept in history. */
export async function saveMarks(ctx: Ctx, actor: Actor & { id: string }, key: string, entries: { teamId: string; marks: number }[]) {
  return ctx.sql.begin(async (tx) => {
    const round = await getRound(tx, key, true);
    assertPaper(round);
    if (round.status === 'published') throw conflict('Results for this round are published. Unpublish them before changing marks.');
    const max = maxMarksOf(round);
    const changes: { team: string; from: number | null; to: number }[] = [];
    for (const { teamId, marks } of entries) {
      if (!Number.isFinite(marks) || marks < 0 || marks > max) throw badRequest(`Marks must be between 0 and ${max}`);
      const value = Math.round(marks * 100) / 100;
      const [team] = await tx`select code from teams where id = ${teamId} and status = 'verified'`;
      if (!team) throw badRequest('Marks can only be entered for verified teams');
      await tx`insert into round_entries (round_id, team_id) values (${round.id}, ${teamId}) on conflict do nothing`;
      // One row per team, whoever typed it: a later entry updates it instead of being averaged in.
      const existing = await tx`select * from manual_evaluations where round_id = ${round.id} and team_id = ${teamId} and item_key = ${ITEM} order by updated_at desc for update`;
      const current = existing[0];
      if (current?.status === 'final' && Number(current.total) === value && existing.length === 1) continue;
      let row;
      if (current) {
        if (existing.length > 1) await tx`delete from manual_evaluations where id = any(${existing.slice(1).map((e) => e.id)})`;
        [row] = await tx`
          update manual_evaluations set scores = ${tx.json({ marks: value })}, total = ${value}, status = 'final', evaluator_id = ${actor.id},
            revision = revision + 1, finalised_at = coalesce(finalised_at, now()), updated_at = now()
          where id = ${current.id} returning *`;
      } else {
        [row] = await tx`
          insert into manual_evaluations (round_id, team_id, item_key, evaluator_id, scores, total, status, finalised_at)
          values (${round.id}, ${teamId}, ${ITEM}, ${actor.id}, ${tx.json({ marks: value })}, ${value}, 'final', now()) returning *`;
      }
      await tx`insert into manual_evaluation_history (evaluation_id, revision, scores, total, status, reason, changed_by)
               values (${row.id}, ${row.revision}, ${tx.json({ marks: value })}, ${value}, 'final', 'marks entered', ${actor.id})`;
      await recomputeTeamRound(ctx, tx, round, teamId, 'paper marks entered', actor.id);
      changes.push({ team: team.code, from: current?.status === 'final' ? Number(current.total) : null, to: value });
    }
    if (changes.length) {
      await audit(tx, actor, 'marks.save', 'round', key, { changes });
      await ctx.bus.publish(tx, 'staff');
      await ctx.bus.publish(tx, 'leaderboard');
    }
    return { saved: changes.length };
  });
}

/** Put the marks on the public leaderboard in one step (paper rounds have no timer to run). */
export async function publishMarks(ctx: Ctx, actor: Actor, key: string, expectedVersion: number) {
  return ctx.sql.begin(async (tx) => {
    const round = await getRound(tx, key, true);
    assertPaper(round);
    if (round.version !== expectedVersion) throw conflict('Round state changed since you loaded it. Refresh and try again.', { currentVersion: round.version });
    if (round.status === 'published') throw conflict('Already published');
    const [{ n }] = await tx`select count(*)::int n from manual_evaluations where round_id = ${round.id} and status = 'final'`;
    if (n === 0) throw badRequest('Enter marks for at least one team first');
    await tx`update rounds set status = 'published', published_at = now(), ended_at = coalesce(ended_at, now()), ends_at = null,
               version = version + 1, updated_at = now() where id = ${round.id}`;
    await audit(tx, actor, 'round.publish', 'round', key, { from: round.status, to: 'published', via: 'marks', teams: n });
    await ctx.bus.publish(tx, 'round');
    await ctx.bus.publish(tx, 'leaderboard');
  });
}
