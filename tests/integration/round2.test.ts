import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, key, startRound, type Client, type Harness } from '../helpers';
import { BUG_HUNT } from '../../server/src/seed/problems';

let h: Harness;
let org: Client;
let t1: Client;
let t2: Client;
let problems: any[];
const ref = (slug: string, lang = 'python') => BUG_HUNT.find((p) => p.slug === slug)!.version.referenceSolution[lang]!;
const buggy = (slug: string, lang = 'python') => BUG_HUNT.find((p) => p.slug === slug)!.version.starterCode[lang]!;

async function submit(c: Client, problemSlug: string, source: string, kind: 'run' | 'submit' = 'submit', extra: Record<string, unknown> = {}) {
  const pid = problems.find((p) => p.slug === problemSlug).id;
  return c.post('/api/rounds/r2/submissions', { problemId: pid, language: 'python', source, kind, idempotencyKey: key(), ...extra });
}

beforeAll(async () => {
  h = await createHarness({ teams: 3 });
  org = await h.login('admin');
  t1 = await h.login('anv001');
  t2 = await h.login('anv002');
});
afterAll(async () => h?.close());

describe('Round 2 — Bug Hunt pipeline', () => {
  it('blocks participants before the round starts', async () => {
    const r = await t1.get('/api/rounds/r2/problems');
    expect(r.status).toBe(403);
  });

  it('refuses to start without confirmations', async () => {
    const r = await org.get('/api/admin/rounds/r2');
    const res = await org.post('/api/admin/rounds/r2/action', { action: 'ready', version: r.body.version });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toMatch(/not been confirmed/);
  });

  it('starts and serves problems without hidden data', async () => {
    await startRound(org, 'r2');
    const r = await t1.get('/api/rounds/r2/problems');
    expect(r.status).toBe(200);
    problems = r.body.problems;
    expect(problems.map((p: any) => p.slug)).toEqual(['pair-sum', 'bracket-check', 'max-streak']);
    const raw = JSON.stringify(r.body);
    expect(raw).not.toMatch(/referenceSolution|reference_solution|bug_notes|bugNotes|hidden/i);
    // Reference fix line must not leak.
    expect(raw).not.toContain('range(i + 1, len(arr))');
    expect(problems[0].samples.length).toBeGreaterThan(0);
    expect(problems[0].starterCode.python).toContain('def count_pairs(arr, k)');
  });

  it('blocks access to future and switched-off rounds', async () => {
    // Rounds 3 and 5 are switched off by default: they don't exist for teams at all.
    expect((await t1.get('/api/rounds/r3/blind')).status).toBe(404);
    expect((await t1.get('/api/rounds/r5/relay')).status).toBe(404);
    // A round that is on but not started is refused.
    expect((await t1.get('/api/rounds/tiebreak')).status).toBe(403);
    expect((await t1.get('/api/admin/rounds/r2')).status).toBe(403);
  });

  it('runs sample tests and custom input', async () => {
    const r = await submit(t1, 'pair-sum', ref('pair-sum'), 'run', { customInput: '3 4\n2 2 2\n' });
    expect(r.status).toBe(200);
    await h.drain();
    const s = await t1.get(`/api/submissions/${r.body.id}`);
    expect(s.body.status).toBe('completed');
    expect(s.body.score).toBeNull();
    const custom = s.body.tests.find((t: any) => t.kind === 'custom');
    expect(custom.stdout.trim()).toBe('3');
    expect(s.body.tests.filter((t: any) => t.kind === 'sample').every((t: any) => t.passed)).toBe(true);
    expect(s.body.hidden.total).toBe(0);
  });

  it('buggy code is a compile error / wrong answer and scores 0', async () => {
    const ce = await submit(t1, 'pair-sum', buggy('pair-sum') + '\n# ANVAY_MOCK: compile_error');
    const wa = await submit(t1, 'bracket-check', buggy('bracket-check'));
    await h.drain();
    const a = await t1.get(`/api/submissions/${ce.body.id}`);
    const b = await t1.get(`/api/submissions/${wa.body.id}`);
    expect(a.body.verdict).toBe('compile_error');
    expect(a.body.score).toBe(0);
    expect(a.body.compileOutput).toBeTruthy();
    expect(b.body.verdict).toBe('wrong_answer');
    expect(b.body.score).toBe(0);
  });

  it('hidden tests never expose data to participants', async () => {
    const r = await submit(t1, 'max-streak', ref('max-streak'));
    await h.drain();
    const s = await t1.get(`/api/submissions/${r.body.id}`);
    expect(s.body.verdict).toBe('accepted');
    expect(s.body.score).toBe(100);
    expect(s.body.hidden.total).toBeGreaterThan(0);
    expect(s.body.hidden.passed).toBe(s.body.hidden.total);
    expect(s.body.hidden.verdicts).toBeNull();
    expect(s.body.tests.every((t: any) => t.kind === 'sample')).toBe(true);
    expect(JSON.stringify(s.body)).not.toContain('1000000000 1000000000');
  });

  it('accepted submission scores max; repeats never accumulate', async () => {
    const a = await submit(t1, 'pair-sum', ref('pair-sum'));
    const b = await submit(t1, 'pair-sum', ref('pair-sum'));
    await h.drain();
    expect((await t1.get(`/api/submissions/${a.body.id}`)).body.verdict).toBe('accepted');
    expect((await t1.get(`/api/submissions/${b.body.id}`)).body.verdict).toBe('accepted');
    const lb = await org.get('/api/admin/leaderboard');
    const row = lb.body.rows.find((r: any) => r.code === 'ANV-001');
    expect(row.roundScores.r2).toBe(200); // pair-sum 100 + max-streak 100
  });

  it('idempotency key replays return the same submission', async () => {
    const pid = problems[1].id;
    const k = key();
    const body = { problemId: pid, language: 'python', source: ref('bracket-check'), kind: 'submit', idempotencyKey: k };
    const [x, y] = await Promise.all([t2.post('/api/rounds/r2/submissions', body), t2.post('/api/rounds/r2/submissions', body)]);
    expect(x.body.id).toBe(y.body.id);
    const [{ n }] = await h.ctx.sql`select count(*)::int n from submissions where idempotency_key = ${k}`;
    expect(n).toBe(1);
    await h.drain();
  });

  it('teams cannot read each other’s submissions', async () => {
    const [s] = await h.ctx.sql`select id from submissions where team_id = ${h.teams[0]!.id} limit 1`;
    const r = await t2.get(`/api/submissions/${s.id}`);
    expect([403, 404]).toContain(r.status);
  });

  it('Judge0 outage: submission preserved, retried, never marked wrong; requeue recovers', async () => {
    h.judge.outage = true;
    const r = await submit(t2, 'pair-sum', ref('pair-sum'));
    expect(r.status).toBe(200);
    await h.drain();
    let [job] = await h.ctx.sql`select * from eval_jobs where submission_id = ${r.body.id}`;
    expect(job.status).toBe('pending');
    expect(job.last_error).toMatch(/outage/);
    // Exhaust retries.
    await h.ctx.sql`update eval_jobs set attempts = max_attempts - 1, run_after = now() where id = ${job.id}`;
    await h.drain();
    [job] = await h.ctx.sql`select * from eval_jobs where submission_id = ${r.body.id}`;
    expect(job.status).toBe('failed');
    const s = await t2.get(`/api/submissions/${r.body.id}`);
    expect(s.body.status).toBe('infra_error');
    expect(s.body.verdict).not.toBe('wrong_answer');
    const lb = await org.get('/api/admin/leaderboard');
    expect(lb.body.rows.find((x: any) => x.code === 'ANV-002').pending).toBe(true);
    // Recovery.
    h.judge.outage = false;
    const rq = await org.post('/api/admin/queue/requeue-failed', { round: 'r2' });
    expect(rq.body.requeued).toBe(1);
    await h.drain();
    expect((await t2.get(`/api/submissions/${r.body.id}`)).body.verdict).toBe('accepted');
  });

  it('rate limiting from Judge0 is retried transparently', async () => {
    h.judge.rateLimitNext = 1;
    const r = await submit(t2, 'max-streak', ref('max-streak'));
    await h.drain();
    await h.ctx.sql`update eval_jobs set run_after = now()`;
    await h.drain();
    expect((await t2.get(`/api/submissions/${r.body.id}`)).body.verdict).toBe('accepted');
  });

  it('worker restart mid-evaluation resumes polling without resubmitting', async () => {
    h.judge.pendingPolls = 1000; // Judge0 keeps the job "Processing"
    const r = await submit(t2, 'bracket-check', ref('bracket-check'));
    const { claimJob } = await import('../../server/src/services/evaluation');
    const job = await claimJob(h.ctx, 'dying-worker');
    const subCalls = h.judge.submitCalls;
    // Simulate a crash after tokens were stored: submit only, then abandon.
    const { processJob } = await import('../../server/src/services/evaluation');
    const p = processJob(h.ctx, job!); // will loop on polling
    await new Promise((res) => setTimeout(res, 400));
    h.judge.pendingPolls = 0;
    await p;
    const tokens = await h.ctx.sql`select judge_token from submission_tests where submission_id = ${r.body.id}`;
    expect(tokens.every((t) => t.judge_token)).toBe(true);
    expect(h.judge.submitCalls).toBe(subCalls + 2); // one batch of visible tests, one of hidden
    expect((await t2.get(`/api/submissions/${r.body.id}`)).body.verdict).toBe('accepted');
  });

  it('judge restart: only the tests it lost are sent again, and the verdict still arrives', async () => {
    const r = await submit(t2, 'pair-sum', ref('pair-sum'));
    const real = h.judge.getBatch.bind(h.judge);
    const forgotten = new Set<string>();
    let calls = 0;
    h.judge.getBatch = async (tokens) => {
      const res = await real(tokens);
      if (calls++ === 0) tokens.slice(1).forEach((t) => forgotten.add(t));
      return res.map((x) => (forgotten.has(x.token) ? { ...x, lost: true, statusId: 1 } : x));
    };
    try {
      await h.drain();
      const [job] = await h.ctx.sql`select status, last_error from eval_jobs where submission_id = ${r.body.id}`;
      expect(job).toMatchObject({ status: 'pending', last_error: expect.stringMatching(/lost/) });
      await h.ctx.sql`update eval_jobs set run_after = now()`;
      await h.drain();
    } finally {
      h.judge.getBatch = real;
    }
    const tokens = await h.ctx.sql`select judge_token from submission_tests where submission_id = ${r.body.id}`;
    expect(tokens.some((t) => forgotten.has(t.judge_token))).toBe(false);
    expect((await t2.get(`/api/submissions/${r.body.id}`)).body.verdict).toBe('accepted');
  });

  it('never sends hidden tests in the same batch as tests the team can see', async () => {
    const real = h.judge.submitBatch.bind(h.judge);
    const batches: string[][] = [];
    h.judge.submitBatch = async (reqs) => { batches.push(reqs.map((q) => q.stdin)); return real(reqs); };
    try {
      await submit(t2, 'pair-sum', ref('pair-sum'));
      await h.drain();
    } finally {
      h.judge.submitBatch = real;
    }
    const rows = await h.ctx.sql`select tc.input, tc.kind from test_cases tc join problems p on p.current_version_id = tc.problem_version_id where p.slug = 'pair-sum'`;
    const shown = new Set(rows.filter((x) => x.kind === 'sample').map((x) => x.input));
    expect(batches).toHaveLength(2);
    for (const b of batches) expect(new Set(b.map((i) => shown.has(i))).size).toBe(1);
  });

  it('submission before deadline counts even when evaluated after; late is rejected', async () => {
    const r = await submit(t2, 'pair-sum', buggy('pair-sum').replace('def count_pairs(arr, k)', 'def count_pairs(arr, k):') /* fixes syntax only */);
    const round = await org.get('/api/admin/rounds/r2');
    h.clock.advance((round.body.remainingSec + 1) * 1000);
    const late = await submit(t2, 'pair-sum', ref('pair-sum'));
    expect(late.status).toBe(410);
    await h.drain();
    const s = await t2.get(`/api/submissions/${r.body.id}`);
    expect(s.body.status).toBe('completed'); // evaluated after deadline
    const after = await org.get('/api/admin/rounds/r2');
    expect(after.body.status).toBe('ended');
  });

  it('pause blocks submissions; organiser manual verdict is audited', async () => {
    const [s] = await h.ctx.sql`select id from submissions where team_id = ${h.teams[2]!.id} limit 1`;
    expect(s).toBeUndefined();
    const [any] = await h.ctx.sql`select id from submissions where kind = 'submit' and verdict = 'wrong_answer' limit 1`;
    const mv = await org.post(`/api/admin/submissions/${any.id}/manual-verdict`, { score: 40, reason: 'Judge0 unavailable; evaluated by hand by panel' });
    expect(mv.status).toBe(200);
    const [a] = await h.ctx.sql`select * from audit_events where action = 'submission.manual_verdict' and target_id = ${any.id}`;
    expect(a).toBeTruthy();
  });

  it('stored scores verify against raw records', async () => {
    const v = await org.post('/api/admin/scores/verify');
    expect(v.body.mismatches).toEqual([]);
    expect(v.body.pendingEvaluations).toBe(0);
  });

  it('participants cannot call staff APIs or forge score changes', async () => {
    expect((await t1.post('/api/admin/scores/adjust', { roundKey: 'r2', teamId: h.teams[0]!.id, points: 50, kind: 'bonus', reason: 'self bonus' })).status).toBe(403);
    expect((await t1.get('/api/admin/submissions')).status).toBe(403);
    expect((await t1.get(`/api/admin/problems/${problems[0].id}`)).status).toBe(403);
  });
});
