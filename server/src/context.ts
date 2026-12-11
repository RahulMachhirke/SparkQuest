import type { FastifyBaseLogger } from 'fastify';
import type { Env } from './lib/env.js';
import type { Sql } from './lib/db.js';
import type { Clock } from './lib/clock.js';
import type { EventBus } from './lib/events.js';
import type { JudgeAdapter } from './judge/types.js';
import { HttpJudge } from './judge/http.js';
import { DisabledJudge, MockJudge } from './judge/mock.js';

export interface Ctx {
  env: Env;
  sql: Sql;
  clock: Clock;
  bus: EventBus;
  judge: JudgeAdapter;
  log: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error' | 'debug'>;
}

export function createJudge(env: Env): JudgeAdapter {
  if (env.JUDGE0_MODE === 'http') {
    return new HttpJudge({
      baseUrl: env.JUDGE0_URL!,
      authHeader: env.JUDGE0_AUTH_HEADER,
      authToken: env.JUDGE0_AUTH_TOKEN,
      rapidApiHost: env.JUDGE0_RAPIDAPI_HOST,
      timeoutMs: env.JUDGE0_TIMEOUT_MS,
      maxConcurrency: env.JUDGE0_MAX_CONCURRENCY,
      useBatch: env.JUDGE0_USE_BATCH === 'true',
    });
  }
  if (env.JUDGE0_MODE === 'mock') return new MockJudge();
  return new DisabledJudge();
}
