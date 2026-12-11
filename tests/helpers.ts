import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { createContext } from '../server/src/runtime';
import { bootstrap } from '../server/src/engine';
import { buildApp } from '../server/src/app';
import { TestClock } from '../server/src/lib/clock';
import { MockJudge } from '../server/src/judge/mock';
import { ensureStaff, seedContent, seedTeams } from '../server/src/seed/seed';
import { drainQueue } from '../server/src/services/evaluation';
import type { Ctx } from '../server/src/context';
import { isLocalDatabase, resetPublicSchema } from '../server/src/lib/db';

/**
 * Every test run wipes this database. Local Docker by default; a hosted (Supabase) test project
 * works too: use its session pooler or direct URL (port 5432, needed for LISTEN/NOTIFY), set
 * TEST_DATABASE_SSL=require and ANVAY_ALLOW_RESET=1. Never point it at the event's database.
 */
export const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://anvay:anvay@localhost:54329/anvay_test';
const TEST_DB_SSL = process.env.TEST_DATABASE_SSL ?? 'disable';
if (!isLocalDatabase(TEST_DB) && process.env.ANVAY_ALLOW_RESET !== '1') {
  throw new Error('TEST_DATABASE_URL is not a local database and tests wipe it. Set ANVAY_ALLOW_RESET=1 if this is a throwaway test project.');
}
export const PASSWORD = 'test-password-123';

export interface Harness {
  ctx: Ctx;
  app: FastifyInstance;
  clock: TestClock;
  judge: MockJudge;
  teams: { id: string; code: string; name: string; size: number }[];
  login(username: string): Promise<Client>;
  drain(): Promise<number>;
  close(): Promise<void>;
}

export interface Client {
  get(url: string): Promise<{ status: number; body: any }>;
  post(url: string, body?: unknown): Promise<{ status: number; body: any }>;
  put(url: string, body?: unknown): Promise<{ status: number; body: any }>;
  patch(url: string, body?: unknown): Promise<{ status: number; body: any }>;
}

/** Fresh schema, demo content, N verified teams, staff accounts, mock judge, test clock. */
export async function createHarness(opts: { teams?: number } = {}): Promise<Harness> {
  const clock = new TestClock();
  const judge = new MockJudge();
  judge.pendingPolls = 0;
  const ctx = createContext(
    { NODE_ENV: 'test', DATABASE_URL: TEST_DB, DATABASE_SSL: TEST_DB_SSL, SESSION_SECRET: 'test-secret-0123456789abcdef0123456789', JUDGE0_MODE: 'mock', ANVAY_TEST_CLOCK: '1', DATABASE_POOL_MAX: '5' } as any,
    { clock, judge, log: { info() {}, warn() {}, error() {}, debug() {} } as any },
  );
  await resetPublicSchema(ctx.sql);
  await bootstrap(ctx);
  await seedContent(ctx);
  const teams = await seedTeams(ctx, opts.teams ?? 4, { verify: true, password: PASSWORD });
  await ensureStaff(ctx, [
    { username: 'admin', name: 'Admin', role: 'admin', password: PASSWORD },
    { username: 'organiser', name: 'Organiser', role: 'organiser', password: PASSWORD },
    { username: 'evaluator', name: 'Evaluator', role: 'evaluator', password: PASSWORD },
  ]);
  const app = await buildApp(ctx);

  const client = (cookie: string): Client => {
    const call = async (method: any, url: string, body?: unknown) => {
      const res = await app.inject({ method, url, payload: body as any, headers: { cookie, 'x-anvay-csrf': '1', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) } });
      let parsed: any = res.body;
      try {
        parsed = JSON.parse(res.body);
      } catch {}
      return { status: res.statusCode, body: parsed };
    };
    return { get: (u) => call('GET', u), post: (u, b = {}) => call('POST', u, b), put: (u, b = {}) => call('PUT', u, b), patch: (u, b = {}) => call('PATCH', u, b) };
  };

  return {
    ctx,
    app,
    clock,
    judge,
    teams,
    async login(username) {
      const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password: PASSWORD }, headers: { 'x-anvay-csrf': '1' } });
      if (res.statusCode !== 200) throw new Error(`login ${username} failed: ${res.body}`);
      const c = res.cookies.find((x) => x.name === 'anvay_sid')!;
      return client(`anvay_sid=${c.value}`);
    },
    drain: () => drainQueue(ctx, 'test-worker'),
    async close() {
      await app.close();
      await ctx.sql.end({ timeout: 2 });
    },
  };
}

export const key = () => randomUUID();

/** Confirm settings + round config, ready and start a round as organiser. */
export async function startRound(org: Client, roundKey: string, configPatch: Record<string, unknown> = {}) {
  await org.post('/api/admin/config/confirm');
  let r = await org.get(`/api/admin/rounds/${roundKey}`);
  const p = await org.patch(`/api/admin/rounds/${roundKey}`, { config: { ...configPatch, confirmed: true }, version: r.body.version });
  if (p.status !== 200) throw new Error(JSON.stringify(p.body));
  r = await org.get(`/api/admin/rounds/${roundKey}`);
  const ready = await org.post(`/api/admin/rounds/${roundKey}/action`, { action: 'ready', version: r.body.version });
  if (ready.status !== 200) throw new Error(JSON.stringify(ready.body));
  const start = await org.post(`/api/admin/rounds/${roundKey}/action`, { action: 'start', version: ready.body.version });
  if (start.status !== 200) throw new Error(JSON.stringify(start.body));
  return start.body;
}
