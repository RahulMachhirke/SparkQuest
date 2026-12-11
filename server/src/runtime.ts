import { loadEnv, type Env } from './lib/env.js';
import { createDb } from './lib/db.js';
import { systemClock, TestClock } from './lib/clock.js';
import { EventBus } from './lib/events.js';
import { createJudge, type Ctx } from './context.js';

const consoleLog = {
  info: (...a: any[]) => console.log(...a),
  warn: (...a: any[]) => console.warn(...a),
  error: (...a: any[]) => console.error(...a),
  debug: () => {},
};

export function createContext(envSource: NodeJS.ProcessEnv = process.env, overrides: Partial<Ctx> = {}): Ctx {
  const env: Env = loadEnv(envSource);
  return {
    env,
    sql: overrides.sql ?? createDb(env),
    clock: overrides.clock ?? (env.ANVAY_TEST_CLOCK === '1' ? new TestClock() : systemClock),
    bus: overrides.bus ?? new EventBus(),
    judge: overrides.judge ?? createJudge(env),
    log: overrides.log ?? (consoleLog as any),
  };
}
