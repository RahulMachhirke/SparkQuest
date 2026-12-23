import { afterAll, beforeAll, expect, it } from 'vitest';
import { createHarness, startRound, type Client, type Harness } from '../helpers';
import { importQuestions } from '../../server/src/services/content';
import { AUTO_BOARD_MS, AUTO_REVEAL_MS, LEAD_MS } from '../../server/src/services/live-quiz';

const Q = (prompt: string) => ({ type: 'single', prompt, options: ['a', 'b', 'c', 'd'], correct: [1], timeLimitSec: 10, marks: 10, negativeMarks: 0 });

let h: Harness;
let host: Client;
const screen = async () => (await host.get('/api/admin/rounds/r1/live')).body;
const auto = (on: boolean) => host.post('/api/admin/rounds/r1/live/autoplay', { on });
const act = async (action: string) => host.post('/api/admin/rounds/r1/action', { action, version: (await host.get('/api/admin/rounds/r1')).body.version });

beforeAll(async () => {
  h = await createHarness({ teams: 2 });
  host = await h.login('admin');
  await importQuestions(h.ctx, { id: null, role: 'system' }, 'r1', [Q('One'), Q('Two')], true);
  await startRound(host, 'r1');
});
afterAll(async () => h?.close());

it('is off by default: the answer stays up until the host clicks Next', async () => {
  h.clock.advance(LEAD_MS + 11_000);
  expect(await screen()).toMatchObject({ phase: 'reveal', autoplay: false, autoAt: null });
  h.clock.advance(60_000);
  expect((await screen()).phase).toBe('reveal');
});

it('when on, shows the answer and the top 10 for 5 seconds each, then moves on by itself', async () => {
  const s = (await auto(true)).body;
  expect(s).toMatchObject({ phase: 'reveal', autoplay: true }); // turning it on gives the answer its full 5 seconds
  const wait = Date.parse(s.autoAt) - h.clock.now().getTime();
  expect(wait).toBeGreaterThan(AUTO_REVEAL_MS - 500);
  expect(wait).toBeLessThanOrEqual(AUTO_REVEAL_MS);
  h.clock.advance(AUTO_REVEAL_MS - 100);
  expect((await screen()).phase).toBe('reveal');
  h.clock.advance(100);
  expect((await screen()).phase).toBe('leaderboard');
  h.clock.advance(AUTO_BOARD_MS);
  expect(await screen()).toMatchObject({ phase: 'question', index: 1, autoAt: null });
});

it('does not move on while the round is paused, and gives the screen its full time after Resume', async () => {
  h.clock.advance(LEAD_MS + 11_000);
  expect((await screen()).phase).toBe('reveal');
  await act('pause');
  h.clock.advance(60_000);
  expect((await screen()).phase).toBe('reveal');
  await act('resume');
  h.clock.advance(AUTO_REVEAL_MS - 100);
  expect((await screen()).phase).toBe('reveal');
});

it('ends the quiz by itself after the last answer', async () => {
  h.clock.advance(100);
  expect((await screen()).phase).toBe('finished');
  expect((await host.get('/api/admin/rounds/r1')).body.status).toBe('ended');
});

it('only the admin can switch it', async () => {
  const team = await h.login('anv001');
  expect((await team.post('/api/admin/rounds/r1/live/autoplay', { on: false })).status).toBe(403);
});
