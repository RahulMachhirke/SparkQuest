import { describe, expect, it } from 'vitest';
import { aggregateEvaluations, compareOutput, markQuestion, markQuiz, markRapid, type RapidQuestionKey, problemScore, rubricTotal, scoreSubmission, type ScoredSubmission } from '../../server/src/domain/scoring';

const single = { id: 'q1', type: 'single' as const, correct: [2], marks: 4, negativeMarks: 1 };
const multi = { id: 'q2', type: 'multiple' as const, correct: [0, 2, 3], marks: 6, negativeMarks: 2 };
const plain = { negativeMarking: false, multiPartial: 'none' as const };
const neg = { negativeMarking: true, multiPartial: 'none' as const };
const partial = { negativeMarking: true, multiPartial: 'proportional' as const };

describe('quiz marking', () => {
  it('single correct / wrong / unanswered', () => {
    expect(markQuestion(single, [2], plain)).toEqual({ points: 4, outcome: 'correct' });
    expect(markQuestion(single, [1], plain)).toEqual({ points: 0, outcome: 'wrong' });
    expect(markQuestion(single, [1], neg)).toEqual({ points: -1, outcome: 'wrong' });
    expect(markQuestion(single, [], neg)).toEqual({ points: 0, outcome: 'unanswered' });
    expect(markQuestion(single, undefined, neg)).toEqual({ points: 0, outcome: 'unanswered' });
  });
  it('single rejects multiple picks', () => {
    expect(markQuestion(single, [2, 1], neg).outcome).toBe('wrong');
  });
  it('multiple: exact set, order and duplicates irrelevant', () => {
    expect(markQuestion(multi, [3, 0, 2, 2], plain)).toEqual({ points: 6, outcome: 'correct' });
  });
  it('multiple: subset without partial credit is wrong but not penalised', () => {
    expect(markQuestion(multi, [0, 2], neg)).toEqual({ points: 0, outcome: 'wrong' });
  });
  it('multiple: proportional partial credit', () => {
    expect(markQuestion(multi, [0, 2], partial)).toEqual({ points: 4, outcome: 'partial' });
    expect(markQuestion(multi, [3], partial)).toEqual({ points: 2, outcome: 'partial' });
  });
  it('multiple: any wrong option earns penalty, even with partial credit', () => {
    expect(markQuestion(multi, [0, 1], partial)).toEqual({ points: -2, outcome: 'wrong' });
    expect(markQuestion(multi, [0, 1], plain)).toEqual({ points: 0, outcome: 'wrong' });
  });
  it('markQuiz totals', () => {
    const r = markQuiz([single, multi], new Map([['q1', [2]], ['q2', [0, 1]]]), neg);
    expect(r.score).toBe(2);
    expect(r.correct).toBe(1);
    expect(r.wrong).toBe(1);
    expect(r.unanswered).toBe(0);
  });
});

describe('output comparison', () => {
  it('exact', () => {
    expect(compareOutput('1 2\n', '1 2\n', 'exact')).toBe(true);
    expect(compareOutput('1 2', '1 2\n', 'exact')).toBe(false);
  });
  it('trim_lines ignores trailing spaces, CRLF and trailing blank lines', () => {
    expect(compareOutput('a  \r\nb\n\n\n', 'a\nb', 'trim_lines')).toBe(true);
    expect(compareOutput(' a\nb', 'a\nb', 'trim_lines')).toBe(false);
  });
  it('tokens', () => {
    expect(compareOutput('1   2\n3', '1 2 3', 'tokens')).toBe(true);
    expect(compareOutput('1 2', '1 2 3', 'tokens')).toBe(false);
  });
  it('float tolerance', () => {
    expect(compareOutput('3.1415927', '3.14159265', 'float', 1e-6)).toBe(true);
    expect(compareOutput('3.15', '3.14159265', 'float', 1e-6)).toBe(false);
    expect(compareOutput('YES 1.0', 'YES 1', 'float')).toBe(true);
  });
  it('null output', () => {
    expect(compareOutput(null, '', 'trim_lines')).toBe(true);
  });
});

describe('submission scoring', () => {
  const t = (passed: boolean, verdict: any = passed ? 'accepted' : 'wrong_answer', weight = 1) => ({ passed, verdict, weight });
  it('all pass = max', () => {
    expect(scoreSubmission([t(true), t(true)], 100, 'weighted')).toEqual({ verdict: 'accepted', score: 100, passed: 2, total: 2 });
  });
  it('weighted partial', () => {
    expect(scoreSubmission([t(true, 'accepted', 1), t(false, 'wrong_answer', 3)], 100, 'weighted')).toMatchObject({ verdict: 'partial', score: 25 });
  });
  it('all or nothing', () => {
    expect(scoreSubmission([t(true), t(false)], 100, 'all_or_nothing')).toMatchObject({ verdict: 'wrong_answer', score: 0 });
  });
  it('compile error scores 0', () => {
    expect(scoreSubmission([t(false, 'compile_error'), t(false, 'compile_error')], 100, 'weighted')).toMatchObject({ verdict: 'compile_error', score: 0 });
  });
  it('infra error is never a wrong answer', () => {
    expect(scoreSubmission([t(true), t(false, 'infra_error')], 100, 'weighted')).toMatchObject({ verdict: 'infra_error', score: null });
  });
  it('tle headline when nothing passes', () => {
    expect(scoreSubmission([t(false, 'time_limit')], 100, 'weighted')).toMatchObject({ verdict: 'time_limit', score: 0 });
  });
});

describe('problem score policies', () => {
  const at = (min: number) => new Date(Date.UTC(2026, 0, 1, 10, min));
  const s = (id: string, min: number, score: number | null, extra: Partial<ScoredSubmission> = {}): ScoredSubmission => ({
    id, submittedAt: at(min), status: 'completed', verdict: score === 100 ? 'accepted' : 'wrong_answer', score, onTime: true, ...extra,
  });
  it('best keeps the maximum; repeats do not accumulate', () => {
    const subs = [s('a', 1, 40), s('b', 2, 100), s('c', 3, 100), s('d', 4, 20)];
    expect(problemScore(subs, 'best')).toMatchObject({ points: 100, chosenId: 'b' });
  });
  it('latest takes newest graded', () => {
    expect(problemScore([s('a', 1, 100), s('b', 2, 30)], 'latest')).toMatchObject({ points: 30, chosenId: 'b' });
  });
  it('late submissions are ignored', () => {
    expect(problemScore([s('a', 1, 30), s('b', 9, 100, { onTime: false })], 'best')).toMatchObject({ points: 30 });
  });
  it('invalidated submissions are ignored', () => {
    expect(problemScore([s('a', 1, 100, { status: 'invalidated' })], 'best')).toMatchObject({ points: 0, chosenId: null });
  });
  it('pending flag for latest only when newer pending exists', () => {
    expect(problemScore([s('a', 1, null, { status: 'queued' }), s('b', 2, 50)], 'latest').pending).toBe(false);
    expect(problemScore([s('a', 1, 50), s('b', 2, null, { status: 'running' })], 'latest').pending).toBe(true);
    expect(problemScore([s('a', 1, 50), s('b', 2, null, { status: 'infra_error' })], 'best').pending).toBe(true);
  });
  it('penalty for wrong submissions before chosen, floored at 0', () => {
    expect(problemScore([s('a', 1, 0), s('b', 2, 0), s('c', 3, 100)], 'best', 5)).toMatchObject({ points: 90, wrongBefore: 2 });
    expect(problemScore([s('a', 1, 0), s('b', 2, 4)], 'best', 5)).toMatchObject({ points: 0 });
  });
  it('accepted evaluated after deadline still counts when received on time', () => {
    expect(problemScore([s('a', 59, 100, { onTime: true })], 'best').points).toBe(100);
  });
});

describe('rubric', () => {
  const rubric = [{ key: 'a', max: 5 }, { key: 'b', max: 3 }];
  it('sums within bounds', () => expect(rubricTotal(rubric, { a: 4.5, b: 3 })).toBe(7.5));
  it('rejects out of range', () => expect(() => rubricTotal(rubric, { a: 6 })).toThrow());
  it('aggregates', () => {
    expect(aggregateEvaluations([10, 15], 'average')).toBe(12.5);
    expect(aggregateEvaluations([10, 15], 'max')).toBe(15);
    expect(aggregateEvaluations([], 'average')).toBeNull();
  });
});

describe('markRapid (Round 1 rules from the original app)', () => {
  const q = (id: string, type: 'single' | 'multiple', correct: number[], marks = 1000, limit = 20): RapidQuestionKey => ({ id, type, correct, marks, negativeMarks: 250, timeLimitSec: limit });
  const rules = { negativeMarking: false, streakBonusPct: 5 };

  it('weights correct answers by speed: half the points plus half scaled by time left', () => {
    const r = markRapid([q('a', 'single', [1])], new Map([['a', { selected: [1], elapsedMs: 5000 }]]), rules);
    expect(r.breakdown.a!.points).toBe(875); // 1000 × (0.5 + 0.5 × 15/20)
    expect(r.score).toBe(875);
  });

  it('never drops below 55% for a correct answer at the buzzer (min speed ratio 0.1)', () => {
    const r = markRapid([q('a', 'single', [1])], new Map([['a', { selected: [1], elapsedMs: 20000 }]]), rules);
    expect(r.score).toBe(550);
  });

  it('adds (streak − 1) × 5% bonus and resets on a miss — 50 points per step at 1000, as on main', () => {
    const qs = [q('a', 'single', [0]), q('b', 'single', [0]), q('c', 'single', [0]), q('d', 'single', [0])];
    const ans = new Map([
      ['a', { selected: [0], elapsedMs: 0 }],
      ['b', { selected: [0], elapsedMs: 0 }],
      ['c', { selected: [1], elapsedMs: 0 }],
      ['d', { selected: [0], elapsedMs: 0 }],
    ]);
    const r = markRapid(qs, ans, rules);
    expect(r.breakdown.a!.streakBonus).toBe(0);
    expect(r.breakdown.b!.streakBonus).toBe(50);
    expect(r.breakdown.c!.points).toBe(0);
    expect(r.breakdown.d!.streakBonus).toBe(0);
    expect(r.score).toBe(1000 + 1050 + 0 + 1000);
    expect(r.maxStreak).toBe(2);
    expect(r.streak).toBe(1);
  });

  it('needs the exact option set for multi-select; timeouts score zero and count the full limit', () => {
    const qs = [q('a', 'multiple', [0, 2]), q('b', 'multiple', [0, 2]), q('c', 'single', [1])];
    const ans = new Map([
      ['a', { selected: [0], elapsedMs: 1000 }],
      ['b', { selected: [2, 0], elapsedMs: 10000 }],
      ['c', { selected: [], elapsedMs: null }],
    ]);
    const r = markRapid(qs, ans, rules);
    expect(r.breakdown.a!.outcome).toBe('wrong');
    expect(r.breakdown.b!.points).toBe(750);
    expect(r.breakdown.c!.outcome).toBe('unanswered');
    expect(r.timeTakenMs).toBe(1000 + 10000 + 20000);
    expect([r.correct, r.wrong, r.unanswered]).toEqual([1, 1, 1]);
  });

  it('applies negative marks to wrong answers only when enabled', () => {
    const r = markRapid([q('a', 'single', [1])], new Map([['a', { selected: [0], elapsedMs: 100 }]]), { ...rules, negativeMarking: true });
    expect(r.score).toBe(-250);
  });
});
