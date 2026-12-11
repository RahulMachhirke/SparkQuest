import { z } from 'zod';

/**
 * Environment validation. The process refuses to start with an invalid or unsafe configuration.
 */
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(8080),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  /** Direct (non-transaction-pooled) connection used for LISTEN/NOTIFY. Falls back to DATABASE_URL. */
  DATABASE_LISTEN_URL: z.string().optional(),
  DATABASE_SSL: z.enum(['disable', 'require', 'no-verify']).default('disable'),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(72).default(14),
  PUBLIC_ORIGIN: z.string().default('http://localhost:5173'),
  TRUST_PROXY: z.enum(['true', 'false']).default('false'),

  JUDGE0_MODE: z.enum(['http', 'mock', 'disabled']).default('disabled'),
  JUDGE0_URL: z.string().optional(),
  JUDGE0_AUTH_HEADER: z.string().optional(),     // e.g. X-Auth-Token  or  X-RapidAPI-Key
  JUDGE0_AUTH_TOKEN: z.string().optional(),
  JUDGE0_RAPIDAPI_HOST: z.string().optional(),   // e.g. judge0-ce.p.rapidapi.com
  JUDGE0_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(15000),
  JUDGE0_MAX_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
  JUDGE0_USE_BATCH: z.enum(['true', 'false']).default('true'),

  WORKER_ID: z.string().optional(),
  WORKER_POLL_MS: z.coerce.number().int().min(100).max(10000).default(750),
  /** Test-only controllable clock. Refused when NODE_ENV=production. */
  ANVAY_TEST_CLOCK: z.enum(['0', '1']).default('0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const env = parsed.data;
  if (env.NODE_ENV === 'production') {
    if (env.ANVAY_TEST_CLOCK === '1') throw new Error('ANVAY_TEST_CLOCK cannot be enabled in production');
    if (env.JUDGE0_MODE === 'mock') throw new Error('JUDGE0_MODE=mock is not allowed in production');
    if (/change-me|dev-secret/i.test(env.SESSION_SECRET)) throw new Error('SESSION_SECRET still has the example value');
  }
  if (env.JUDGE0_MODE === 'http' && !env.JUDGE0_URL) throw new Error('JUDGE0_URL is required when JUDGE0_MODE=http');
  return env;
}
