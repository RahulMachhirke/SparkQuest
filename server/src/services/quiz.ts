import type { Ctx } from '../context.js';
import type { Db, Tx } from '../lib/db.js';
import { audit, SYSTEM_ACTOR, type Actor } from '../lib/audit.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { markQuiz, markRapid, type QuizQuestionKey, type RapidAnswer, type RapidQuestionKey } from '../domain/scoring.js';
import { assertAccepting, getEntry, getRound, requireParticipantAccess, timerOf, roundPublicView, type Round } from './rounds.js';
import { isLive, liveForTeam, markLiveAttempt } from './live-quiz.js';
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
    timeLimitSec: q.time_limit_sec,
  };
}

const isRapid = (round: Round) => round.config.mode === 'rapid';

/** Network allowance after a rapid-fire question's timer runs out before an answer is refused. */
export const RAPID_GRACE_MS = 1500;

function seededOrder<T extends { id: string }>(items: T[], seed: string): T[] {
  const key = (id: string) => createHash('sha256').update(seed + id).digest('hex');
  return [...items].sort((a, b) => key(a.id).localeCompare(key(b.id)));
}

export async function getQuizForTeam(ctx: Ctx, key: string, teamId: string) {
  const { round, entry } = await requireParticipantAccess(ctx.sql, key, teamId);
  if (round.kind !== 'quiz') throw badRequest('Not a quiz round');
  if (isLive(round)) return liveForTeam(ctx, key, teamId);
  if (isRapid(round)) return getRapidForTeam(ctx, key, teamId);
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
    if (round.config.mode !== 'exam') throw badRequest('Answers in this round are locked one question at a time');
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
  let marked: { score: number; correct: number; wrong: number; unanswered: number; breakdown: unknown; maxStreak?: number; timeTakenMs?: number };
  if (isLive(round)) {
    marked = await markLiveAttempt(tx, round, teamId);
  } else if (isRapid(round)) {
    marked = await markRapidAttempt(tx, round, teamId);
  } else {
    const questions = await tx`select id, type, correct, marks, negative_marks from questions where round_id = ${round.id} and active order by seq`;
    const answers = await tx`select question_id, selected from quiz_answers where round_id = ${round.id} and team_id = ${teamId}`;
    const keys: QuizQuestionKey[] = questions.map((q) => ({ id: q.id, type: q.type, correct: q.correct, marks: Number(q.marks), negativeMarks: Number(q.negative_marks) }));
    marked = markQuiz(keys, new Map(answers.map((a) => [a.question_id, a.selected as number[]])), {
      negativeMarking: round.config.negativeMarking,
      multiPartial: round.config.multiPartial,
    });
  }
  const now = ctx.clock.now();
  const [result] = await tx`
    insert into quiz_results (round_id, team_id, score, correct_count, wrong_count, unanswered_count, breakdown, finalised_reason, finalised_at, time_taken_ms, max_streak)
    values (${round.id}, ${teamId}, ${marked.score}, ${marked.correct}, ${marked.wrong}, ${marked.unanswered}, ${tx.json(marked.breakdown as any)}, ${reason}, ${now},
            ${marked.timeTakenMs ?? null}, ${marked.maxStreak ?? null})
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
    if (isLive(round)) throw badRequest('The live quiz ends for everyone together');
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

// ---------------------------------------------------------------------------
// Rapid fire: one question at a time, timed per question, scored on the server
// ---------------------------------------------------------------------------

/** Questions in the order this team sees them (seeded shuffle when configured). */
async function rapidQuestions(db: Db, round: Round, teamId: string) {
  let qs = await db`select * from questions where round_id = ${round.id} and active order by seq`;
  if (round.config.shuffleQuestions) qs = seededOrder(qs as any, teamId) as any;
  return qs as any[];
}

/** Score everything the team has locked so far, in the order they were served. */
async function markRapidAttempt(db: Db, round: Round, teamId: string) {
  const qs = await rapidQuestions(db, round, teamId);
  const rows = await db`select question_id, selected, served_at, answered_at, locked from quiz_answers where round_id = ${round.id} and team_id = ${teamId}`;
  const byId = new Map(rows.map((r) => [r.question_id, r]));
  const served = qs
    .filter((q) => byId.get(q.id)?.served_at)
    .sort((a, b) => new Date(byId.get(a.id)!.served_at).getTime() - new Date(byId.get(b.id)!.served_at).getTime());
  const keys: RapidQuestionKey[] = [...served, ...qs.filter((q) => !byId.get(q.id)?.served_at)].map((q) => ({
    id: q.id, type: q.type, correct: q.correct, marks: Number(q.marks), negativeMarks: Number(q.negative_marks), timeLimitSec: q.time_limit_sec,
  }));
  const answers = new Map<string, RapidAnswer>();
  for (const r of rows) {
    if (!r.locked) continue;
    answers.set(r.question_id, {
      selected: r.selected as number[],
      elapsedMs: r.answered_at ? new Date(r.answered_at).getTime() - new Date(r.served_at).getTime() : null,
    });
  }
  return markRapid(keys, answers, { negativeMarking: round.config.negativeMarking, streakBonusPct: round.config.streakBonusPct });
}

const rapidLock = (tx: Tx, round: Round, teamId: string) => tx`select pg_advisory_xact_lock(hashtext(${'quiz:' + round.id + ':' + teamId}))`;

/**
 * Current state of a team's rapid-fire attempt. While the round is live this also serves the
 * next question (recording when it was shown) and locks a served question whose time ran out.
 * The answer key is never included; a question's correct options appear only in `answerRapid`'s
 * reply after the team has locked that question.
 */
export async function getRapidForTeam(ctx: Ctx, key: string, teamId: string) {
  return ctx.sql.begin(async (tx) => {
    const { round, entry } = await requireParticipantAccess(tx, key, teamId);
    await rapidLock(tx, round, teamId);
    const now = ctx.clock.now();
    const qs = await rapidQuestions(tx, round, teamId);
    let [result] = await tx`select * from quiz_results where round_id = ${round.id} and team_id = ${teamId}`;
    let current: any = null;
    const accepting = !result && round.status === 'live' && (() => { try { assertAccepting(ctx, round, entry); return true; } catch { return false; } })();
    if (accepting) {
      if (entry.status === 'eligible') {
        await tx`update round_entries set status = 'started', started_at = coalesce(started_at, ${now}) where round_id = ${round.id} and team_id = ${teamId} and status = 'eligible'`;
      }
      const rows = await tx`select question_id, served_at, locked from quiz_answers where round_id = ${round.id} and team_id = ${teamId}`;
      const byId = new Map(rows.map((r) => [r.question_id, r]));
      // A served question whose time (plus grace) has passed is locked as timed out.
      for (const q of qs) {
        const r = byId.get(q.id);
        if (r?.served_at && !r.locked && now.getTime() > new Date(r.served_at).getTime() + q.time_limit_sec * 1000 + RAPID_GRACE_MS) {
          await tx`update quiz_answers set locked = true, answered_at = null, updated_at = ${now} where round_id = ${round.id} and team_id = ${teamId} and question_id = ${q.id}`;
          r.locked = true;
        }
      }
      let q = qs.find((x) => byId.get(x.id)?.served_at && !byId.get(x.id)!.locked);
      if (!q) {
        q = qs.find((x) => !byId.get(x.id));
        if (q) {
          await tx`insert into quiz_answers (round_id, team_id, question_id, selected, served_at, updated_at)
                   values (${round.id}, ${teamId}, ${q.id}, '[]'::jsonb, ${now}, ${now})`;
          byId.set(q.id, { question_id: q.id, served_at: now, locked: false } as any);
        }
      }
      if (q) {
        const servedAt = new Date(byId.get(q.id)!.served_at);
        current = { ...publicQuestion(q), index: qs.indexOf(q), servedAt: servedAt.toISOString(), deadline: new Date(servedAt.getTime() + q.time_limit_sec * 1000).toISOString() };
      } else {
        // Every question is locked: the attempt is complete.
        result = (await finaliseQuiz(ctx, tx, round, teamId, 'submitted', SYSTEM_ACTOR)).result;
      }
    }
    const marked = await markRapidAttempt(tx, round, teamId);
    const locked = await tx`select count(*)::int n from quiz_answers where round_id = ${round.id} and team_id = ${teamId} and locked`;
    const showScore = round.config.revealAfterAnswer || (!!result && (round.config.showScoreAfterSubmit || round.status === 'published'));
    return {
      mode: 'rapid' as const,
      round: roundPublicView(round, now, entry.extraSec),
      rules: { negativeMarking: round.config.negativeMarking, streakBonusPct: round.config.streakBonusPct, revealAfterAnswer: round.config.revealAfterAnswer, graceMs: RAPID_GRACE_MS },
      total: qs.length,
      answered: locked[0]!.n,
      current,
      finalised: !!result,
      finalisedReason: result?.finalised_reason ?? null,
      progress: showScore ? { score: marked.score, correct: marked.correct, streak: marked.streak, maxStreak: marked.maxStreak, timeTakenMs: marked.timeTakenMs } : null,
    };
  });
}

/** Lock the answer for the question currently shown to the team, and reveal how it scored. */
export async function answerRapid(ctx: Ctx, key: string, teamId: string, userId: string, questionId: string, selected: number[]) {
  return ctx.sql.begin(async (tx) => {
    const { round, entry } = await requireParticipantAccess(tx, key, teamId);
    if (round.kind !== 'quiz' || !isRapid(round)) throw badRequest('Not a rapid fire round');
    await rapidLock(tx, round, teamId);
    assertAccepting(ctx, round, entry);
    const [done] = await tx`select 1 from quiz_results where round_id = ${round.id} and team_id = ${teamId}`;
    if (done) throw conflict('Your round is already complete.');
    const [q] = await tx`select * from questions where id = ${questionId} and round_id = ${round.id} and active`;
    if (!q) throw notFound('Question not found');
    const [a] = await tx`select served_at, locked from quiz_answers where round_id = ${round.id} and team_id = ${teamId} and question_id = ${questionId}`;
    if (!a?.served_at) throw conflict('This question has not been shown to your team yet.');
    if (a.locked) throw conflict('This question is already locked.');
    const n = (q.options as string[]).length;
    const clean = [...new Set(selected)].sort((x, y) => x - y);
    if (clean.some((i) => !Number.isInteger(i) || i < 0 || i >= n)) throw badRequest('Invalid option');
    if (q.type === 'single' && clean.length > 1) throw badRequest('This question accepts one option');
    const now = ctx.clock.now();
    const elapsed = now.getTime() - new Date(a.served_at).getTime();
    const inTime = elapsed <= q.time_limit_sec * 1000 + RAPID_GRACE_MS && clean.length > 0;
    await tx`update quiz_answers set selected = ${tx.json(clean)}, locked = true, answered_at = ${inTime ? now : null}, updated_at = ${now}, updated_by = ${userId}
             where round_id = ${round.id} and team_id = ${teamId} and question_id = ${questionId}`;
    const marked = await markRapidAttempt(tx, round, teamId);
    const mark = (marked.breakdown as Record<string, any>)[questionId];
    const [{ remaining }] = await tx`
      select count(*)::int remaining from questions q where q.round_id = ${round.id} and q.active
        and not exists (select 1 from quiz_answers a where a.round_id = q.round_id and a.team_id = ${teamId} and a.question_id = q.id and a.locked)`;
    let finalised = false;
    if (remaining === 0) {
      await finaliseQuiz(ctx, tx, round, teamId, 'submitted', { id: userId, role: 'participant' });
      finalised = true;
    }
    const reveal = round.config.revealAfterAnswer;
    return {
      questionId,
      timedOut: !inTime && clean.length > 0,
      outcome: reveal ? mark.outcome : null,
      points: reveal ? mark.points : null,
      speedPoints: reveal ? mark.speedPoints : null,
      streakBonus: reveal ? mark.streakBonus : null,
      correct: reveal ? (q.correct as number[]) : null,
      explanation: reveal ? q.explanation ?? null : null,
      progress: reveal ? { score: marked.score, correct: marked.correct, streak: marked.streak, maxStreak: marked.maxStreak, timeTakenMs: marked.timeTakenMs } : null,
      finalised,
    };
  });
}

/** Staff view of every team's rapid-fire progress (lobby and live monitoring). */
export async function rapidProgress(ctx: Ctx, key: string) {
  const round = await getRound(ctx.sql, key);
  if (round.kind !== 'quiz') throw badRequest('Not a quiz round');
  const [{ total }] = await ctx.sql`select count(*)::int total from questions where round_id = ${round.id} and active`;
  const rows = await ctx.sql`
    select t.id, t.code, t.name, e.status entry_status, e.extra_sec,
      (select count(*)::int from quiz_answers a where a.round_id = ${round.id} and a.team_id = t.id and a.locked) answered,
      (select max(s.last_seen_at) from sessions s join users u on u.id = s.user_id
        where u.team_id = t.id and s.revoked_at is null and s.expires_at > now()) last_seen,
      r.score, r.correct_count, r.time_taken_ms, r.max_streak, r.finalised_reason
    from round_entries e join teams t on t.id = e.team_id
    left join quiz_results r on r.round_id = e.round_id and r.team_id = e.team_id
    where e.round_id = ${round.id} and t.status = 'verified' order by t.code`;
  const now = ctx.clock.now().getTime();
  const teams = [];
  for (const r of rows) {
    const online = !!r.last_seen && now - new Date(r.last_seen).getTime() < 3 * 60_000;
    const live = isRapid(round) && !r.score && r.entry_status !== 'finalised' ? await markRapidAttempt(ctx.sql, round, r.id) : null;
    teams.push({
      teamId: r.id, code: r.code, name: r.name, entryStatus: r.entry_status, online,
      state: r.finalised_reason ? 'finished' : r.entry_status === 'started' ? 'playing' : online ? 'ready' : 'not_joined',
      answered: r.answered, total,
      score: r.score != null ? Number(r.score) : live?.score ?? 0,
      correct: r.correct_count ?? live?.correct ?? 0,
      maxStreak: r.max_streak ?? live?.maxStreak ?? 0,
      timeTakenMs: r.time_taken_ms != null ? Number(r.time_taken_ms) : live?.timeTakenMs ?? 0,
    });
  }
  return { round: { key: round.key, status: round.status, mode: round.config.mode }, total, teams };
}

export { timerOf, getEntry };
