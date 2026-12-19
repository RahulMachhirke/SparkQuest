/**
 * Pure, deterministic scoring functions. No I/O. Every score shown anywhere in ANVAY is a
 * function of stored records passed through these functions, so results are reproducible.
 */

const round2 = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------------------
// Quiz
// ---------------------------------------------------------------------------

export interface QuizQuestionKey {
  id: string;
  type: 'single' | 'multiple';
  correct: number[];
  marks: number;
  negativeMarks: number;
}

export interface QuizMarkingRules {
  negativeMarking: boolean;
  multiPartial: 'none' | 'proportional';
}

export type QuizOutcome = 'correct' | 'partial' | 'wrong' | 'unanswered';

export function markQuestion(q: QuizQuestionKey, selected: number[] | undefined, rules: QuizMarkingRules): { points: number; outcome: QuizOutcome } {
  const sel = [...new Set(selected ?? [])].sort((a, b) => a - b);
  if (sel.length === 0) return { points: 0, outcome: 'unanswered' };
  const correct = [...new Set(q.correct)].sort((a, b) => a - b);
  const penalty = rules.negativeMarking ? -Math.abs(q.negativeMarks) : 0;

  if (q.type === 'single') {
    if (sel.length === 1 && sel[0] === correct[0]) return { points: q.marks, outcome: 'correct' };
    return { points: penalty, outcome: 'wrong' };
  }

  const correctSet = new Set(correct);
  const pickedWrong = sel.some((s) => !correctSet.has(s));
  const pickedRight = sel.filter((s) => correctSet.has(s)).length;
  if (!pickedWrong && pickedRight === correct.length) return { points: q.marks, outcome: 'correct' };
  if (pickedWrong) return { points: penalty, outcome: 'wrong' };
  // Subset of the correct options, no wrong option chosen.
  if (rules.multiPartial === 'proportional') {
    return { points: round2((q.marks * pickedRight) / correct.length), outcome: 'partial' };
  }
  return { points: 0, outcome: 'wrong' };
}

export function markQuiz(questions: QuizQuestionKey[], answers: Map<string, number[]>, rules: QuizMarkingRules) {
  let score = 0;
  let correct = 0;
  let wrong = 0;
  let unanswered = 0;
  const breakdown: Record<string, { points: number; outcome: QuizOutcome }> = {};
  for (const q of questions) {
    const r = markQuestion(q, answers.get(q.id), rules);
    breakdown[q.id] = r;
    score += r.points;
    if (r.outcome === 'correct') correct++;
    else if (r.outcome === 'unanswered') unanswered++;
    else if (r.outcome === 'wrong') wrong++;
  }
  return { score: round2(score), correct, wrong, unanswered, breakdown };
}

// ---------------------------------------------------------------------------
// Live quiz (Round 1): one shared question at a time, hosted by the admin
// ---------------------------------------------------------------------------

/** Points for an instant correct answer; a correct answer on the last second earns half. */
export const LIVE_POINTS = 1000;

export interface LiveQuestionKey {
  id: string;
  correct: number[];
  timeLimitSec: number;
}
export interface LiveAnswer {
  selected: number[];
  elapsedMs: number;
}

/** 1000 × (1 − time used ÷ time limit ÷ 2), whole points; the first half second is free. */
export function livePoints(elapsedMs: number, timeLimitSec: number) {
  if (elapsedMs < 500) return LIVE_POINTS;
  return Math.round(LIVE_POINTS * (1 - Math.min(1, elapsedMs / (timeLimitSec * 1000)) / 2));
}

/** Multi-select needs exactly the correct set. Wrong and missing answers score 0. No streaks. */
export function markLive(questions: LiveQuestionKey[], answers: Map<string, LiveAnswer>) {
  const breakdown: Record<string, { points: number; outcome: QuizOutcome }> = {};
  const out = { score: 0, correct: 0, wrong: 0, unanswered: 0, timeTakenMs: 0, breakdown };
  for (const q of questions) {
    const a = answers.get(q.id);
    if (!a) {
      out.unanswered++;
      breakdown[q.id] = { points: 0, outcome: 'unanswered' };
      continue;
    }
    const elapsed = Math.min(Math.max(a.elapsedMs, 0), q.timeLimitSec * 1000);
    out.timeTakenMs += elapsed;
    const right = a.selected.length === q.correct.length && q.correct.every((c) => a.selected.includes(c));
    const points = right ? livePoints(elapsed, q.timeLimitSec) : 0;
    breakdown[q.id] = { points, outcome: right ? 'correct' : 'wrong' };
    out.score += points;
    if (right) out.correct++;
    else out.wrong++;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Rapid Fire, self-paced (the format of the original `main` app)
// ---------------------------------------------------------------------------

export interface RapidQuestionKey extends QuizQuestionKey {
  timeLimitSec: number;
}

/** One stored answer. `elapsedMs` is null when the question timed out before an answer was locked. */
export interface RapidAnswer {
  selected: number[];
  elapsedMs: number | null;
}

export interface RapidRules {
  negativeMarking: boolean;
  /** Bonus per consecutive correct answer beyond the first, as % of the question's points. */
  streakBonusPct: number;
}

export interface RapidMark {
  points: number;
  outcome: QuizOutcome;
  speedPoints: number;
  streakBonus: number;
  streak: number;
}

/** Speed share of a correct answer never drops below 10% of the time ratio, as on `main`. */
const MIN_SPEED_RATIO = 0.1;

/**
 * Score a rapid-fire attempt. `questions` must be in the order the team was served them,
 * because the streak bonus depends on order.
 *
 * Correct (exact set, in time): points × (0.5 + 0.5 × max(0.1, timeLeft / timeLimit)),
 * plus (streak − 1) × streakBonusPct% of points. Wrong: 0, or −negativeMarks when negative
 * marking is on. Timed out or never answered: 0. Anything but a correct answer resets the streak.
 */
export function markRapid(questions: RapidQuestionKey[], answers: Map<string, RapidAnswer>, rules: RapidRules) {
  let score = 0;
  let correct = 0;
  let wrong = 0;
  let unanswered = 0;
  let streak = 0;
  let maxStreak = 0;
  let timeTakenMs = 0;
  const breakdown: Record<string, RapidMark> = {};
  for (const q of questions) {
    const a = answers.get(q.id);
    const limitMs = q.timeLimitSec * 1000;
    let mark: RapidMark;
    if (!a) {
      mark = { points: 0, outcome: 'unanswered', speedPoints: 0, streakBonus: 0, streak: 0 };
    } else if (a.elapsedMs === null) {
      timeTakenMs += limitMs;
      mark = { points: 0, outcome: 'unanswered', speedPoints: 0, streakBonus: 0, streak: 0 };
    } else {
      const elapsed = Math.min(Math.max(a.elapsedMs, 0), limitMs);
      timeTakenMs += elapsed;
      const sel = [...new Set(a.selected)].sort((x, y) => x - y);
      const key = [...new Set(q.correct)].sort((x, y) => x - y);
      const isCorrect = sel.length > 0 && sel.length === key.length && sel.every((v, i) => v === key[i]);
      if (isCorrect) {
        const ratio = Math.max(MIN_SPEED_RATIO, (limitMs - elapsed) / limitMs);
        const speedPoints = round2(q.marks * (0.5 + 0.5 * ratio));
        const nextStreak = streak + 1;
        const streakBonus = round2(((nextStreak - 1) * q.marks * rules.streakBonusPct) / 100);
        mark = { points: round2(speedPoints + streakBonus), outcome: 'correct', speedPoints, streakBonus, streak: nextStreak };
      } else if (sel.length === 0) {
        mark = { points: 0, outcome: 'unanswered', speedPoints: 0, streakBonus: 0, streak: 0 };
      } else {
        mark = { points: rules.negativeMarking ? -Math.abs(q.negativeMarks) : 0, outcome: 'wrong', speedPoints: 0, streakBonus: 0, streak: 0 };
      }
    }
    // A question never shown (no answer row) does not break the streak; anything else but a correct answer does.
    streak = mark.outcome === 'correct' ? mark.streak : a ? 0 : streak;
    maxStreak = Math.max(maxStreak, streak);
    breakdown[q.id] = mark;
    score += mark.points;
    if (mark.outcome === 'correct') correct++;
    else if (mark.outcome === 'wrong') wrong++;
    else unanswered++;
  }
  return { score: round2(score), correct, wrong, unanswered, streak, maxStreak, timeTakenMs: Math.round(timeTakenMs), breakdown };
}

// ---------------------------------------------------------------------------
// Output comparison
// ---------------------------------------------------------------------------

export type CompareMode = 'exact' | 'trim_lines' | 'tokens' | 'float';

const normaliseNewlines = (s: string) => s.replace(/\r\n?/g, '\n');

export function compareOutput(actual: string | null | undefined, expected: string, mode: CompareMode, tolerance = 1e-6): boolean {
  const a = normaliseNewlines(actual ?? '');
  const e = normaliseNewlines(expected);
  switch (mode) {
    case 'exact':
      return a === e;
    case 'trim_lines': {
      // Trailing whitespace on each line and trailing blank lines are ignored.
      const clean = (s: string) => s.split('\n').map((l) => l.replace(/[ \t]+$/, '')).join('\n').replace(/\n+$/, '');
      return clean(a) === clean(e);
    }
    case 'tokens': {
      const ta = a.split(/\s+/).filter(Boolean);
      const te = e.split(/\s+/).filter(Boolean);
      return ta.length === te.length && ta.every((t, i) => t === te[i]);
    }
    case 'float': {
      const ta = a.split(/\s+/).filter(Boolean);
      const te = e.split(/\s+/).filter(Boolean);
      if (ta.length !== te.length) return false;
      return ta.every((t, i) => {
        const x = Number(t);
        const y = Number(te[i]);
        if (Number.isFinite(x) && Number.isFinite(y) && /^[-+]?[\d.eE+-]+$/.test(te[i]!)) {
          return Math.abs(x - y) <= tolerance * Math.max(1, Math.abs(y));
        }
        return t === te[i];
      });
    }
  }
}

// ---------------------------------------------------------------------------
// Code submissions
// ---------------------------------------------------------------------------

export type Verdict =
  | 'accepted'
  | 'partial'
  | 'wrong_answer'
  | 'compile_error'
  | 'runtime_error'
  | 'time_limit'
  | 'memory_limit'
  | 'infra_error';

export interface TestOutcome {
  weight: number;
  passed: boolean;
  verdict: Verdict; // per-test verdict: accepted | wrong_answer | runtime_error | time_limit | memory_limit | compile_error | infra_error
}

/**
 * Score one evaluated submission. Returns null score when any test hit an infrastructure
 * failure: infrastructure problems are never converted into wrong answers.
 */
export function scoreSubmission(tests: TestOutcome[], maxScore: number, scoring: 'weighted' | 'all_or_nothing'): { verdict: Verdict; score: number | null; passed: number; total: number } {
  const total = tests.length;
  const passed = tests.filter((t) => t.passed).length;
  if (tests.some((t) => t.verdict === 'infra_error')) return { verdict: 'infra_error', score: null, passed, total };
  if (tests.length === 0) return { verdict: 'infra_error', score: null, passed: 0, total: 0 };
  if (tests.some((t) => t.verdict === 'compile_error')) return { verdict: 'compile_error', score: 0, passed: 0, total };

  const allPassed = passed === total;
  const weightSum = tests.reduce((s, t) => s + t.weight, 0);
  const passedWeight = tests.filter((t) => t.passed).reduce((s, t) => s + t.weight, 0);
  let score: number;
  if (allPassed) score = maxScore;
  else if (scoring === 'all_or_nothing' || weightSum === 0) score = 0;
  else score = round2((maxScore * passedWeight) / weightSum);

  let verdict: Verdict;
  if (allPassed) verdict = 'accepted';
  else {
    // First failing test determines the headline verdict (deterministic order = test seq).
    const firstFail = tests.find((t) => !t.passed)!;
    verdict = score > 0 ? 'partial' : firstFail.verdict;
  }
  return { verdict, score, passed, total };
}

export interface ScoredSubmission {
  id: string;
  submittedAt: Date;
  status: 'queued' | 'running' | 'completed' | 'infra_error' | 'cancelled' | 'invalidated';
  verdict: Verdict | 'manual' | null;
  score: number | null;
  /** True when received before the team's deadline. */
  onTime: boolean;
}

/**
 * Effective score for one problem given all of a team's graded submissions.
 *  - best: maximum score among on-time completed submissions
 *  - latest: score of the latest on-time completed submission
 * Penalty: `penalty` points per completed on-time non-accepted submission received before the
 * chosen submission, floored at 0. `pending` is true while any on-time submission that could
 * change the result is still awaiting evaluation.
 */
export function problemScore(subs: ScoredSubmission[], policy: 'best' | 'latest', penalty = 0) {
  const eligible = subs
    .filter((s) => s.onTime && s.status !== 'cancelled' && s.status !== 'invalidated')
    .sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime() || a.id.localeCompare(b.id));
  const graded = eligible.filter((s) => s.status === 'completed' && s.score !== null);
  const pendingSubs = eligible.filter((s) => s.status === 'queued' || s.status === 'running' || s.status === 'infra_error');

  let chosen: ScoredSubmission | null = null;
  if (policy === 'best') {
    for (const s of graded) if (!chosen || (s.score as number) > (chosen.score as number)) chosen = s;
  } else {
    chosen = graded.length ? graded[graded.length - 1]! : null;
  }

  let pending: boolean;
  if (policy === 'latest') {
    // A pending submission newer than the chosen one would replace it.
    pending = pendingSubs.some((p) => !chosen || p.submittedAt >= chosen.submittedAt);
  } else {
    pending = pendingSubs.length > 0;
  }

  if (!chosen) return { points: 0, chosenId: null as string | null, pending, wrongBefore: 0 };
  const wrongBefore = graded.filter((s) => s.submittedAt < chosen!.submittedAt && s.verdict !== 'accepted').length;
  const points = round2(Math.max(0, (chosen.score as number) - penalty * wrongBefore));
  return { points, chosenId: chosen.id, pending, wrongBefore };
}

// ---------------------------------------------------------------------------
// Manual evaluation aggregation
// ---------------------------------------------------------------------------

export function rubricTotal(rubric: { key: string; max: number }[], scores: Record<string, number>): number {
  let total = 0;
  for (const c of rubric) {
    const v = Number(scores[c.key] ?? 0);
    if (!Number.isFinite(v) || v < 0 || v > c.max) throw new Error(`Score for "${c.key}" must be between 0 and ${c.max}`);
    total += v;
  }
  return round2(total);
}

export function aggregateEvaluations(totals: number[], mode: 'average' | 'max' | 'single'): number | null {
  if (totals.length === 0) return null;
  if (mode === 'max') return Math.max(...totals);
  if (mode === 'single') return totals[0]!;
  return round2(totals.reduce((a, b) => a + b, 0) / totals.length);
}

export { round2 };
