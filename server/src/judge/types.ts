export interface JudgeRequest {
  languageId: number;
  source: string;
  stdin: string;
  cpuTimeLimitSec: number;
  memoryLimitKb: number;
}

export interface JudgeResult {
  token: string;
  statusId: number; // Judge0 status id
  statusDescription: string;
  stdout: string | null;
  stderr: string | null;
  compileOutput: string | null;
  message: string | null;
  timeSec: number | null;
  memoryKb: number | null;
  /** The judge no longer knows this token (it was restarted): the test must be sent again. */
  lost?: boolean;
}

export type JudgeErrorKind = 'timeout' | 'rate_limited' | 'unavailable' | 'auth' | 'bad_request' | 'unknown';

export class JudgeError extends Error {
  constructor(
    public kind: JudgeErrorKind,
    message: string,
    public retryable: boolean,
    public retryAfterMs?: number,
  ) {
    super(message);
  }
}

export interface JudgeHealth {
  ok: boolean;
  mode: 'http' | 'mock' | 'disabled';
  latencyMs: number | null;
  version?: string;
  queue?: unknown;
  error?: string;
}

export interface JudgeAdapter {
  readonly mode: 'http' | 'mock' | 'disabled';
  submitBatch(reqs: JudgeRequest[]): Promise<string[]>;
  getBatch(tokens: string[]): Promise<JudgeResult[]>;
  languages(): Promise<{ id: number; name: string }[]>;
  health(): Promise<JudgeHealth>;
}

/** Judge0 status ids (CE). 1 In Queue, 2 Processing are non-final. */
export const JUDGE_STATUS = {
  IN_QUEUE: 1,
  PROCESSING: 2,
  ACCEPTED: 3,
  WRONG_ANSWER: 4,
  TIME_LIMIT: 5,
  COMPILATION_ERROR: 6,
  RUNTIME_SIGSEGV: 7,
  RUNTIME_SIGXFSZ: 8,
  RUNTIME_SIGFPE: 9,
  RUNTIME_SIGABRT: 10,
  RUNTIME_NZEC: 11,
  RUNTIME_OTHER: 12,
  INTERNAL_ERROR: 13,
  EXEC_FORMAT_ERROR: 14,
} as const;

export function isFinalStatus(id: number) {
  return id >= 3;
}

/**
 * Translate a Judge0 status into an ANVAY test verdict *before* output comparison.
 * We never send expected output to Judge0, so status 3 means "ran successfully" and the
 * worker compares output itself. Status 13/14 are infrastructure problems, not participant errors.
 */
export function statusToVerdict(r: Pick<JudgeResult, 'statusId' | 'memoryKb' | 'stderr' | 'message'>, memoryLimitKb: number):
  'ran' | 'compile_error' | 'runtime_error' | 'time_limit' | 'memory_limit' | 'infra_error' {
  switch (r.statusId) {
    case 3:
    case 4:
      return 'ran';
    case 5:
      return 'time_limit';
    case 6:
      return 'compile_error';
    case 13:
    case 14:
      return 'infra_error';
    default:
      if (r.statusId >= 7 && r.statusId <= 12) {
        // Memory exhaustion surfaces as SIGSEGV/SIGABRT/NZEC with memory near the cap.
        const nearCap = r.memoryKb !== null && r.memoryKb >= memoryLimitKb * 0.95;
        const oomText = /out of memory|MemoryError|bad_alloc|OutOfMemoryError/i.test(`${r.stderr ?? ''} ${r.message ?? ''}`);
        return nearCap || oomText ? 'memory_limit' : 'runtime_error';
      }
      return 'infra_error';
  }
}
