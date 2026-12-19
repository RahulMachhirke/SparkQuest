import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, startRound, type Client, type Harness } from '../helpers';
import { livePoints } from '../../server/src/domain/scoring';
import { importQuestions } from '../../server/src/services/content';
import { LEAD_MS } from '../../server/src/services/live-quiz';
import { verifyScores } from '../../server/src/services/scores';

const Q = (prompt: string, correct: number[], timeLimitSec = 20) => ({ type: correct.length > 1 ? 'multiple' : 'single', prompt, options: ['a', 'b', 'c', 'd'], correct, timeLimitSec, marks: 10, negativeMarks: 0 });

let h: Harness;
let host: Client;
const t: Client[] = [];
const team = async (i: number) => (await t[i]!.get('/api/rounds/r1/quiz')).body;
const screen = async () => (await host.get('/api/admin/rounds/r1/live')).body;
const next = async () => host.post('/api/admin/rounds/r1/live/next', { step: (await screen()).step });
const answer = async (i: number, selected: number[], qid?: string) => t[i]!.post(`/api/rounds/r1/quiz/live/${qid ?? (await screen()).question.id}`, { selected });
const act = async (action: string) => host.post('/api/admin/rounds/r1/action', { action, version: (await host.get('/api/admin/rounds/r1')).body.version });

beforeAll(async () => {
  h = await createHarness({ teams: 15 });
  host = await h.login('admin');
  for (let i = 1; i <= 15; i++) t.push(await h.login(`anv${String(i).padStart(3, '0')}`));
  await importQuestions(h.ctx, { id: null, role: 'system' }, 'r1', [Q('First question', [1]), Q('Second question', [0, 2], 30), Q('Third question', [3])], true);
});
afterAll(async () => h?.close());

it('limits password guessing per team, not per network', async () => {
  // beforeAll already signed in 16 accounts from one address.
  const guess = () => h.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'nobody', password: 'x' }, headers: { 'x-anvay-csrf': '1' } });
  let last = 0;
  for (let i = 0; i < 13; i++) last = (await guess()).statusCode;
  expect(last).toBe(429);
});

it('scores speed the way Kahoot does', () => {
  expect(livePoints(0, 20)).toBe(1000);
  expect(livePoints(499, 20)).toBe(1000);
  expect(livePoints(5000, 20)).toBe(875);
  expect(livePoints(10_000, 20)).toBe(750);
  expect(livePoints(20_000, 20)).toBe(500);
  expect(livePoints(25_000, 20)).toBe(500);
});

describe('live quiz with 15 teams', () => {
  it('shows every team the same question with one shared timer and no answer key', async () => {
    expect((await t[0]!.get('/api/rounds/r1/quiz')).status).toBe(403);
    await startRound(host, 'r1');
    const all = await Promise.all(t.map((_, i) => team(i)));
    expect(new Set(all.map((s) => s.question.id)).size).toBe(1);
    expect(new Set(all.map((s) => s.closesAt)).size).toBe(1);
    expect(all[0]).toMatchObject({ phase: 'question', index: 0, total: 3, reveal: null, result: null });
    expect(JSON.stringify(all[0]) + JSON.stringify(await screen())).not.toMatch(/"correct":\[|explanation/);
    expect((await screen()).joined).toBe(15);
  });

  it('refuses answers before the question opens', async () => {
    expect((await answer(0, [1])).status).toBe(409);
    h.clock.advance(LEAD_MS);
  });

  it('keeps answers secret while the question is open', async () => {
    h.clock.advance(5000);
    const a = await answer(0, [1]);
    expect(a.body).toEqual({ accepted: true });
    expect((await answer(0, [2])).status).toBe(409); // no second try
    expect((await answer(1, [0, 1])).status).toBe(400); // single choice
    const s = await screen();
    expect(s).toMatchObject({ phase: 'question', answered: 1, reveal: null });
    expect(s.standings.every((r: any) => r.score === 0)).toBe(true);
    expect(await team(0)).toMatchObject({ selected: [1], result: null });
  });

  it('closes as soon as all 15 have answered, even when the rest answer at the same moment', async () => {
    h.clock.advance(5000);
    const r = await Promise.all(t.slice(1).map((_, i) => answer(i + 1, i === 0 ? [0] : [1])));
    expect(r.every((x) => x.status === 200)).toBe(true);
    const s = await screen();
    expect(s).toMatchObject({ phase: 'reveal', answered: 15 });
    expect(s.reveal).toMatchObject({ correct: [1], counts: [1, 14, 0, 0] });
    const first = (await team(0)).result;
    expect(first.outcome).toBe('correct');
    expect(first.points).toBeGreaterThanOrEqual(860);
    expect(first.points).toBeLessThanOrEqual(875);
    expect((await team(1)).result).toEqual({ outcome: 'wrong', points: 0 });
    expect((await team(2)).result.points).toBeLessThan(first.points);
    expect((await team(0)).me.rank).toBe(1);
    expect((await team(1)).me.rank).toBe(15);
  });

  it('only the host moves on, and a double click moves once', async () => {
    const { step } = await screen();
    expect((await t[0]!.post('/api/admin/rounds/r1/live/next', { step })).status).toBe(403);
    const both = await Promise.all([1, 2].map(() => host.post('/api/admin/rounds/r1/live/next', { step })));
    expect(both.map((x) => x.status).sort()).toEqual([200, 409]);
    const s = await team(5);
    expect(s.phase).toBe('leaderboard');
    expect(s.standings).toHaveLength(5);
    expect(s.standings[0]).toMatchObject({ code: 'ANV-001', rank: 1 });
  });

  it('marks multi-select on the exact set, freezes on pause, and closes when time runs out', async () => {
    await next();
    h.clock.advance(LEAD_MS + 6000);
    expect((await answer(1, [2, 0])).status).toBe(200); // exact set, any order
    expect((await answer(2, [0])).status).toBe(200); // incomplete
    expect((await act('pause')).status).toBe(200);
    h.clock.advance(10 * 60_000);
    expect((await screen()).phase).toBe('question');
    expect((await answer(3, [0, 2])).status).toBe(409);
    expect((await next()).status).toBe(409);
    expect((await act('resume')).status).toBe(200);
    h.clock.advance(9000); // about 15 s used in total
    expect((await answer(3, [0, 2])).status).toBe(200);
    h.clock.advance(17_000);
    expect((await answer(4, [0, 2])).status).toBe(409); // late
    const s = await screen();
    expect(s).toMatchObject({ phase: 'reveal', answered: 3 });
    const [a, b, c, d] = await Promise.all([1, 2, 3, 4].map(team));
    expect(a.result.outcome).toBe('correct');
    expect(Math.abs(a.result.points - 900)).toBeLessThan(15);
    expect(b.result).toEqual({ outcome: 'wrong', points: 0 });
    expect(c.result.outcome).toBe('correct');
    expect(Math.abs(c.result.points - 750)).toBeLessThan(25); // the ten-minute pause cost nothing
    expect(d.result).toEqual({ outcome: 'unanswered', points: 0 });
    expect(s.standings[0].code).toBe('ANV-004');
    expect(a.me).toMatchObject({ rank: 2, moved: 13 });
  });

  it('finishes after the last question and stores the same scores on the server', async () => {
    await next(); // leaderboard
    await next(); // question 3
    h.clock.advance(LEAD_MS + 100);
    await answer(1, [3]);
    expect((await next()).body.phase).toBe('reveal'); // host closes early
    const end = await next();
    expect(end.body).toMatchObject({ phase: 'finished', round: { status: 'ended' } });
    const s = await team(9);
    expect(s.standings).toHaveLength(15);
    expect(s.standings[0].code).toBe('ANV-002');
    const stored = await h.ctx.sql`select t.code, q.score::float8 score from quiz_results q join teams t on t.id = q.team_id`;
    expect(Object.fromEntries(stored.map((r) => [r.code, r.score]))).toEqual(Object.fromEntries(s.standings.map((r: any) => [r.code, r.score])));
    expect((await verifyScores(h.ctx.sql)).mismatches).toEqual([]);
    expect((await answer(0, [3], s.question.id)).status).toBe(409);
  });

  it('can be reset and played again, but not while its results are published', async () => {
    const reset = async (as = host) => as.post('/api/admin/rounds/r1/reset', { version: (await host.get('/api/admin/rounds/r1')).body.version });
    const [bonus] = await h.ctx.sql`
      insert into score_adjustments (round_id, team_id, points, kind, reason, created_by)
      select r.id, t.id, 50, 'bonus', 'practice bonus', u.id from rounds r, teams t, users u where r.key = 'r1' and t.code = 'ANV-001' and u.username = 'admin' returning id`;
    expect((await reset(t[0]!)).status).toBe(403);
    await act('review');
    await act('publish');
    expect((await reset()).status).toBe(409);
    await act('unpublish');
    expect((await reset()).status).toBe(200);
    expect((await host.get('/api/admin/rounds/r1')).body.status).toBe('ready');
    const [left] = await h.ctx.sql`select (select count(*)::int from quiz_answers) a, (select count(*)::int from quiz_results) r, (select count(*)::int from round_scores) s, (select count(*)::int from questions q join rounds x on x.id = q.round_id where x.key = 'r1') q`;
    expect(left).toEqual({ a: 0, r: 0, s: 0, q: 3 });
    expect((await h.ctx.sql`select voided_at from score_adjustments where id = ${bonus!.id}`)[0]!.voided_at).not.toBeNull();
    expect((await reset()).status).toBe(409); // nothing to reset yet

    expect((await act('start')).status).toBe(200);
    h.clock.advance(LEAD_MS + 100);
    expect(await team(0)).toMatchObject({ phase: 'question', index: 0, selected: null, me: { score: 0 } });
    expect((await answer(0, [1])).status).toBe(200);
    expect((await reset()).status).toBe(200); // also in the middle of a game
  });
});
