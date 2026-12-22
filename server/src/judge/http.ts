import { JudgeError, type JudgeAdapter, type JudgeHealth, type JudgeRequest, type JudgeResult } from './types.js';

export interface HttpJudgeOptions {
  baseUrl: string;
  authHeader?: string;
  authToken?: string;
  rapidApiHost?: string;
  timeoutMs: number;
  maxConcurrency: number;
  useBatch: boolean;
  fetchImpl?: typeof fetch;
}

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
const unb64 = (s: string | null | undefined) => (s == null ? null : Buffer.from(s, 'base64').toString('utf8'));
const lost = (token: string): JudgeResult => ({ token, lost: true, statusId: 1, statusDescription: 'Lost', stdout: null, stderr: null, compileOutput: null, message: null, timeSec: null, memoryKb: null });
const FIELDS = 'token,status_id,status,stdout,stderr,compile_output,message,time,memory';

/** Bounded concurrency gate for outbound Judge0 requests. */
class Semaphore {
  private active = 0;
  private queue: (() => void)[] = [];
  constructor(private max: number) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((r) => this.queue.push(r));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }
}

/**
 * Judge0 CE/Extra HTTP client. Works with self-hosted instances (X-Auth-Token) and RapidAPI
 * (X-RapidAPI-Key + X-RapidAPI-Host). Credentials stay on the server.
 */
export class HttpJudge implements JudgeAdapter {
  readonly mode = 'http' as const;
  private gate: Semaphore;
  private fetch: typeof fetch;
  constructor(private o: HttpJudgeOptions) {
    this.gate = new Semaphore(o.maxConcurrency);
    this.fetch = o.fetchImpl ?? fetch;
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' };
    if (this.o.authToken) h[this.o.authHeader || 'X-Auth-Token'] = this.o.authToken;
    if (this.o.rapidApiHost) h['X-RapidAPI-Host'] = this.o.rapidApiHost;
    return h;
  }

  /** `null` for a 404 when `missingOk`, so a poll can tell a forgotten token from a real error. */
  private async request(method: string, path: string, body?: unknown, missingOk = false): Promise<any> {
    return this.gate.run(async () => {
      const url = this.o.baseUrl.replace(/\/+$/, '') + path;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.o.timeoutMs);
      let res: Response;
      try {
        res = await this.fetch(url, { method, headers: this.headers(), body: body === undefined ? undefined : JSON.stringify(body), signal: ctrl.signal });
      } catch (e: any) {
        if (e?.name === 'AbortError') throw new JudgeError('timeout', `Judge0 request timed out after ${this.o.timeoutMs} ms`, true);
        throw new JudgeError('unavailable', `Judge0 unreachable: ${e?.cause?.code ?? e?.message ?? 'network error'}`, true);
      } finally {
        clearTimeout(timer);
      }
      if (res.status === 429) {
        const ra = Number(res.headers.get('retry-after'));
        throw new JudgeError('rate_limited', 'Judge0 rate limit reached', true, Number.isFinite(ra) && ra > 0 ? ra * 1000 : undefined);
      }
      if (res.status === 401 || res.status === 403) throw new JudgeError('auth', `Judge0 rejected credentials (${res.status})`, false);
      if (res.status >= 500) throw new JudgeError('unavailable', `Judge0 server error ${res.status}`, true);
      if (missingOk && res.status === 404) return null;
      const text = await res.text();
      let json: any = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        throw new JudgeError('unknown', `Judge0 returned non-JSON response (${res.status})`, true);
      }
      if (res.status >= 400) throw new JudgeError('bad_request', `Judge0 rejected request (${res.status}): ${JSON.stringify(json).slice(0, 300)}`, false);
      return json;
    });
  }

  private toPayload(r: JudgeRequest) {
    return {
      language_id: r.languageId,
      source_code: b64(r.source),
      stdin: b64(r.stdin),
      cpu_time_limit: r.cpuTimeLimitSec,
      wall_time_limit: Math.min(r.cpuTimeLimitSec * 3 + 1, 20),
      memory_limit: r.memoryLimitKb,
      enable_network: false,
    };
  }

  async submitBatch(reqs: JudgeRequest[]): Promise<string[]> {
    if (reqs.length === 0) return [];
    if (this.o.useBatch && reqs.length > 1) {
      const out = await this.request('POST', '/submissions/batch?base64_encoded=true', { submissions: reqs.map((r) => this.toPayload(r)) });
      if (!Array.isArray(out)) throw new JudgeError('unknown', 'Unexpected batch response', true);
      return out.map((o: any, i: number) => {
        if (!o?.token) throw new JudgeError('bad_request', `Judge0 rejected test ${i + 1}: ${JSON.stringify(o).slice(0, 200)}`, false);
        return o.token as string;
      });
    }
    const tokens: string[] = [];
    for (const r of reqs) {
      const o = await this.request('POST', '/submissions?base64_encoded=true&wait=false', this.toPayload(r));
      if (!o?.token) throw new JudgeError('unknown', 'Judge0 returned no token', true);
      tokens.push(o.token);
    }
    return tokens;
  }

  private parse(o: any): JudgeResult {
    return {
      token: o.token,
      statusId: o.status_id ?? o.status?.id ?? 13,
      statusDescription: o.status?.description ?? '',
      stdout: unb64(o.stdout),
      stderr: unb64(o.stderr),
      compileOutput: unb64(o.compile_output),
      message: unb64(o.message),
      timeSec: o.time == null ? null : Number(o.time),
      memoryKb: o.memory == null ? null : Number(o.memory),
    };
  }

  async getBatch(tokens: string[]): Promise<JudgeResult[]> {
    if (tokens.length === 0) return [];
    if (this.o.useBatch && tokens.length > 1) {
      const out = await this.request('GET', `/submissions/batch?tokens=${tokens.map(encodeURIComponent).join(',')}&base64_encoded=true&fields=${FIELDS}`);
      const list: any[] = out?.submissions ?? [];
      const byToken = new Map(list.filter(Boolean).map((s) => [s.token, this.parse(s)]));
      return tokens.map((t) => byToken.get(t) ?? lost(t));
    }
    const res: JudgeResult[] = [];
    for (const t of tokens) {
      const o = await this.request('GET', `/submissions/${encodeURIComponent(t)}?base64_encoded=true&fields=${FIELDS}`, undefined, true);
      res.push(o ? this.parse(o) : lost(t));
    }
    return res;
  }

  async languages() {
    const list = await this.request('GET', '/languages');
    return (list as any[]).map((l) => ({ id: Number(l.id), name: String(l.name) }));
  }

  async health(): Promise<JudgeHealth> {
    const t0 = Date.now();
    try {
      const about = await this.request('GET', '/about');
      let queue: unknown;
      try {
        queue = await this.request('GET', '/workers');
      } catch {
        /* /workers may be restricted on hosted plans */
      }
      return { ok: true, mode: 'http', latencyMs: Date.now() - t0, version: about?.version, queue };
    } catch (e: any) {
      return { ok: false, mode: 'http', latencyMs: Date.now() - t0, error: e?.message ?? String(e) };
    }
  }
}
