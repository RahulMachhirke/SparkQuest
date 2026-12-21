import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, startRound, type Client, type Harness } from '../helpers';
import { importQuestions } from '../../server/src/services/content';
import { answerLive, LEAD_MS, LIVE_GRACE_MS } from '../../server/src/services/live-quiz';

let h: Harness;
let admin: Client;
const live = async () => (await admin.get('/api/admin/rounds/r1/live')).body;
const next = async () => admin.post('/api/admin/rounds/r1/live/next', { step: (await live()).step });
const users: string[] = [];
const answer = async (i: number, at: Date) => answerLive(h.ctx, 'r1', h.teams[i]!.id, users[i]!, (await live()).question.id, [1], at);
const after = (iso: string, ms: number) => new Date(Date.parse(iso) + ms);

beforeAll(async () => {
  h = await createHarness({ teams: 4 });
  admin = await h.login('admin');
  for (const t of h.teams) users.push((await h.ctx.sql`select id from users where team_id = ${t.id} and team_login`)[0]!.id);
  const q = { type: 'single', options: ['a', 'b'], correct: [1], timeLimitSec: 20, marks: 10, negativeMarks: 0 };
  await importQuestions(h.ctx, { id: null, role: 'system' }, 'r1', [{ ...q, prompt: 'One?' }, { ...q, prompt: 'Two?' }], true);
  await startRound(admin, 'r1');
  for (let i = 1; i <= 4; i++) await (await h.login(`anv00${i}`)).get('/api/rounds/r1/quiz');
});
afterAll(async () => h?.close());

describe('answer times when the database is slow', () => {
  it('scores by arrival, not by when the answer was saved', async () => {
    const { opensAt } = await live();
    h.clock.advance(LEAD_MS + 12_000);
    await answer(0, after(opensAt, 5000));
    await answer(1, after(opensAt, 5000));
    await expect(answer(2, after(opensAt, -1))).rejects.toThrow(/not open/);
    expect((await next()).status).toBe(200);
    const { standings } = await live();
    expect(standings.slice(0, 2).map((s: any) => s.score)).toEqual([875, 875]);
  });

  it('after an early close, takes only what arrived before it', async () => {
    const { closesAt } = await live();
    await expect(answer(2, after(closesAt, LIVE_GRACE_MS + 1))).rejects.toThrow(/closed/);
    await answer(2, after(closesAt, LIVE_GRACE_MS - 1));
    expect((await live()).answered).toBe(3);
  });

  it('after time runs out, takes an answer that arrived in time and refuses a late one', async () => {
    await next();
    await next();
    const { closesAt, index } = await live();
    expect(index).toBe(1);
    h.clock.advance(LEAD_MS + 20_000 + LIVE_GRACE_MS + 500);
    expect((await live()).phase).toBe('reveal');
    await answer(3, after(closesAt, -100));
    await expect(answer(2, after(closesAt, LIVE_GRACE_MS + 1))).rejects.toThrow(/closed/);
    await next();
    await expect(answer(1, after(closesAt, -100))).rejects.toThrow(/not running/);
  });
});
