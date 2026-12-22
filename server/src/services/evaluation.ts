import type { Ctx } from '../context.js';
import { compareOutput, scoreSubmission, type TestOutcome, type Verdict } from '../domain/scoring.js';
import { isLanguageKey, mapJudgeLanguages, type LanguageKey } from '../domain/languages.js';
import { JudgeError, isFinalStatus, statusToVerdict, type JudgeResult } from '../judge/types.js';
import { MockJudge } from '../judge/mock.js';
import { getConfig } from './competition.js';
import { getRoundById } from './rounds.js';
import { recomputeTeamRound } from './scores.js';
import { VISIBLE_KINDS } from './submissions.js';
import { mockSolverFor } from '../seed/solvers.js';

const STALE_LOCK_SEC = 120;
const POLL_BUDGET_MS = 45_000;
const BATCH = 20;
const OUTPUT_CAP = 8000;

let languageCache: { at: number; map: Partial<Record<LanguageKey, { id: number; name: string }>> } | null = null;

export function clearLanguageCache() {
  languageCache = null;
}

/** Resolve a Judge0 language id: explicit organiser mapping first, then discovery on the instance. */
export async function resolveLanguageId(ctx: Ctx, lang: string): Promise<number> {
  if (!isLanguageKey(lang)) throw new JudgeError('bad_request', `Unknown language ${lang}`, false);
  const cfg = await getConfig(ctx.sql);
  const override = cfg.judge.languageIds[lang];
  if (override) return override;
  if (!languageCache || Date.now() - languageCache.at > 10 * 60_000) {
    languageCache = { at: Date.now(), map: mapJudgeLanguages(await ctx.judge.languages()) };
  }
  const hit = languageCache.map[lang];
  if (!hit) throw new JudgeError('bad_request', `Judge0 instance has no ${lang} runtime; configure the language id`, false);
  return hit.id;
}

export interface ClaimedJob {
  id: string;
  submission_id: string;
  attempts: number;
  max_attempts: number;
}

export async function claimJob(ctx: Ctx, workerId: string): Promise<ClaimedJob | null> {
  const [job] = await ctx.sql`
    update eval_jobs set status = 'processing', locked_at = now(), locked_by = ${workerId}, attempts = attempts + 1, updated_at = now()
    where id = (
      select id from eval_jobs
      where (status = 'pending' and run_after <= now())
         or (status = 'processing' and locked_at < now() - make_interval(secs => ${STALE_LOCK_SEC}))
      order by priority, run_after
      for update skip locked
      limit 1)
    returning id, submission_id, attempts, max_attempts`;
  return (job as any) ?? null;
}

const cap = (s: string | null) => (s == null ? null : s.length > OUTPUT_CAP ? s.slice(0, OUTPUT_CAP) : s);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Evaluate one job. Judge0 tokens are persisted before polling, so a worker restart resumes
 * polling instead of re-executing. Infrastructure failures are retried with backoff and never
 * turned into wrong answers.
 */
export async function processJob(ctx: Ctx, job: ClaimedJob): Promise<'done' | 'retry' | 'failed'> {
  const [sub] = await ctx.sql`select * from submissions where id = ${job.submission_id}`;
  if (!sub || ['completed', 'invalidated', 'cancelled'].includes(sub.status)) {
    await ctx.sql`update eval_jobs set status = 'done', locked_at = null, updated_at = now() where id = ${job.id}`;
    return 'done';
  }
  const [pv] = await ctx.sql`select pv.*, p.slug from problem_versions pv join problems p on p.id = pv.problem_id where pv.id = ${sub.problem_version_id}`;

  try {
    let rows = await ctx.sql`select * from submission_tests where submission_id = ${sub.id} order by seq`;
    if (rows.length === 0) {
      const tests = await ctx.sql`
        select * from test_cases where problem_version_id = ${pv.id}
        and (${sub.kind === 'submit'} or kind = 'sample') order by seq`;
      let seq = 0;
      for (const t of tests) {
        await ctx.sql`insert into submission_tests (submission_id, test_case_id, seq, kind, weight) values (${sub.id}, ${t.id}, ${seq++}, ${t.kind}, ${t.weight}) on conflict do nothing`;
      }
      if (sub.kind === 'run' && sub.custom_input != null) {
        await ctx.sql`insert into submission_tests (submission_id, test_case_id, seq, kind, weight) values (${sub.id}, ${null}, ${seq++}, 'custom', 0) on conflict do nothing`;
      }
      rows = await ctx.sql`select * from submission_tests where submission_id = ${sub.id} order by seq`;
    }
    if (rows.length === 0) throw new JudgeError('bad_request', 'Problem version has no test cases', false);

    const inputs = new Map<string, string>();
    const expected = new Map<string, string>();
    for (const t of await ctx.sql`select id, input, expected_output from test_cases where problem_version_id = ${pv.id}`) {
      inputs.set(t.id, t.input);
      expected.set(t.id, t.expected_output);
    }

    if (ctx.judge instanceof MockJudge) {
      const ref = (pv.reference_solution as Record<string, string>)[sub.language];
      const solver = mockSolverFor(pv.slug);
      if (ref && solver) ctx.judge.registerSolver(ref, solver);
    }

    const needToken = rows.filter((r) => !r.judge_token);
    if (needToken.length) {
      const languageId = await resolveLanguageId(ctx, sub.language);
      // Tests in one batch may share a sandbox, so hidden tests never travel with ones whose output
      // the team can see: a program could otherwise carry a hidden input over and print it.
      const isHidden = (r: any) => !VISIBLE_KINDS.has(r.kind);
      const chunks = [needToken.filter((r) => !isHidden(r)), needToken.filter(isHidden)].flatMap((part) =>
        Array.from({ length: Math.ceil(part.length / BATCH) }, (_, i) => part.slice(i * BATCH, (i + 1) * BATCH)));
      for (const chunk of chunks) {
        const tokens = await ctx.judge.submitBatch(
          chunk.map((r) => ({
            languageId,
            source: sub.source,
            stdin: r.kind === 'custom' ? sub.custom_input ?? '' : inputs.get(r.test_case_id) ?? '',
            cpuTimeLimitSec: Math.max(0.5, pv.time_limit_ms / 1000),
            memoryLimitKb: pv.memory_limit_kb,
          })),
        );
        for (let k = 0; k < chunk.length; k++) await ctx.sql`update submission_tests set judge_token = ${tokens[k]} where id = ${chunk[k].id}`;
      }
      await ctx.sql`update submissions set status = 'running' where id = ${sub.id} and status = 'queued'`;
      await ctx.bus.publish(ctx.sql, `submission:${sub.team_id}`);
      rows = await ctx.sql`select * from submission_tests where submission_id = ${sub.id} order by seq`;
    }

    // Poll with bounded backoff.
    const started = Date.now();
    let delay = 250;
    let open = rows.filter((r) => r.judge_status_id == null || !isFinalStatus(r.judge_status_id));
    while (open.length) {
      for (let i = 0; i < open.length; i += BATCH) {
        const chunk = open.slice(i, i + BATCH);
        const results = await ctx.judge.getBatch(chunk.map((r) => r.judge_token));
        const lost = chunk.filter((_, k) => results[k]!.lost).map((r) => r.id);
        if (lost.length) {
          // Finished results are kept; only the forgotten tests run again, on the retry.
          await ctx.sql`update submission_tests set judge_token = null where id in ${ctx.sql(lost)}`;
          throw new JudgeError('unavailable', `Judge0 lost ${lost.length} test(s), probably after a restart; sending them again`, true);
        }
        for (let k = 0; k < chunk.length; k++) {
          const r = results[k]!;
          if (!isFinalStatus(r.statusId)) continue;
          await storeTestResult(ctx, chunk[k], r, pv, expected);
        }
      }
      rows = await ctx.sql`select * from submission_tests where submission_id = ${sub.id} order by seq`;
      open = rows.filter((r) => r.judge_status_id == null || !isFinalStatus(r.judge_status_id));
      if (!open.length) break;
      if (Date.now() - started > POLL_BUDGET_MS) {
        // Still processing on Judge0: release and come back later without consuming an attempt.
        await ctx.sql`update eval_jobs set status = 'pending', attempts = greatest(0, attempts - 1), run_after = now() + interval '2 seconds', locked_at = null, locked_by = null, updated_at = now() where id = ${job.id}`;
        return 'retry';
      }
      await sleep(delay);
      delay = Math.min(1000, Math.round(delay * 1.6));
    }

    await finishSubmission(ctx, sub, pv, rows);
    await ctx.sql`update eval_jobs set status = 'done', locked_at = null, last_error = null, updated_at = now() where id = ${job.id}`;
    return 'done';
  } catch (e: any) {
    const je = e instanceof JudgeError ? e : new JudgeError('unknown', e?.message ?? String(e), true);
    const exhausted = !je.retryable || job.attempts >= job.max_attempts;
    const backoffMs = je.retryAfterMs ?? Math.min(60_000, 2000 * 2 ** Math.max(0, job.attempts - 1));
    ctx.log.warn({ job: job.id, submission: sub.id, kind: je.kind, attempts: job.attempts, exhausted }, `evaluation error: ${je.message}`);
    if (exhausted) {
      await ctx.sql.begin(async (tx) => {
        await tx`update eval_jobs set status = 'failed', last_error = ${je.message}, locked_at = null, locked_by = null, updated_at = now() where id = ${job.id}`;
        await tx`update submissions set status = 'infra_error', verdict = 'infra_error' where id = ${sub.id} and status in ('queued','running')`;
        if (sub.kind === 'submit') await recomputeTeamRound(ctx, tx, await getRoundById(tx, sub.round_id), sub.team_id, 'evaluation failed (infrastructure)');
        await ctx.bus.publish(tx, `submission:${sub.team_id}`);
        await ctx.bus.publish(tx, 'staff');
      });
      return 'failed';
    }
    await ctx.sql`update eval_jobs set status = 'pending', last_error = ${je.message}, run_after = now() + make_interval(secs => ${backoffMs / 1000}), locked_at = null, locked_by = null, updated_at = now() where id = ${job.id}`;
    await ctx.bus.publish(ctx.sql, 'staff');
    return 'retry';
  }
}

async function storeTestResult(ctx: Ctx, row: any, r: JudgeResult, pv: any, expected: Map<string, string>) {
  const base = statusToVerdict(r, pv.memory_limit_kb);
  let verdict: string;
  let passed: boolean | null;
  if (base === 'ran') {
    if (row.kind === 'custom') {
      verdict = 'ran';
      passed = null;
    } else {
      passed = compareOutput(r.stdout, expected.get(row.test_case_id) ?? '', pv.compare_mode, pv.float_tolerance);
      verdict = passed ? 'accepted' : 'wrong_answer';
    }
  } else {
    verdict = base;
    passed = base === 'infra_error' ? null : false;
  }
  await ctx.sql`
    update submission_tests set judge_status_id = ${r.statusId}, verdict = ${verdict}, passed = ${passed},
      time_ms = ${r.timeSec == null ? null : Math.round(r.timeSec * 1000)}, memory_kb = ${r.memoryKb},
      stdout = ${cap(r.stdout)}, stderr = ${cap([r.stderr, r.message].filter(Boolean).join('\n') || null)}
    where id = ${row.id}`;
  if (r.compileOutput) await ctx.sql`update submissions set compile_output = ${cap(r.compileOutput)} where id = ${row.submission_id} and compile_output is null`;
}

async function finishSubmission(ctx: Ctx, sub: any, pv: any, rows: any[]) {
  const graded = rows.filter((r) => r.kind !== 'custom');
  const outcomes: TestOutcome[] = graded.map((r) => ({ weight: Number(r.weight), passed: !!r.passed, verdict: (r.verdict === 'ran' ? 'accepted' : r.verdict) as Verdict }));
  const customOnly = graded.length === 0;
  let verdict: string;
  let score: number | null = null;
  let status: string;
  if (customOnly) {
    const c = rows[0];
    status = c.verdict === 'infra_error' ? 'infra_error' : 'completed';
    verdict = c.verdict === 'ran' ? 'accepted' : c.verdict;
  } else {
    const s = scoreSubmission(outcomes, Number(pv.max_score), pv.scoring);
    verdict = s.verdict;
    score = sub.kind === 'submit' ? s.score : null;
    status = s.verdict === 'infra_error' ? 'infra_error' : 'completed';
  }
  if (status === 'infra_error') {
    // Clear the failed tests so the retry re-executes them instead of re-reading the failure.
    await ctx.sql`update submission_tests set judge_token = null, judge_status_id = null, verdict = null, passed = null where submission_id = ${sub.id} and verdict = 'infra_error'`;
  }
  if (status === 'infra_error') throw new JudgeError('unavailable', 'Judge0 reported an internal error for at least one test', true);
  await ctx.sql.begin(async (tx) => {
    const updated = await tx`
      update submissions set status = ${status}, verdict = ${verdict}, score = ${score},
        passed_count = ${graded.filter((r) => r.passed).length}, total_count = ${graded.length}, evaluated_at = now()
      where id = ${sub.id} and status in ('queued','running','infra_error') returning id`;
    if (updated.length && sub.kind === 'submit') {
      await recomputeTeamRound(ctx, tx, await getRoundById(tx, sub.round_id), sub.team_id, `evaluated: ${verdict}`);
    }
    await ctx.bus.publish(tx, `submission:${sub.team_id}`);
    await ctx.bus.publish(tx, 'staff');
  });
}

/** Process available jobs until none are ready. Returns number processed. */
export async function drainQueue(ctx: Ctx, workerId: string, max = 1000) {
  let n = 0;
  for (; n < max; n++) {
    const job = await claimJob(ctx, workerId);
    if (!job) break;
    await processJob(ctx, job);
  }
  return n;
}

export async function queueStats(ctx: Ctx) {
  const [jobs] = await ctx.sql`
    select count(*) filter (where status = 'pending')::int pending,
           count(*) filter (where status = 'processing')::int processing,
           count(*) filter (where status = 'failed')::int failed,
           count(*) filter (where status = 'done')::int done,
           min(created_at) filter (where status in ('pending','processing')) oldest_open
    from eval_jobs`;
  const workers = await ctx.sql`select worker_id, last_beat_at, info from worker_heartbeats order by last_beat_at desc`;
  return { ...jobs, workers };
}
