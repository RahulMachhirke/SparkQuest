import { randomUUID } from 'node:crypto';
import { sha256 } from '../lib/crypto.js';
import { JudgeError, type JudgeAdapter, type JudgeHealth, type JudgeRequest, type JudgeResult } from './types.js';

/**
 * Deterministic stand-in for Judge0, for local development and automated tests ONLY.
 * It never executes participant code. Behaviour:
 *  - Source whose normalised hash is registered as a "solver" produces that solver's output.
 *  - Directive comments force a verdict:  ANVAY_MOCK:compile_error | runtime_error | tle | mle | echo | internal_error
 *  - Anything else prints nothing (=> wrong answer).
 * Fault injection (outage, rate limiting, latency, pending rounds) supports failure simulations.
 * env.ts refuses JUDGE0_MODE=mock in production, and the UI labels mock results clearly.
 */
export type Solver = (stdin: string) => string;

export const normaliseSource = (s: string) => s.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trim();

export class MockJudge implements JudgeAdapter {
  readonly mode = 'mock' as const;
  private solvers = new Map<string, Solver>();
  private store = new Map<string, { req: JudgeRequest; polls: number }>();
  /** Fault injection */
  outage = false;
  rateLimitNext = 0;
  /** Number of polls a submission stays "Processing" before finishing. */
  pendingPolls = 1;
  submitCalls = 0;
  pollCalls = 0;

  registerSolver(source: string, solver: Solver) {
    this.solvers.set(sha256(normaliseSource(source)), solver);
  }

  private guard() {
    if (this.outage) throw new JudgeError('unavailable', 'Mock Judge0 outage (injected)', true);
    if (this.rateLimitNext > 0) {
      this.rateLimitNext--;
      throw new JudgeError('rate_limited', 'Mock Judge0 rate limit (injected)', true, 200);
    }
  }

  async submitBatch(reqs: JudgeRequest[]) {
    this.guard();
    this.submitCalls++;
    return reqs.map((req) => {
      const token = randomUUID();
      this.store.set(token, { req, polls: 0 });
      return token;
    });
  }

  async getBatch(tokens: string[]): Promise<JudgeResult[]> {
    this.guard();
    this.pollCalls++;
    return tokens.map((token) => {
      const entry = this.store.get(token);
      const base = { token, stdout: null, stderr: null, compileOutput: null, message: null, timeSec: null, memoryKb: null };
      if (!entry) return { ...base, statusId: 13, statusDescription: 'Internal Error' };
      entry.polls++;
      if (entry.polls <= this.pendingPolls) return { ...base, statusId: 2, statusDescription: 'Processing' };
      return { ...base, ...this.execute(entry.req) };
    });
  }

  private execute(req: JudgeRequest): Omit<JudgeResult, 'token'> {
    const src = req.source;
    const directive = src.match(/ANVAY_MOCK:\s*([a-z_]+)/)?.[1];
    const ok = (stdout: string) => ({ statusId: 3, statusDescription: 'Accepted', stdout, stderr: null, compileOutput: null, message: null, timeSec: 0.01, memoryKb: 3000 });
    switch (directive) {
      case 'compile_error':
        return { statusId: 6, statusDescription: 'Compilation Error', stdout: null, stderr: null, compileOutput: 'main: error: expected \';\' before \'}\' token', message: null, timeSec: null, memoryKb: null };
      case 'runtime_error':
        return { statusId: 11, statusDescription: 'Runtime Error (NZEC)', stdout: null, stderr: 'Traceback: IndexError: list index out of range', compileOutput: null, message: 'Exited with error status 1', timeSec: 0.02, memoryKb: 3000 };
      case 'tle':
        return { statusId: 5, statusDescription: 'Time Limit Exceeded', stdout: null, stderr: null, compileOutput: null, message: 'Time limit exceeded', timeSec: req.cpuTimeLimitSec, memoryKb: 3000 };
      case 'mle':
        return { statusId: 11, statusDescription: 'Runtime Error (NZEC)', stdout: null, stderr: 'MemoryError', compileOutput: null, message: null, timeSec: 0.1, memoryKb: req.memoryLimitKb };
      case 'internal_error':
        return { statusId: 13, statusDescription: 'Internal Error', stdout: null, stderr: null, compileOutput: null, message: 'Internal error', timeSec: null, memoryKb: null };
      case 'echo':
        return ok(req.stdin);
    }
    const solver = this.solvers.get(sha256(normaliseSource(src)));
    if (solver) {
      try {
        return ok(solver(req.stdin));
      } catch (e: any) {
        return { statusId: 11, statusDescription: 'Runtime Error (NZEC)', stdout: null, stderr: String(e?.message ?? e), compileOutput: null, message: null, timeSec: 0.01, memoryKb: 3000 };
      }
    }
    return ok('');
  }

  async languages() {
    this.guard();
    return [
      { id: 71, name: 'Python (3.8.1)' },
      { id: 54, name: 'C++ (GCC 9.2.0)' },
      { id: 50, name: 'C (GCC 9.2.0)' },
      { id: 62, name: 'Java (OpenJDK 13.0.1)' },
    ];
  }

  async health(): Promise<JudgeHealth> {
    if (this.outage) return { ok: false, mode: 'mock', latencyMs: 0, error: 'Mock outage (injected)' };
    return { ok: true, mode: 'mock', latencyMs: 0, version: 'mock' };
  }
}

export class DisabledJudge implements JudgeAdapter {
  readonly mode = 'disabled' as const;
  private fail(): never {
    throw new JudgeError('unavailable', 'Judge0 is not configured (JUDGE0_MODE=disabled)', true);
  }
  async submitBatch(): Promise<string[]> {
    this.fail();
  }
  async getBatch(): Promise<JudgeResult[]> {
    this.fail();
  }
  async languages(): Promise<{ id: number; name: string }[]> {
    this.fail();
  }
  async health(): Promise<JudgeHealth> {
    return { ok: false, mode: 'disabled', latencyMs: null, error: 'Judge0 is not configured' };
  }
}
