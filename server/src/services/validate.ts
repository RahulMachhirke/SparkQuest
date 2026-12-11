import type { Ctx } from '../context.js';
import { badRequest, notFound } from '../lib/errors.js';
import { compareOutput } from '../domain/scoring.js';
import { isFinalStatus, statusToVerdict } from '../judge/types.js';
import { MockJudge } from '../judge/mock.js';
import { mockSolverFor } from '../seed/solvers.js';
import { resolveLanguageId } from './evaluation.js';

/**
 * Run a problem's reference solution against all of its tests through Judge0 and report
 * per-test results. Used by organisers to verify test data and the Judge0 setup before the event.
 */
export async function validateReference(ctx: Ctx, problemId: string, language: string) {
  const [p] = await ctx.sql`select p.slug, pv.* from problems p join problem_versions pv on pv.id = p.current_version_id where p.id = ${problemId}`;
  if (!p) throw notFound('Problem not found');
  const source = (p.reference_solution as Record<string, string>)[language];
  if (!source) throw badRequest(`No ${language} reference solution`);
  const tests = await ctx.sql`select id, seq, kind, input, expected_output from test_cases where problem_version_id = ${p.id} order by seq`;
  if (ctx.judge instanceof MockJudge) {
    const solver = mockSolverFor(p.slug);
    if (solver) ctx.judge.registerSolver(source, solver);
  }
  const languageId = await resolveLanguageId(ctx, language);
  const started = Date.now();
  const tokens = await ctx.judge.submitBatch(tests.map((t) => ({ languageId, source, stdin: t.input, cpuTimeLimitSec: p.time_limit_ms / 1000, memoryLimitKb: p.memory_limit_kb })));
  const results = new Map<string, any>();
  let delay = 300;
  while (results.size < tokens.length && Date.now() - started < 60_000) {
    const open = tokens.filter((t) => !results.has(t));
    const batch = await ctx.judge.getBatch(open);
    for (const r of batch) if (isFinalStatus(r.statusId)) results.set(r.token, r);
    if (results.size < tokens.length) {
      await new Promise((res) => setTimeout(res, delay));
      delay = Math.min(2000, delay * 1.5);
    }
  }
  const rows = tests.map((t, i) => {
    const r = results.get(tokens[i]!);
    if (!r) return { seq: t.seq, kind: t.kind, verdict: 'pending', passed: false, timeMs: null };
    const v = statusToVerdict(r, p.memory_limit_kb);
    const passed = v === 'ran' && compareOutput(r.stdout, t.expected_output, p.compare_mode, p.float_tolerance);
    return { seq: t.seq, kind: t.kind, verdict: v === 'ran' ? (passed ? 'accepted' : 'wrong_answer') : v, passed, timeMs: r.timeSec == null ? null : Math.round(r.timeSec * 1000), stderr: r.stderr?.slice(0, 500) ?? null, compileOutput: r.compileOutput?.slice(0, 1000) ?? null };
  });
  return { judgeMode: ctx.judge.mode, languageId, elapsedMs: Date.now() - started, allPassed: rows.every((r) => r.passed), tests: rows };
}
