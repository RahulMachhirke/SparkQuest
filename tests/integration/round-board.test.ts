import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, startRound, type Client, type Harness } from '../helpers';
import { importQuestions } from '../../server/src/services/content';
import { LEAD_MS } from '../../server/src/services/live-quiz';

let h: Harness;
let admin: Client;
const t: Client[] = [];
const id = (i: number) => h.teams[i]!.id;
const board = async () => (await t[0]!.get('/api/leaderboard')).body;
const codes = (b: any) => b.rows.map((r: any) => r.code.slice(-1)).join('');
const of = (b: any, i: number) => b.rows.find((r: any) => r.teamId === id(i));
const screen = async () => (await admin.get('/api/admin/rounds/r1/live')).body;
const next = async () => admin.post('/api/admin/rounds/r1/live/next', { step: (await screen()).step });
const answer = async (i: number, pick: number) => t[i]!.post(`/api/rounds/r1/quiz/live/${(await screen()).question.id}`, { selected: [pick] });

beforeAll(async () => {
  h = await createHarness({ teams: 4 });
  admin = await h.login('admin');
  for (let i = 1; i <= 4; i++) t.push(await h.login(`anv00${i}`));
  const q = { type: 'single', options: ['a', 'b'], correct: [1], timeLimitSec: 20, marks: 10, negativeMarks: 0 };
  await importQuestions(h.ctx, { id: null, role: 'system' }, 'r1', [{ ...q, prompt: 'One?' }, { ...q, prompt: 'Two?' }], true);
});
afterAll(async () => h?.close());

describe('one leaderboard per round', () => {
  it('is empty before any round starts', async () => {
    expect(await board()).toMatchObject({ round: null, rows: [] });
  });

  it('updates live during Round 1, without giving away the open question', async () => {
    await startRound(admin, 'r1');
    await Promise.all(t.map((c) => c.get('/api/rounds/r1/quiz')));
    h.clock.advance(LEAD_MS + 1000);
    await answer(3, 1);
    expect(of(await board(), 3).score).toBe(0);
    h.clock.advance(2000);
    await answer(1, 1);
    h.clock.advance(2000);
    await answer(0, 1);
    await answer(2, 0); // wrong; everyone has answered, so the question closes
    const b = await board();
    expect(b).toMatchObject({ round: { key: 'r1' }, running: true });
    expect(codes(b)).toBe('4213');
    expect(b.rows[0].score).toBeGreaterThan(b.rows[1].score);
  });

  it('lets an admin add, subtract and replace points, during the game, with a reason', async () => {
    const before = of(await board(), 2).score;
    const post = (url: string, body: any, as = admin) => as.post(url, { roundKey: 'r1', teamId: id(2), reason: 'Connection failed', ...body });
    expect((await post('/api/admin/scores/adjust', { points: 1500, kind: 'bonus' }, t[2])).status).toBe(403);
    expect((await post('/api/admin/scores/set', { score: 5 }, t[2])).status).toBe(403);
    expect((await post('/api/admin/scores/set', { score: 5, reason: '' })).status).toBe(400);
    expect((await post('/api/admin/scores/adjust', { points: 1500, kind: 'bonus' })).status).toBe(200);
    expect(of(await board(), 2)).toMatchObject({ score: before + 1500, rank: 1 });
    expect((await post('/api/admin/scores/adjust', { points: -200, kind: 'penalty' })).status).toBe(200);
    expect((await post('/api/admin/scores/set', { score: 700 })).status).toBe(200);
    expect((await post('/api/admin/scores/set', { score: 700 })).status).toBe(400); // already 700
    expect(of(await board(), 2)).toMatchObject({ score: 700, earned: 0, adjustment: 700 });
    // The team's quiz screen agrees with the leaderboard.
    expect((await t[2]!.get('/api/rounds/r1/quiz')).body.me).toMatchObject({ score: 700 });
    const log = await h.ctx.sql`select data from audit_events where action = 'score.adjust'`;
    expect(log).toHaveLength(3);
  });

  it('keeps the same scores once the round has ended', async () => {
    const during = await board();
    await next(); await next(); await next(); await next();
    const after = await board();
    expect(after).toMatchObject({ round: { key: 'r1', status: 'ended' }, running: false });
    expect(after.rows.map((r: any) => [r.code, r.score])).toEqual(during.rows.map((r: any) => [r.code, r.score]));
  });

  it('Round 2 starts a new board: scores from 0, order kept, then new scores move teams', async () => {
    const r1 = codes(await board());
    expect(r1).toBe('4213');
    await startRound(admin, 'r2');
    let b = await board();
    expect(b.round.key).toBe('r2');
    expect(b.rows.every((r: any) => r.score === 0)).toBe(true);
    expect(codes(b)).toBe(r1);
    expect(b.rows.map((r: any) => r.rank)).toEqual([1, 2, 3, 4]);
    await admin.post('/api/admin/scores/set', { roundKey: 'r2', teamId: id(2), score: 30, reason: 'First to score' });
    b = await board();
    expect(codes(b)).toBe('3421');
    // Round 1 is untouched, and the admin can still open its table.
    expect(of((await admin.get('/api/admin/leaderboard/r1')).body, 2).score).toBe(700);
  });

  it('shows the combined board to admins only', async () => {
    const all = (await admin.get('/api/admin/leaderboard')).body;
    const row = all.rows.find((r: any) => r.teamId === id(2));
    expect(row.roundScores).toMatchObject({ r1: 700, r2: 30 });
    expect((await t[0]!.get('/api/admin/leaderboard')).status).toBe(403);
    expect((await t[0]!.get('/api/admin/leaderboard/r1')).status).toBe(403);
    for (const url of ['/api/leaderboard', '/api/public/leaderboard', '/api/public/projector']) expect(JSON.stringify((await t[0]!.get(url)).body)).not.toContain('roundScores');
  });

  it('freezes what teams see while scoring goes on', async () => {
    await admin.post('/api/admin/leaderboard/freeze', { frozen: true });
    await admin.post('/api/admin/scores/adjust', { roundKey: 'r2', teamId: id(0), points: 99, kind: 'bonus', reason: 'While frozen' });
    const b = await board();
    expect(b.frozen).toBe(true);
    expect(of(b, 0).score).toBe(0);
    await admin.post('/api/admin/leaderboard/freeze', { frozen: false });
    expect(of(await board(), 0).score).toBe(99);
  });
});
