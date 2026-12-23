import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, startRound, type Client, type Harness } from '../helpers';
import { importQuestions } from '../../server/src/services/content';
import { LEAD_MS } from '../../server/src/services/live-quiz';

let h: Harness;
let admin: Client;
const t: Client[] = [];
const team = async (i: number) => (await t[i]!.get('/api/rounds/r1/quiz')).body;
const screen = async () => (await admin.get('/api/admin/rounds/r1/live')).body;
const next = async () => admin.post('/api/admin/rounds/r1/live/next', { step: (await screen()).step });
const freeze = (frozen: boolean) => admin.post('/api/admin/leaderboard/freeze', { frozen });
const visibility = (v: string) => h.ctx.sql`update competition set config = config || jsonb_build_object('leaderboard', coalesce(config->'leaderboard', '{}') || jsonb_build_object('participantVisibility', ${v}::text)) where id = 1`;

beforeAll(async () => {
  h = await createHarness({ teams: 3 });
  admin = await h.login('admin');
  for (let i = 1; i <= 3; i++) t.push(await h.login(`anv00${i}`));
  const q = { type: 'single', options: ['a', 'b'], correct: [1], timeLimitSec: 20, marks: 10, negativeMarks: 0 };
  await importQuestions(h.ctx, { id: null, role: 'system' }, 'r1', [{ ...q, prompt: 'One?' }, { ...q, prompt: 'Two?' }], true);
  await startRound(admin, 'r1');
  await Promise.all(t.map((c) => c.get('/api/rounds/r1/quiz')));
  h.clock.advance(LEAD_MS + 1000);
});
afterAll(async () => h?.close());

describe('live quiz under pressure', () => {
  it('lets a team answer while the host closes the question, without a deadlock', async () => {
    // A slow insert keeps the answer open while the click arrives, as on a busy server.
    await h.ctx.sql.unsafe(`
      create function slow_answer() returns trigger language plpgsql as $$ begin perform pg_sleep(0.4); return new; end $$;
      create trigger slow_answer before insert on quiz_answers for each row execute function slow_answer()`);
    try {
      const { step, question } = await screen();
      const answer = t[0]!.post(`/api/rounds/r1/quiz/live/${question.id}`, { selected: [1] });
      await new Promise((r) => setTimeout(r, 150));
      const click = admin.post('/api/admin/rounds/r1/live/next', { step });
      expect((await Promise.all([answer, click])).map((r) => r.status)).toEqual([200, 200]);
    } finally {
      await h.ctx.sql.unsafe('drop trigger slow_answer on quiz_answers; drop function slow_answer()');
    }
    expect(await screen()).toMatchObject({ phase: 'reveal', answered: 1 });
  });

  it.each([
    ['frozen', () => freeze(true), () => freeze(false)],
    ['hidden', () => visibility('hidden'), () => visibility('published_rounds')],
  ])('shows no places on any quiz screen while the leaderboard is %s', async (why, on, off) => {
    const before = (await team(0)).me;
    expect(before).toMatchObject({ rank: 1 });
    await on();
    try {
      for (const s of [await team(0), await screen()]) expect(s).toMatchObject({ standingsHidden: why, standings: [] });
      expect((await team(0)).me).toMatchObject({ rank: null, moved: 0, score: before.score }); // own points stay
    } finally {
      await off();
    }
    expect(await team(0)).toMatchObject({ standingsHidden: null, me: { rank: 1 } });
    expect((await screen()).standings).toHaveLength(3);
  });

  it('keeps places hidden through the leaderboard step and the end of the quiz', async () => {
    await freeze(true);
    expect((await next()).body).toMatchObject({ phase: 'leaderboard', standings: [] });
    expect(await team(1)).toMatchObject({ phase: 'leaderboard', standings: [], me: { rank: null } });
    await next(); await next(); await next();
    expect(await team(1)).toMatchObject({ phase: 'finished', standings: [], me: { rank: null } });
    await freeze(false);
    expect((await team(1)).standings).toHaveLength(3);
  });
});

describe('changing a score by hand', () => {
  const scoreOf = async (i: number) => (await admin.get('/api/admin/leaderboard/r1')).body.rows.find((r: any) => r.teamId === h.teams[i]!.id).score;
  const set = (score: number) => admin.post('/api/admin/scores/set', { roundKey: 'r1', teamId: h.teams[2]!.id, score, reason: 'Clicked twice' });

  it('applies "set to 500" once when it arrives several times together', async () => {
    const r = await Promise.all([1, 2, 3, 4, 5].map(() => set(500)));
    expect(r.map((x) => x.status).sort()).toEqual([200, 400, 400, 400, 400]);
    expect(await scoreOf(2)).toBe(500);
  });

  it('still allows that change to be undone', async () => {
    const [a] = await h.ctx.sql`select id from score_adjustments where team_id = ${h.teams[2]!.id} and voided_at is null`;
    const undo = () => admin.post(`/api/admin/scores/adjust/${a!.id}/void`, { reason: 'Wrong team' });
    expect((await Promise.all([undo(), undo()])).map((x) => x.status).sort()).toEqual([200, 404]);
    expect(await scoreOf(2)).toBe(0);
  });
});
