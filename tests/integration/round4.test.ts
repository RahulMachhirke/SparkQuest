import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Client, type Harness } from '../helpers';

/** Round 4 — pen and paper: faculty mark papers, an admin types one total per team. */
let h: Harness;
let org: Client;
let team: Client;
let ids: Record<string, string>;

const row = async (c: Client, code: string, admin = true) => {
  const lb = await c.get(admin ? '/api/admin/leaderboard' : '/api/leaderboard');
  const found = lb.body.rows.find((r: any) => r.code === code);
  // Teams get one round's board; give it the shape of the combined one.
  return admin || !found ? found : { roundScores: { [lb.body.round.key]: found.score } };
};

beforeAll(async () => {
  h = await createHarness({ teams: 3 });
  org = await h.login('admin');
  team = await h.login('anv001');
  ids = Object.fromEntries(h.teams.map((t) => [t.code, t.id]));
});
afterAll(async () => h?.close());

describe('Round 4 marks table', () => {
  it('lists every verified team with no marks, out of 20 by default', async () => {
    const s = await org.get('/api/admin/rounds/r4/marks');
    expect(s.status).toBe(200);
    expect(s.body.maxMarks).toBe(20);
    expect(s.body.teams).toHaveLength(3);
    expect(s.body.teams.every((t: any) => t.marks === null)).toBe(true);
  });

  it('is for staff only', async () => {
    expect((await team.get('/api/admin/rounds/r4/marks')).status).toBe(403);
    expect((await team.put('/api/admin/rounds/r4/marks', { marks: [{ teamId: ids['ANV-001'], marks: 20 }] })).status).toBe(403);
  });

  it('rejects marks outside 0..max and leaves nothing half-saved', async () => {
    const res = await org.put('/api/admin/rounds/r4/marks', { marks: [{ teamId: ids['ANV-001'], marks: 12 }, { teamId: ids['ANV-002'], marks: 21 }] });
    expect(res.status).toBe(400);
    const s = await org.get('/api/admin/rounds/r4/marks');
    expect(s.body.teams.every((t: any) => t.marks === null)).toBe(true);
  });

  it('saves marks without starting the round and scores them straight away for staff', async () => {
    const res = await org.put('/api/admin/rounds/r4/marks', { marks: [{ teamId: ids['ANV-001'], marks: 14.5 }, { teamId: ids['ANV-002'], marks: 9 }] });
    expect(res.status).toBe(200);
    expect(res.body.saved).toBe(2);
    expect((await row(org, 'ANV-001')).roundScores.r4).toBe(14.5);
    // Not published yet: participants don't see it.
    expect((await row(team, 'ANV-001', false))?.roundScores?.r4 ?? null).toBeNull();
  });

  it('a correction replaces the mark instead of being averaged in, and unchanged values are skipped', async () => {
    const admin = await h.login('admin2');
    const res = await admin.put('/api/admin/rounds/r4/marks', { marks: [{ teamId: ids['ANV-001'], marks: 16 }, { teamId: ids['ANV-002'], marks: 9 }] });
    expect(res.body.saved).toBe(1);
    expect((await row(org, 'ANV-001')).roundScores.r4).toBe(16);
    const [{ n }] = await h.ctx.sql`select count(*)::int n from manual_evaluations e join rounds r on r.id = e.round_id where r.key = 'r4' and e.team_id = ${ids['ANV-001']}`;
    expect(n).toBe(1);
    const audit = await h.ctx.sql`select data from audit_events where action = 'marks.save' order by id desc limit 1`;
    expect(JSON.stringify(audit[0].data)).toContain('"from":14.5');
  });

  it('publishes in one step, then locks marks until unpublished', async () => {
    const r = (await org.get('/api/admin/rounds/r4')).body;
    expect((await org.post('/api/admin/rounds/r4/marks/publish', { version: r.version })).status).toBe(200);
    expect((await org.get('/api/admin/rounds/r4')).body.status).toBe('published');
    expect((await row(team, 'ANV-001', false)).roundScores.r4).toBe(16);
    expect((await org.put('/api/admin/rounds/r4/marks', { marks: [{ teamId: ids['ANV-001'], marks: 1 }] })).status).toBe(409);

    const r2 = (await org.get('/api/admin/rounds/r4')).body;
    expect((await org.post('/api/admin/rounds/r4/action', { action: 'unpublish', version: r2.version })).status).toBe(200);
    expect((await org.put('/api/admin/rounds/r4/marks', { marks: [{ teamId: ids['ANV-001'], marks: 17 }] })).status).toBe(200);
    const r3 = (await org.get('/api/admin/rounds/r4')).body;
    expect((await org.post('/api/admin/rounds/r4/marks/publish', { version: r3.version })).status).toBe(200);
    expect((await row(team, 'ANV-001', false)).roundScores.r4).toBe(17);
  });

  it('refuses marks on rounds that are not pen and paper', async () => {
    expect((await org.get('/api/admin/rounds/r2/marks')).status).toBe(400);
  });
});
