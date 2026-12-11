import type { Ctx } from '../context.js';
import type { Db, Tx } from '../lib/db.js';
import { audit, type Actor } from '../lib/audit.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { markQuiz, type QuizQuestionKey } from '../domain/scoring.js';
import { assertAccepting, getEntry, getRound, requireParticipantAccess, timerOf, roundPublicView, type Round } from './rounds.js';
import { recomputeTeamRound } from './scores.js';
import { createHash } from 'node:crypto';

/** Participant-safe question shape: never contains `correct` or `explanation`. */
function publicQuestion(q: any) {
  return {
    id: q.id,
    seq: q.seq,
    type: q.type,
    category: q.category,
    prompt: q.prompt,
    code: q.code,
    codeLanguage: q.code_language,
    options: q.options as string[],
    marks: q.marks,
    negativeMarks: q.negative_marks,
  };
}

function seededOrder<T extends { id: string }>(items: T[], seed: string): T[] {
  const key = (id: string) => createHash('sha256').update(seed + id).digest('hex');
  return [...items].sort((a, b) => key(a.id).localeCompare(key(b.id)));
}

export async function getQuizForTeam(ctx: Ctx, key: string, teamId: string) {
  const { round, entry } = await requireParticipantAccess(ctx.sql, key, teamId);
  if (round.kind !== 'quiz') throw badRequest('Not a quiz round');
  if (entry.status === 'eligible' && round.status === 'live') {
    await ctx.sql`update round_entries set status = 'started', started_at = coalesce(started_at, ${ctx.clock.now()}) where round_id = ${round.id} and team_id = ${teamId} and status = 'eligible'`;
  }
  let questions = await ctx.sql`select * from questions where round_id = ${round.id} and active order by seq`;
  if (round.config.shuffleQuestions) questions = seededOrder(questions as any, teamId) as any;
  const answers = await ctx.sql`select question_id, selected, marked_review, updated_at from quiz_answers where round_id = ${round.id} and team_id = ${teamId}`;
  const [result] = await ctx.sql`select * from quiz_results where round_id = ${round.id} and team_id = ${teamId}`;
  const finalised = !!result;
  const showScore = finalised && (round.config.showScoreAfterSubmit || round.status === 'published');
  return {
    round: roundPublicView(round, ctx.clock.now(), entry.extraSec),
    rules: { negativeMarking: round.config.negativeMarking, multiPartial: round.config.multiPartial, allowReview: round.config.allowReview },
    questions: questions.map(publicQuestion),
    answers: Object.fromEntries(answers.map((a) => [a.question_id, { selected: a.selected, markedReview: a.marked_review, updatedAt: a.updated_at }])),
    finalised,
    finalisedAt: result?.finalised_at ?? null,
    finalisedReason: result?.finalised_reason ?? null,
    score: showScore ? { score: result.score, correct: result.correct_count, wrong: result.wrong_count, unanswered: result.unanswered_count } : null,
  };
}

export async function saveAnswer(ctx: Ctx, key: string, teamId: string, userId: string, questionId: string, selected: number[], markedReview: boolean) {
  return ctx.sql.begin(async (tx) => {
    const { round, entry } = await requireParticipantAccess(tx, key, teamId);
    if (round.kind !== 'quiz') throw badRequest('Not a quiz round');
    assertAccepting(ctx, round, entry);
    const [done] = await tx`select 1 from quiz_results where round_id = ${round.id} and team_id = ${teamId}`;
    if (done) throw conflict('Your answers have already been submitted.');
    const [q] = await tx`select type, options from questions where id = ${questionId} and round_id = ${round.id} and active`;
    if (!q) throw notFound('Question not found');
    const n = (q.options as string[]).length;
    const clean = [...new Set(selected)].sort((a, b) => a - b);
    if (clean.some((i) => !Number.isInteger(i) || i < 0 || i >= n)) throw badRequest('Invalid option');
    if (q.type === 'single' && clean.length > 1) throw badRequest('This question accepts one option');
    const now = ctx.clock.now();
    await tx`
      insert into quiz_answers (round_id, team_id, question_id, selected, marked_review, updated_at, updated_by)
      values (${round.id}, ${teamId}, ${questionId}, ${tx.json(clean)}, ${markedReview}, ${now}, ${userId})
      on conflict (round_id, team_id, question_id)
      do update set selected = excluded.selected, marked_review = excluded.marked_review, updated_at = excluded.updated_at, updated_by = excluded.updated_by`;
    await tx`update round_entries set status = 'started', started_at = coalesce(started_at, ${now}) where round_id = ${round.id} and team_id = ${teamId} and status = 'eligible'`;
    return { savedAt: now.toISOString() };
  });
}

/**
 * Finalise one team's attempt. Idempotent: a second call returns the existing result.
 * Runs inside the caller's transaction when given one.
 */
export async function finaliseQuiz(ctx: Ctx, tx: Tx, round: Round, teamId: string, reason: 'submitted' | 'expired' | 'organiser', actor: Actor) {
  await tx`select pg_advisory_xact_lock(hashtext(${'quiz:' + round.id + ':' + teamId}))`;
  const [existing] = await tx`select * from quiz_results where round_id = ${round.id} and team_id = ${teamId}`;
  if (existing) return { alreadyFinalised: true, result: existing };
  const questions = await tx`select id, type, correct, marks, negative_marks from questions where round_id = ${round.id} and active order by seq`;
  const answers = await tx`select question_id, selected from quiz_answers where round_id = ${round.id} and team_id = ${teamId}`;
  const keys: QuizQuestionKey[] = questions.map((q) => ({ id: q.id, type: q.type, correct: q.correct, marks: Number(q.marks), negativeMarks: Number(q.negative_marks) }));
  const marked = markQuiz(keys, new Map(answers.map((a) => [a.question_id, a.selected as number[]])), {
    negativeMarking: round.config.negativeMarking,
    multiPartial: round.config.multiPartial,
  });
  const now = ctx.clock.now();
  const [result] = await tx`
    insert into quiz_results (round_id, team_id, score, correct_count, wrong_count, unanswered_count, breakdown, finalised_reason, finalised_at)
    values (${round.id}, ${teamId}, ${marked.score}, ${marked.correct}, ${marked.wrong}, ${marked.unanswered}, ${tx.json(marked.breakdown as any)}, ${reason}, ${now})
    returning *`;
  await tx`update round_entries set status = 'finalised', submitted_at = coalesce(submitted_at, ${now}), finalised_at = ${now} where round_id = ${round.id} and team_id = ${teamId}`;
  await audit(tx, actor, 'quiz.finalise', 'team', teamId, { round: round.key, reason, score: marked.score });
  await recomputeTeamRound(ctx, tx, round, teamId, `quiz ${reason}`, actor.id);
  await ctx.bus.publish(tx, `team:${teamId}`);
  return { alreadyFinalised: false, result };
}

export async function submitQuiz(ctx: Ctx, key: string, teamId: string, actor: Actor) {
  return ctx.sql.begin(async (tx) => {
    const { round, entry } = await requireParticipantAccess(tx, key, teamId);
    if (round.kind !== 'quiz') throw badRequest('Not a quiz round');
    const [done] = await tx`select 1 from quiz_results where round_id = ${round.id} and team_id = ${teamId}`;
    if (done) return { alreadyFinalised: true };
    assertAccepting(ctx, round, entry);
    const r = await finaliseQuiz(ctx, tx, round, teamId, 'submitted', actor);
    return { alreadyFinalised: r.alreadyFinalised };
  });
}

/** Called when a quiz round ends: every entered team that has not submitted is finalised with the answers saved so far. */
export async function finaliseAllOnEnd(ctx: Ctx, tx: Tx, round: Round, actor: Actor) {
  const pending = await tx`
    select e.team_id from round_entries e
    where e.round_id = ${round.id} and e.status <> 'disqualified'
      and not exists (select 1 from quiz_results r where r.round_id = e.round_id and r.team_id = e.team_id)`;
  for (const p of pending) await finaliseQuiz(ctx, tx, round, p.team_id, 'expired', actor);
  return pending.length;
}

/** Staff view of a quiz including answer keys. */
export async function adminQuestions(db: Db, key: string) {
  const round = await getRound(db, key);
  const rows = await db`select * from questions where round_id = ${round.id} order by seq`;
  return rows.map((q) => ({ ...publicQuestion(q), correct: q.correct, explanation: q.explanation, active: q.active }));
}

export { timerOf, getEntry };
