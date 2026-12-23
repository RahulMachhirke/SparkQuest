import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHarness, startRound, type Client, type Harness } from '../helpers';
import { importQuestions } from '../../server/src/services/content';
import { LEAD_MS } from '../../server/src/services/live-quiz';
import { AVATAR_ICONS } from '../../server/src/domain/avatars';

let h: Harness;
let admin: Client;
const t: Client[] = [];
const screen = async () => (await admin.get('/api/admin/rounds/r1/screen')).body;

beforeAll(async () => {
  h = await createHarness({ teams: 3 });
  admin = await h.login('admin');
  for (let i = 1; i <= 3; i++) t.push(await h.login(`anv00${i}`));
  await importQuestions(h.ctx, { id: null, role: 'system' }, 'r1', [{ type: 'single', options: ['a', 'b'], correct: [1], timeLimitSec: 20, marks: 10, negativeMarks: 0, prompt: 'One?' }], true);
});
afterAll(async () => h?.close());

describe('team logos', () => {
  it('lets a team pick a logo from the set, and nothing else', async () => {
    expect((await t[0]!.patch('/api/me/avatar', { avatar: 'rocket:2' })).status).toBe(200);
    for (const avatar of ['rocket:9', 'unicorn:1', 'https://x/y.png', 'rocket:2:x']) expect((await t[0]!.patch('/api/me/avatar', { avatar })).status).toBe(400);
    expect((await t[0]!.get('/api/me/dashboard')).body.team.avatar).toBe('rocket:2');
    const id = h.teams[1]!.id;
    expect((await admin.patch(`/api/admin/teams/${id}`, { avatar: 'cat:5' })).status).toBe(200);
    expect((await admin.patch(`/api/admin/teams/${id}`, { avatar: 'cat:99' })).status).toBe(400);
    expect((await admin.get('/api/admin/teams')).body.find((x: any) => x.id === id).avatar).toBe('cat:5');
  });

  it('draws every logo the server accepts', () => {
    const web = readFileSync('web/src/lib/avatars.tsx', 'utf8');
    for (const icon of AVATAR_ICONS) expect(web).toMatch(new RegExp(`\\b${icon}: `));
  });
});

describe('projector screen', () => {
  it('is for admins only', async () => {
    expect((await t[0]!.get('/api/admin/rounds/r1/screen')).status).toBe(403);
  });

  it('shows teams as they open the waiting screen, then the game without the answer', async () => {
    const round = async () => (await admin.get('/api/admin/rounds/r1')).body;
    await admin.post('/api/admin/config/confirm');
    await admin.patch('/api/admin/rounds/r1', { config: { confirmed: true }, version: (await round()).version });
    expect((await admin.post('/api/admin/rounds/r1/action', { action: 'ready', version: (await round()).version })).status).toBe(200);
    let s = await screen();
    expect(s.live).toBeNull();
    expect(s.address).toBe('localhost:5173');
    expect(s.teams.filter((x: any) => x.joined)).toHaveLength(0);
    expect((await t[1]!.post('/api/rounds/r1/lobby')).status).toBe(200);
    expect((await t[1]!.post('/api/rounds/r1/lobby')).status).toBe(200); // twice is fine
    s = await screen();
    expect(s.teams.filter((x: any) => x.joined).map((x: any) => [x.code, x.avatar])).toEqual([[h.teams[1]!.code, 'cat:5']]);

    expect((await admin.post('/api/admin/rounds/r1/action', { action: 'start', version: (await round()).version })).status).toBe(200);
    h.clock.advance(LEAD_MS + 1000);
    s = await screen();
    expect(s.live).toMatchObject({ phase: 'question', reveal: null, question: { prompt: 'One?' } });
    expect(JSON.stringify(s)).not.toMatch(/"correct":\[/);
    await t[0]!.get('/api/rounds/r1/quiz');
    await t[0]!.post(`/api/rounds/r1/quiz/live/${s.live.question.id}`, { selected: [1] });
    s = await screen(); // the only team playing has answered, so the question closed by itself
    expect(s.live.phase).toBe('reveal');
    expect(s.live.reveal.correct).toEqual([1]);
    expect(s.live.standings[0]).toMatchObject({ code: h.teams[0]!.code, avatar: 'rocket:2' });
    expect((await t[0]!.get('/api/leaderboard')).body.rows[0]).toMatchObject({ avatar: 'rocket:2' });
  });

  it('lets the admin remove a team and add it back', async () => {
    const id = h.teams[2]!.id;
    expect((await admin.post('/api/admin/rounds/r1/entries', { disqualify: [id] })).status).toBe(200);
    const blocked = await t[2]!.get('/api/rounds/r1');
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.message).toMatch(/host removed your team/);
    let s = await screen();
    expect(s.removed.map((x: any) => x.teamId)).toEqual([id]);
    expect(s.teams.some((x: any) => x.teamId === id)).toBe(false);
    expect(s.live.standings.some((x: any) => x.teamId === id)).toBe(false);
    expect((await admin.post('/api/admin/rounds/r1/entries', { reinstate: [id] })).status).toBe(200);
    expect((await t[2]!.get('/api/rounds/r1')).status).toBe(200);
    s = await screen();
    expect(s.removed).toEqual([]);
  });

  it('shows the answer review, each team its own answers, and a results file at the end', async () => {
    await admin.post('/api/admin/rounds/r1/live/next', { step: (await screen()).live.step });
    expect((await screen()).live.phase).toBe('finished');
    const review = (await admin.get('/api/admin/rounds/r1/live/review')).body;
    expect(review.finished).toBe(true);
    expect(review.questions).toHaveLength(1);
    expect(review.questions[0]).toMatchObject({ correct: [1], answered: 1, correctCount: 1, teamCount: 3, counts: [0, 1] });
    expect(review.questions[0].teams[0]).toMatchObject({ code: h.teams[0]!.code, selected: [1], outcome: 'correct' });
    expect((await t[0]!.get('/api/admin/rounds/r1/live/review')).status).toBe(403);

    const mine = (await t[0]!.get('/api/rounds/r1/quiz')).body.review;
    expect(mine).toEqual([expect.objectContaining({ prompt: 'One?', selected: [1], correct: [1], outcome: 'correct' })]);
    expect((await t[1]!.get('/api/rounds/r1/quiz')).body.review[0]).toMatchObject({ selected: null, outcome: 'unanswered', points: 0 });

    const rep = await admin.get('/api/admin/rounds/r1/live/report');
    expect(rep.status).toBe(200);
    expect((await t[0]!.get('/api/admin/rounds/r1/live/report')).status).toBe(403);
  });

  it('empties the lobby on reset', async () => {
    await admin.post('/api/admin/rounds/r1/live/next', { step: (await screen()).live.step });
    const r = (await admin.get('/api/admin/rounds/r1')).body;
    expect((await admin.post('/api/admin/rounds/r1/reset', { version: r.version })).status).toBe(200);
    const s = await screen();
    expect(s.live).toBeNull();
    expect(s.teams.filter((x: any) => x.joined)).toHaveLength(0);
  });
});
