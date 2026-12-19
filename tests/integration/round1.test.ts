import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, startRound, type Client, type Harness } from '../helpers';
import { RAPID_FIRE } from '../../server/src/seed/questions';

/**
 * Round 1 — Rapid Fire, as played on the original `main` app, now scored by the server:
 * one question at a time, per-question timer, speed points, streak bonus, reveal after locking.
 */
let h: Harness;
let org: Client;
let t1: Client;
let t2: Client;

type Shown = { prompt: string; code: string | null; options: string[] };
// Several questions share a prompt ("What does this print?"), so match on prompt, code and options.
const keyFor = (q: Shown) => RAPID_FIRE.find((x) => x.prompt === q.prompt && (x.code ?? null) === q.code && x.options.join('|') === q.options.join('|'))!.correct;
const wrongFor = (q: Shown) => {
  const right = keyFor(q);
  return [q.options.findIndex((_, i) => !right.includes(i))];
};

beforeAll(async () => {
  h = await createHarness({ teams: 3 });
  org = await h.login('admin');
  t1 = await h.login('anv001');
  t2 = await h.login('anv002');
});
afterAll(async () => h?.close());

describe('one login per team', () => {
  it('team logins sign in; member roster accounts cannot, even with a password', async () => {
    await h.ctx.sql`update users set password_hash = (select password_hash from users where username = 'anv001') where username = 'anv001-1'`;
    const res = await h.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'anv001-1', password: 'test-password-123' }, headers: { 'x-anvay-csrf': '1' } });
    expect(res.statusCode).toBe(401);
    expect(res.body).toMatch(/team login/);
    const me = await t1.get('/api/me/dashboard');
    expect(me.status).toBe(200);
    expect(me.body.team.members.length).toBeGreaterThanOrEqual(2);
    expect(me.body.team.members.every((m: any) => m.name !== me.body.team.name)).toBe(true);
  });

  it('issues one credential per team', async () => {
    const teams = await org.get('/api/admin/teams');
    const list = teams.body.teams ?? teams.body;
    const t = list.find((x: any) => x.code === 'ANV-002');
    expect(t.login.username).toBe('anv002');
    const out = await org.post('/api/admin/teams/credentials', { teamIds: [t.id], resetExisting: true });
    expect(out.status).toBe(200);
    const issued = (out.body.teams ?? out.body)[0].members;
    expect(issued).toHaveLength(1);
    expect(issued[0].username).toBe('anv002');
    const hashes = await h.ctx.sql`select username from users where team_id = ${t.id} and password_hash is not null`;
    expect(hashes.map((r) => r.username)).toEqual(['anv002']);
    // The reset revoked the old session; sign in again with the new password.
    const res = await h.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'anv002', password: issued[0].password }, headers: { 'x-anvay-csrf': '1' } });
    expect(res.statusCode).toBe(200);
    const c = res.cookies.find((x) => x.name === 'anvay_sid')!;
    t2 = {
      get: async (u: string) => { const r = await h.app.inject({ method: 'GET', url: u, headers: { cookie: `anvay_sid=${c.value}` } }); return { status: r.statusCode, body: JSON.parse(r.body) }; },
      post: async (u: string, body: unknown = {}) => { const r = await h.app.inject({ method: 'POST', url: u, payload: body as any, headers: { cookie: `anvay_sid=${c.value}`, 'x-anvay-csrf': '1', 'content-type': 'application/json' } }); return { status: r.statusCode, body: JSON.parse(r.body) }; },
    } as Client;
  });
});

describe('Round 1 — Rapid Fire', () => {
  it('is not served before the round starts', async () => {
    expect((await t1.get('/api/rounds/r1/quiz')).status).toBe(403);
  });

  it('serves one question at a time without the answer key', async () => {
    await startRound(org, 'r1', { mode: 'rapid' });
    const r = await t1.get('/api/rounds/r1/quiz');
    expect(r.status).toBe(200);
    expect(r.body.mode).toBe('rapid');
    expect(r.body.total).toBe(RAPID_FIRE.length);
    expect(r.body.current.index).toBe(0);
    expect(r.body.current.timeLimitSec).toBeGreaterThan(0);
    const raw = JSON.stringify(r.body);
    expect(raw).not.toMatch(/"correct"\s*:\s*\[|explanation/);
    // Reloading keeps the same question and the same start time.
    const again = await t1.get('/api/rounds/r1/quiz');
    expect(again.body.current.id).toBe(r.body.current.id);
    expect(again.body.current.servedAt).toBe(r.body.current.servedAt);
  });

  it('locks an answer, reveals it and scores speed (half points + half by time left)', async () => {
    const q = (await t1.get('/api/rounds/r1/quiz')).body.current;
    h.clock.advance(5000);
    const a = await t1.post(`/api/rounds/r1/quiz/rapid/${q.id}`, { selected: keyFor(q) });
    expect(a.status).toBe(200);
    expect(a.body.outcome).toBe('correct');
    expect(a.body.correct).toEqual(keyFor(q));
    const limit = q.timeLimitSec * 1000;
    const expected = Math.round(Number(q.marks) * (0.5 + (0.5 * (limit - 5000)) / limit) * 100) / 100;
    expect(a.body.points).toBeCloseTo(expected, 1);
    expect(a.body.progress.streak).toBe(1);
    // The same question cannot be answered twice.
    expect((await t1.post(`/api/rounds/r1/quiz/rapid/${q.id}`, { selected: keyFor(q) })).status).toBe(409);
  });

  it('adds a streak bonus for consecutive correct answers and resets it on a miss', async () => {
    let q = (await t1.get('/api/rounds/r1/quiz')).body.current;
    let a = await t1.post(`/api/rounds/r1/quiz/rapid/${q.id}`, { selected: keyFor(q) });
    expect(a.body.progress.streak).toBe(2);
    expect(a.body.streakBonus).toBeCloseTo(Number(q.marks) * 0.05, 2);
    q = (await t1.get('/api/rounds/r1/quiz')).body.current;
    a = await t1.post(`/api/rounds/r1/quiz/rapid/${q.id}`, { selected: wrongFor(q) });
    expect(a.body.outcome).toBe('wrong');
    expect(a.body.points).toBe(0);
    expect(a.body.progress.streak).toBe(0);
    expect(a.body.progress.maxStreak).toBe(2);
  });

  it('times out a question that runs past its limit and moves on', async () => {
    const q = (await t1.get('/api/rounds/r1/quiz')).body.current;
    h.clock.advance(q.timeLimitSec * 1000 + 2000);
    const late = await t1.post(`/api/rounds/r1/quiz/rapid/${q.id}`, { selected: keyFor(q) });
    expect(late.body.timedOut).toBe(true);
    expect(late.body.points).toBe(0);
    const next = (await t1.get('/api/rounds/r1/quiz')).body.current;
    expect(next.id).not.toBe(q.id);
    // A question nobody answers is locked by the server once its time passes.
    h.clock.advance(next.timeLimitSec * 1000 + 2000);
    const after = (await t1.get('/api/rounds/r1/quiz')).body;
    expect(after.current.id).not.toBe(next.id);
    expect(after.answered).toBe(5);
  });

  it('keeps teams independent', async () => {
    const r = await t2.get('/api/rounds/r1/quiz');
    expect(r.body.current.index).toBe(0);
    expect(r.body.answered).toBe(0);
  });

  it('freezes the question timer while the round is paused', async () => {
    const q = (await t2.get('/api/rounds/r1/quiz')).body.current;
    let r = await org.get('/api/admin/rounds/r1');
    const p = await org.post('/api/admin/rounds/r1/action', { action: 'pause', version: r.body.version });
    expect(p.status).toBe(200);
    h.clock.advance(10 * 60_000);
    r = await org.get('/api/admin/rounds/r1');
    expect((await org.post('/api/admin/rounds/r1/action', { action: 'resume', version: r.body.version })).status).toBe(200);
    const a = await t2.post(`/api/rounds/r1/quiz/rapid/${q.id}`, { selected: keyFor(q) });
    expect(a.body.timedOut).toBe(false);
    expect(a.body.outcome).toBe('correct');
  });

  it('finishes when every question is locked and records the result', async () => {
    for (;;) {
      const s = (await t1.get('/api/rounds/r1/quiz')).body;
      if (s.finalised) {
        expect(s.progress.correct).toBeGreaterThan(2);
        break;
      }
      const a = await t1.post(`/api/rounds/r1/quiz/rapid/${s.current.id}`, { selected: keyFor(s.current) });
      expect(a.status).toBe(200);
    }
    const prog = await org.get('/api/admin/rounds/r1/quiz/progress');
    const row = prog.body.teams.find((t: any) => t.code === 'ANV-001');
    expect(row.state).toBe('finished');
    expect(row.answered).toBe(RAPID_FIRE.length);
    expect(row.score).toBeGreaterThan(0);
    const [res] = await h.ctx.sql`select score, max_streak, time_taken_ms from quiz_results r join teams t on t.id = r.team_id where t.code = 'ANV-001'`;
    expect(Number(res!.score)).toBe(row.score);
    expect(res!.max_streak).toBeGreaterThanOrEqual(RAPID_FIRE.length - 7);
    expect(Number(res!.time_taken_ms)).toBeGreaterThan(0);
  });

  it('finalises unfinished teams when the round ends', async () => {
    const r = await org.get('/api/admin/rounds/r1');
    expect((await org.post('/api/admin/rounds/r1/action', { action: 'end', version: r.body.version })).status).toBe(200);
    const prog = await org.get('/api/admin/rounds/r1/quiz/progress');
    expect(prog.body.teams.every((t: any) => t.state === 'finished')).toBe(true);
    const t2row = prog.body.teams.find((t: any) => t.code === 'ANV-002');
    expect(t2row.correct).toBe(1);
  });
});
