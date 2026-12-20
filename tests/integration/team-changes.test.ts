import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Client, type Harness } from '../helpers';
import { importQuestions } from '../../server/src/services/content';
import { LEAD_MS } from '../../server/src/services/live-quiz';

let h: Harness;
let admin: Client;
const round = async () => (await admin.get('/api/admin/rounds/r1')).body;
const act = async (action: string) => admin.post('/api/admin/rounds/r1/action', { action, version: (await round()).version });
const team = async (code: string) => (await admin.get('/api/admin/teams')).body.find((t: any) => t.code === code);
const names = (t: any) => t.members.filter((m: any) => m.active).map((m: any) => m.name);
const live = async () => (await admin.get('/api/admin/rounds/r1/live')).body;
const board = async () => (await admin.get('/api/admin/leaderboard/r1')).body.rows.map((r: any) => r.code);
const add = (teamName: string, verify: boolean) =>
  admin.post('/api/admin/teams', { teamName, college: 'VIT, Pune', isHostCollege: false, contactEmail: 'a@example.com', contactPhone: '9876543210', members: [{ name: 'Asha Rao' }, { name: 'Dev Shah' }], verify });

beforeAll(async () => {
  h = await createHarness({ teams: 3 });
  admin = await h.login('admin');
  await importQuestions(h.ctx, { id: null, role: 'system' }, 'r1', [{ type: 'single', options: ['a', 'b'], correct: [1], timeLimitSec: 20, marks: 10, negativeMarks: 0, prompt: 'One?' }], true);
  await admin.post('/api/admin/config/confirm');
  await admin.patch('/api/admin/rounds/r1', { config: { confirmed: true }, version: (await round()).version });
  expect((await act('ready')).status).toBe(200);
});
afterAll(async () => h?.close());

describe('changing teams', () => {
  it('lets a team verified after "Mark ready" into the round, but not an unverified one', async () => {
    const late = (await add('Late Comers', true)).body;
    const pending = (await add('Not Yet', false)).body;
    const codes = (await round()).entries.map((e: any) => e.code);
    expect(codes).toContain(late.code);
    expect(codes).not.toContain(pending.code);
    await admin.patch(`/api/admin/teams/${pending.id}`, { status: 'verified' });
    expect((await round()).entries).toHaveLength(5);
  });

  it('edits name, college and members, keeping login and leader rules', async () => {
    const before = await team(h.teams[0]!.code);
    const [first, ...rest] = before.members;
    const url = `/api/admin/teams/${before.id}`;
    const members = [{ id: rest[0].id, name: 'Renamed Member' }, { name: 'Brand New' }];
    expect((await admin.patch(url, { name: 'Better Name', college: 'New College', members })).status).toBe(200);
    const after = await team(before.code);
    expect(after).toMatchObject({ name: 'Better Name', college: 'New College', login: { username: before.login.username, hasCredentials: true } });
    expect(names(after)).toEqual(['Renamed Member', 'Brand New']);
    expect(after.members.filter((m: any) => m.active && m.isLeader).map((m: any) => m.name)).toEqual(['Renamed Member']);

    // Nothing is half-saved when the list is refused.
    expect((await admin.patch(url, { name: 'Other', members: [{ name: 'Only One' }] })).status).toBe(400);
    expect((await admin.patch(url, { name: 'Other', members: [{ id: first.id, name: 'Back Again' }, { name: 'Someone' }] })).status).toBe(409);
    expect((await admin.patch(url, { name: 'late comers' })).status).toBe(409);
    expect((await team(before.code)).name).toBe('Better Name');
    const player = await h.login('anv002');
    expect((await player.patch(url, { name: 'Hacked' })).status).toBe(403);
  });

  it('takes a withdrawn team out during the quiz and brings it back with its score', async () => {
    const a = await h.login('anv002');
    const b = await h.login('anv003');
    expect((await act('start')).status).toBe(200);
    await Promise.all([a, b].map((c) => c.get('/api/rounds/r1/quiz')));
    h.clock.advance(LEAD_MS + 1000);
    const q = (await live()).question.id;
    const { id, code } = h.teams[2]!;
    expect((await b.post(`/api/rounds/r1/quiz/live/${q}`, { selected: [1] })).status).toBe(200);
    await admin.patch(`/api/admin/teams/${id}`, { status: 'withdrawn' });
    expect((await b.get('/api/rounds/r1/quiz')).status).toBe(401);
    // The remaining player has answered, so nobody waits for the withdrawn team.
    await a.post(`/api/rounds/r1/quiz/live/${q}`, { selected: [0] });
    expect((await live()).phase).toBe('reveal');
    expect(JSON.stringify((await live()).standings)).not.toContain(code);
    await admin.post('/api/admin/rounds/r1/live/next', { step: (await live()).step });
    expect((await round()).status).toBe('ended');
    expect(await board()).not.toContain(code);
    await admin.patch(`/api/admin/teams/${id}`, { status: 'verified' });
    expect((await board())[0]).toBe(code);
  });
});
