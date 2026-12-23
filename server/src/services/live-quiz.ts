import type { Ctx } from '../context.js';
import type { Db, Tx } from '../lib/db.js';
import { audit, SYSTEM_ACTOR, type Actor } from '../lib/audit.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { LIVE_POINTS, markLive, type LiveAnswer, type LiveQuestionKey } from '../domain/scoring.js';
import { getCompetition } from './competition.js';
import { getRound, populateEntries, requireParticipantAccess, roundPublicView, transitionRound, type Round } from './rounds.js';

/**
 * Round 1 as a hosted live quiz. All teams share one question and one timer:
 *   question → reveal → leaderboard → next question … → finished
 * A question closes when its time runs out, when every team that joined has answered, or when
 * the admin closes it. Everything else moves on when the admin says so.
 */

/** The question is shown this long before answers open, so every screen is ready. */
export const LEAD_MS = 4000;
/** Network allowance after the timer ends before an answer is refused. */
export const LIVE_GRACE_MS = 1000;

export const isLive = (round: Round) => round.kind === 'quiz' && round.config.mode === 'live';

const activeQuestions = (db: Db, round: Round) => db`select * from questions where round_id = ${round.id} and active order by seq`;
const keyOf = (q: any): LiveQuestionKey => ({ id: q.id, correct: q.correct, timeLimitSec: q.time_limit_sec });

function answersByTeam(rows: readonly any[]) {
  const out = new Map<string, Map<string, LiveAnswer>>();
  for (const r of rows) {
    if (!r.locked || !r.answered_at) continue;
    const team = out.get(r.team_id) ?? out.set(r.team_id, new Map()).get(r.team_id)!;
    team.set(r.question_id, { selected: r.selected, elapsedMs: new Date(r.answered_at).getTime() - new Date(r.served_at).getTime() });
  }
  return out;
}

/** One team's score over the whole question set (used when the round ends). */
export async function markLiveAttempt(db: Db, round: Round, teamId: string) {
  const questions = await activeQuestions(db, round);
  const rows = await db`select * from quiz_answers where round_id = ${round.id} and team_id = ${teamId}`;
  return markLive(questions.map(keyOf), answersByTeam(rows).get(teamId) ?? new Map());
}

// ---------------------------------------------------------------------------
// Moving the game on
// ---------------------------------------------------------------------------

async function openQuestion(ctx: Ctx, tx: Tx, round: Round, index: number) {
  const q = (await activeQuestions(tx, round))[index];
  if (!q) throw badRequest('There are no more questions');
  const opens = new Date(ctx.clock.now().getTime() + LEAD_MS);
  const closes = new Date(opens.getTime() + q.time_limit_sec * 1000);
  await tx`
    insert into quiz_live (round_id, phase, question_index, question_id, opens_at, closes_at, phase_at)
    values (${round.id}, 'question', ${index}, ${q.id}, ${opens}, ${closes}, ${ctx.clock.now()})
    on conflict (round_id) do update set phase = 'question', question_index = excluded.question_index, question_id = excluded.question_id,
      opens_at = excluded.opens_at, closes_at = excluded.closes_at, paused_left = null, step = quiz_live.step + 1, updated_at = now(), phase_at = excluded.phase_at`;
  await ctx.bus.publish(tx, 'quiz');
}

/** Round hooks: starting the round opens question 1; ending it, for any reason, ends the game. */
export const startLive = (ctx: Ctx, tx: Tx, round: Round) => openQuestion(ctx, tx, round, 0);
export async function finishLive(ctx: Ctx, tx: Tx, round: Round) {
  await tx`update quiz_live set phase = 'finished', step = step + 1, updated_at = now(), phase_at = ${ctx.clock.now()} where round_id = ${round.id}`;
  await ctx.bus.publish(tx, 'quiz');
}

/** Close questions whose time is up. Called by the worker and whenever anyone loads the game. */
export async function tickLive(ctx: Ctx) {
  const deadline = new Date(ctx.clock.now().getTime() - LIVE_GRACE_MS);
  const closed = await ctx.sql`
    update quiz_live l set phase = 'reveal', step = step + 1, updated_at = now(), phase_at = ${ctx.clock.now()}
    from rounds r where r.id = l.round_id and r.status = 'live' and l.phase = 'question' and l.closes_at <= ${deadline}
    returning l.round_id`;
  if (closed.length) await ctx.bus.publish(ctx.sql, 'quiz');
  await autoAdvance(ctx);
}

/** Auto-play: how long the answer, then the leaderboard, stay up before the game moves on by itself. */
export const AUTO_REVEAL_MS = 5000;
export const AUTO_BOARD_MS = 5000;
const autoDelay = (phase: string) => (phase === 'reveal' ? AUTO_REVEAL_MS : phase === 'leaderboard' ? AUTO_BOARD_MS : null);

async function autoAdvance(ctx: Ctx) {
  const now = ctx.clock.now().getTime();
  const due = await ctx.sql`
    select r.key, l.step from quiz_live l join rounds r on r.id = l.round_id
    where r.status = 'live' and r.live_autoplay and l.phase_at is not null
      and ((l.phase = 'reveal' and l.phase_at <= ${new Date(now - AUTO_REVEAL_MS)}) or (l.phase = 'leaderboard' and l.phase_at <= ${new Date(now - AUTO_BOARD_MS)}))`;
  for (const d of due) {
    // Several callers may tick at once; the step check lets only one move the game.
    await hostNext(ctx, d.key, d.step, SYSTEM_ACTOR).catch((e) => {
      if (e?.status !== 409) ctx.log.warn({ err: e?.message }, 'auto-play could not move on');
    });
  }
}

/** Turn auto-play on or off. The current screen gets its full time again, so nothing jumps. */
export async function setAutoplay(ctx: Ctx, key: string, on: boolean, actor: Actor) {
  await ctx.sql.begin(async (tx) => {
    const round = await getRound(tx, key, true);
    if (!isLive(round)) throw badRequest('This round is not a live quiz');
    await tx`update rounds set live_autoplay = ${on}, updated_at = now() where id = ${round.id}`;
    await tx`update quiz_live set phase_at = ${ctx.clock.now()} where round_id = ${round.id} and phase in ('reveal', 'leaderboard')`;
    await audit(tx, actor, on ? 'quiz.autoplay_on' : 'quiz.autoplay_off', 'round', key);
    await ctx.bus.publish(tx, 'quiz');
  });
}

/**
 * A question closed early gets its real closing time, so in every case answers received up to
 * `closes_at` + grace arrived before anyone could see the right one.
 */
const closedEarly = (ctx: Ctx) => new Date(ctx.clock.now().getTime() - LIVE_GRACE_MS);

/** Close the question early once every team that has joined the game has answered it. */
async function closeIfAllAnswered(ctx: Ctx, round: Round, questionId: string) {
  const closed = await ctx.sql`
    update quiz_live l set phase = 'reveal', step = step + 1, updated_at = now(), phase_at = ${ctx.clock.now()}, closes_at = least(l.closes_at, ${closedEarly(ctx)})
    where l.round_id = ${round.id} and l.phase = 'question' and l.question_id = ${questionId}
      and not exists (
        select 1 from round_entries e join teams t on t.id = e.team_id and t.status = 'verified' where e.round_id = l.round_id and e.status = 'started'
          and not exists (select 1 from quiz_answers a where a.round_id = l.round_id and a.team_id = e.team_id and a.question_id = l.question_id))
    returning l.round_id`;
  if (closed.length) await ctx.bus.publish(ctx.sql, 'quiz');
}

/** The host's one button. `step` is the step on the host's screen, so a double click moves once. */
export async function hostNext(ctx: Ctx, key: string, step: number, actor: Actor) {
  const end = await ctx.sql.begin(async (tx) => {
    const round = await getRound(tx, key, true);
    if (!isLive(round)) throw badRequest('This round is not a live quiz');
    if (round.status !== 'live') throw conflict(round.status === 'paused' ? 'Resume the round first.' : 'The round is not running.');
    const [live] = await tx`select * from quiz_live where round_id = ${round.id} for update`;
    if (!live) throw conflict('The quiz has not started.');
    if (live.step !== step) throw conflict('The quiz has already moved on.');
    await audit(tx, actor, 'quiz.next', 'round', key, { from: live.phase, question: live.question_index + 1 });
    if (live.phase === 'leaderboard') {
      await openQuestion(ctx, tx, round, live.question_index + 1);
      return false;
    }
    const [{ n }] = await tx`select count(*)::int n from questions where round_id = ${round.id} and active`;
    if (live.phase === 'reveal' && live.question_index + 1 >= n) return true;
    if (live.phase === 'question') await tx`update quiz_live set phase = 'reveal', step = step + 1, updated_at = now(), phase_at = ${ctx.clock.now()}, closes_at = least(closes_at, ${closedEarly(ctx)}) where round_id = ${round.id}`;
    else await tx`update quiz_live set phase = 'leaderboard', step = step + 1, updated_at = now(), phase_at = ${ctx.clock.now()} where round_id = ${round.id}`;
    await ctx.bus.publish(tx, 'quiz');
    return false;
  });
  if (end) await transitionRound(ctx, key, 'end', actor);
}

/**
 * Practice games: clear every answer and score of this round and make it ready to start again.
 * Questions, teams and settings stay. Published results must be unpublished first, so the real
 * game cannot be wiped in one click; the cleared standings are kept in the audit log.
 */
export async function resetLive(ctx: Ctx, key: string, version: number, actor: Actor) {
  return ctx.sql.begin(async (tx) => {
    const round = await getRound(tx, key, true);
    if (!isLive(round)) throw badRequest('Only the live quiz can be reset');
    if (round.version !== version) throw conflict('Round changed since you loaded it. Refresh and retry.');
    if (round.status === 'published') throw conflict('These results are published. Unpublish them first.');
    if (!round.startedAt) throw conflict('This round has not been played yet.');
    const cleared = await tx`select t.code, s.points::float8 points from round_scores s join teams t on t.id = s.team_id where s.round_id = ${round.id} order by s.points desc, t.code`;
    await tx`
      insert into score_ledger (round_id, team_id, component, old_points, new_points, cause, actor_id)
      select round_id, team_id, component, points, 0, 'round reset', ${actor.id} from round_scores where round_id = ${round.id}`;
    await tx`
      insert into score_ledger (round_id, team_id, component, old_points, new_points, cause, ref, actor_id)
      select round_id, team_id, 'adjustment', points, 0, 'round reset', id::text, ${actor.id} from score_adjustments where round_id = ${round.id} and voided_at is null`;
    await tx`update score_adjustments set voided_at = now(), voided_by = ${actor.id}, void_reason = 'round reset' where round_id = ${round.id} and voided_at is null`;
    await tx`delete from quiz_live where round_id = ${round.id}`;
    await tx`delete from quiz_answers where round_id = ${round.id}`;
    await tx`delete from quiz_results where round_id = ${round.id}`;
    await tx`delete from round_scores where round_id = ${round.id}`;
    await tx`update round_entries set status = 'eligible', started_at = null, submitted_at = null, finalised_at = null, lobby_at = null where round_id = ${round.id} and status <> 'disqualified'`;
    await populateEntries(tx, round);
    await tx`
      update rounds set status = 'ready', started_at = null, ends_at = null, ended_at = null, published_at = null, remaining_at_pause_sec = null,
        version = version + 1, updated_at = now() where id = ${round.id}`;
    await audit(tx, actor, 'round.reset', 'round', key, { from: round.status, cleared: cleared.map((c) => ({ ...c })) });
    for (const topic of ['round', 'quiz', 'leaderboard']) await ctx.bus.publish(tx, topic);
  });
}

// ---------------------------------------------------------------------------
// Answers
// ---------------------------------------------------------------------------

const markJoined = (ctx: Ctx, db: Db, round: Round, teamId: string) =>
  db`update round_entries set status = 'started', started_at = coalesce(started_at, ${ctx.clock.now()}) where round_id = ${round.id} and team_id = ${teamId} and status = 'eligible'`;

/**
 * Lock a team's answer. The reply never says whether it was right; that comes with the reveal.
 * `now` is when the answer reached the server, however long the database takes after that.
 */
export async function answerLive(ctx: Ctx, key: string, teamId: string, userId: string, questionId: string, selected: number[], now = ctx.clock.now()) {
  const round = await ctx.sql.begin(async (tx) => {
    // Same lock order as the host's button (round, then quiz_live). Without this the insert below
    // locks the round last, and an answer and a click at the same moment deadlock.
    await tx`select 1 from rounds where key = ${key} for key share`;
    const { round } = await requireParticipantAccess(tx, key, teamId);
    if (!isLive(round)) throw badRequest('This round is not a live quiz');
    if (round.status === 'paused') throw conflict('The round is paused.');
    if (round.status !== 'live') throw conflict('The round is not running.');
    // Share lock: the question cannot close between this check and the insert.
    const [live] = await tx`select * from quiz_live where round_id = ${round.id} for share`;
    // An answer that arrived in time still counts if the question closed while it was being saved.
    if (!live || !['question', 'reveal'].includes(live.phase) || live.question_id !== questionId || now.getTime() > live.closes_at.getTime() + LIVE_GRACE_MS) throw conflict('This question is closed.');
    if (now < live.opens_at) throw conflict('Answers are not open yet.');
    const [q] = await tx`select type, options from questions where id = ${questionId}`;
    const clean = [...new Set(selected)].sort((a, b) => a - b);
    if (!clean.length) throw badRequest('Choose an answer');
    if (clean.some((i) => i >= q!.options.length)) throw badRequest('Invalid option');
    if (q!.type === 'single' && clean.length > 1) throw badRequest('This question accepts one option');
    const saved = await tx`
      insert into quiz_answers (round_id, team_id, question_id, selected, served_at, answered_at, locked, updated_at, updated_by)
      values (${round.id}, ${teamId}, ${questionId}, ${tx.json(clean)}, ${live.opens_at}, ${now}, true, ${now}, ${userId})
      on conflict do nothing returning 1`;
    if (!saved.length) throw conflict('Your team has already answered this question.');
    await markJoined(ctx, tx, round, teamId);
    await ctx.bus.publish(tx, live.phase === 'reveal' ? 'quiz' : 'staff');
    return round;
  });
  // After the commit, so that of two simultaneous last answers one sees both.
  await closeIfAllAnswered(ctx, round, questionId);
  return { accepted: true };
}

// ---------------------------------------------------------------------------
// What each screen sees
// ---------------------------------------------------------------------------

interface Standing {
  teamId: string;
  code: string;
  name: string;
  avatar: string | null;
  /** From answers alone; `score` adds the admin's manual changes. */
  earned: number;
  score: number;
  correct: number;
  timeTakenMs: number;
  rank: number;
  /** Places gained (+) or lost (−) by the latest question. */
  moved: number;
}

function rankAll(teams: readonly any[], questions: any[], answers: ReturnType<typeof answersByTeam>): Standing[] {
  const keys = questions.map(keyOf);
  const rows = teams.map((t) => {
    const m = markLive(keys, answers.get(t.id) ?? new Map());
    return { teamId: t.id as string, code: t.code as string, name: t.name as string, avatar: (t.avatar ?? null) as string | null, earned: m.score, score: Math.round((m.score + (t.adjustment ?? 0)) * 100) / 100, correct: m.correct, timeTakenMs: m.timeTakenMs, rank: 0, moved: 0 };
  });
  rows.sort((a, b) => b.score - a.score || a.code.localeCompare(b.code));
  // Equal scores share a place.
  rows.forEach((r, i) => (r.rank = i > 0 && rows[i - 1]!.score === r.score ? rows[i - 1]!.rank : i + 1));
  return rows;
}

const entered = (db: Db, round: Round) => db`
  select t.id, t.code, t.name, t.avatar, e.status,
    coalesce((select sum(a.points) from score_adjustments a where a.round_id = e.round_id and a.team_id = t.id and a.voided_at is null), 0)::float8 adjustment
  from round_entries e join teams t on t.id = e.team_id
  where e.round_id = ${round.id} and e.status <> 'disqualified' and t.status = 'verified' order by t.code`;

/** Standings from the questions that have closed. */
export async function liveStandings(db: Db, round: Round) {
  const [live] = await db`select phase, question_index from quiz_live where round_id = ${round.id}`;
  const closed = live ? live.question_index + (live.phase === 'question' ? 0 : 1) : 0;
  const rows = await db`select * from quiz_answers where round_id = ${round.id}`;
  return rankAll(await entered(db, round), (await activeQuestions(db, round)).slice(0, closed), answersByTeam(rows));
}

async function liveState(ctx: Ctx, round: Round, teamId: string | null) {
  const db = ctx.sql;
  const [live] = await db`select l.*, r.live_autoplay, (extract(epoch from l.paused_left) * 1000)::int paused_left_ms from quiz_live l join rounds r on r.id = l.round_id where l.round_id = ${round.id}`;
  if (!live) throw notFound('The quiz has not started');
  const questions = await activeQuestions(db, round);
  const rows = await db`select * from quiz_answers where round_id = ${round.id}`;
  const teams = await entered(db, round);
  // The host's screen gets projected, so it follows the same rule as the teams' screens.
  const comp = await getCompetition(db);
  const standingsHidden = comp.leaderboardFrozenAt ? ('frozen' as const) : comp.config.leaderboard.participantVisibility === 'hidden' ? ('hidden' as const) : null;
  const phase = live.phase as 'question' | 'reveal' | 'leaderboard' | 'finished';
  const index: number = live.question_index;
  const q = questions[index]!;
  const answers = answersByTeam(rows);

  // While a question is open its answers must not move the standings: that would give them away.
  const before = rankAll(teams, questions.slice(0, index), answers);
  const standings = phase === 'question' ? before : rankAll(teams, questions.slice(0, index + 1), answers);
  if (phase !== 'question' && index > 0) {
    const old = new Map(before.map((s) => [s.teamId, s.rank]));
    for (const s of standings) s.moved = old.get(s.teamId)! - s.rank;
  }

  const here = rows.filter((r) => r.question_id === q.id && teams.some((t) => t.id === r.team_id));
  const mine = teamId ? here.find((r) => r.team_id === teamId) : null;
  const own = teamId ? standings.find((s) => s.teamId === teamId) ?? null : null;
  const mark = teamId ? markLive([keyOf(q)], answers.get(teamId) ?? new Map()).breakdown[q.id]! : null;
  return {
    mode: 'live' as const,
    round: roundPublicView(round, ctx.clock.now()),
    step: live.step as number,
    phase,
    index,
    total: questions.length,
    maxPoints: LIVE_POINTS,
    graceMs: LIVE_GRACE_MS,
    opensAt: live.opens_at.toISOString() as string,
    closesAt: live.closes_at.toISOString() as string,
    pausedLeftMs: live.paused_left_ms as number | null,
    autoplay: live.live_autoplay as boolean,
    /** When auto-play will move the game on next (null when it will not). */
    autoAt: live.live_autoplay && live.phase_at && autoDelay(phase) !== null && round.status === 'live' ? new Date(live.phase_at.getTime() + autoDelay(phase)!).toISOString() : null,
    question: { id: q.id, type: q.type, category: q.category, prompt: q.prompt, code: q.code, options: q.options as string[], timeLimitSec: q.time_limit_sec },
    reveal:
      phase === 'reveal' || phase === 'leaderboard'
        ? { correct: q.correct as number[], explanation: q.explanation as string | null, counts: (q.options as string[]).map((_, i) => here.filter((r) => (r.selected as number[]).includes(i)).length) }
        : null,
    selected: (mine?.selected as number[] | undefined) ?? null,
    result: phase !== 'question' && mark ? mark : null,
    /** Why places are not shown; a team still sees its own points. */
    standingsHidden,
    me: own && standingsHidden ? { ...own, rank: null, moved: 0 } : own,
    standings: standingsHidden ? [] : !teamId || phase === 'finished' ? standings : phase === 'leaderboard' ? standings.slice(0, 5) : [],
    teamCount: teams.length,
    joined: teams.filter((t) => t.status !== 'eligible').length,
    answered: here.length,
    // At the end each team sees its own answers next to the right ones.
    review: teamId && phase === 'finished' ? questions.map((x, i) => {
      const a = rows.find((r) => r.team_id === teamId && r.question_id === x.id && r.locked);
      const m = markLive([keyOf(x)], answers.get(teamId) ?? new Map()).breakdown[x.id]!;
      return { index: i, prompt: x.prompt as string, type: x.type as string, options: x.options as string[], correct: x.correct as number[], selected: (a?.selected as number[] | undefined) ?? null, outcome: m.outcome, points: m.points };
    }) : null,
  };
}

/**
 * Every closed question with its answer, how each team answered, and the standings: for the
 * admin's answer review and the Excel report.
 */
export async function liveReview(db: Db, round: Round) {
  const [live] = await db`select phase, question_index from quiz_live where round_id = ${round.id}`;
  const closed = live ? live.question_index + (live.phase === 'question' ? 0 : 1) : 0;
  const questions = (await activeQuestions(db, round)).slice(0, closed);
  const rows = await db`select * from quiz_answers where round_id = ${round.id}`;
  const teams = await entered(db, round);
  const answers = answersByTeam(rows);
  const standings = rankAll(teams, questions, answers);
  const order = new Map(standings.map((s, i) => [s.teamId, i]));
  const ranked = [...teams].sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  return {
    finished: live?.phase === 'finished',
    total: (await activeQuestions(db, round)).length,
    standings: standings.map((s) => ({ ...s, adjustment: Math.round((s.score - s.earned) * 100) / 100 })),
    questions: questions.map((q, i) => {
      const perTeam = ranked.map((t) => {
        const a = answers.get(t.id)?.get(q.id);
        const m = markLive([keyOf(q)], answers.get(t.id) ?? new Map()).breakdown[q.id]!;
        return { teamId: t.id as string, code: t.code as string, name: t.name as string, avatar: (t.avatar ?? null) as string | null, selected: a?.selected ?? null, outcome: m.outcome, points: m.points, ms: a ? Math.min(Math.max(a.elapsedMs, 0), q.time_limit_sec * 1000) : null };
      });
      const done = perTeam.filter((p) => p.selected);
      return {
        index: i,
        id: q.id as string,
        prompt: q.prompt as string,
        type: q.type as string,
        options: q.options as string[],
        correct: q.correct as number[],
        timeLimitSec: q.time_limit_sec as number,
        counts: (q.options as string[]).map((_, o) => done.filter((p) => p.selected!.includes(o)).length),
        teamCount: perTeam.length,
        answered: done.length,
        correctCount: perTeam.filter((p) => p.outcome === 'correct').length,
        avgMs: done.length ? Math.round(done.reduce((n, p) => n + p.ms!, 0) / done.length) : null,
        teams: perTeam,
      };
    }),
  };
}

export async function liveForTeam(ctx: Ctx, key: string, teamId: string) {
  await tickLive(ctx);
  const { round } = await requireParticipantAccess(ctx.sql, key, teamId);
  if (!isLive(round)) throw forbidden('This round is not a live quiz');
  if (round.status === 'live') await markJoined(ctx, ctx.sql, round, teamId);
  return liveState(ctx, round, teamId);
}

/** Host view. Safe to project: the answer appears only at the reveal. */
export async function liveForHost(ctx: Ctx, key: string) {
  await tickLive(ctx);
  const round = await getRound(ctx.sql, key);
  if (!isLive(round)) throw badRequest('This round is not a live quiz');
  return liveState(ctx, round, null);
}
