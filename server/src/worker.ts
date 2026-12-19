import { hostname } from 'node:os';
import type { Ctx } from './context.js';
import { createListenDb } from './lib/db.js';
import { claimJob, processJob } from './services/evaluation.js';
import { tickRounds } from './services/rounds.js';
import { tickLive } from './services/live-quiz.js';
import { tickRelay } from './services/relay.js';

/**
 * Evaluation worker: drains the durable queue with bounded concurrency, ends rounds at their
 * deadline and snapshots relay hand-offs. Safe to run several instances (SKIP LOCKED claims).
 */
export function startWorker(ctx: Ctx, opts: { concurrency?: number; id?: string } = {}) {
  const workerId = opts.id ?? ctx.env.WORKER_ID ?? `${hostname()}-${process.pid}`;
  const concurrency = opts.concurrency ?? Math.max(1, ctx.env.JUDGE0_MAX_CONCURRENCY);
  let stopping = false;
  let wake: (() => void) | null = null;
  const loops: Promise<void>[] = [];

  const sleep = (ms: number) =>
    new Promise<void>((res) => {
      const t = setTimeout(() => {
        wake = null;
        res();
      }, ms);
      wake = () => {
        clearTimeout(t);
        wake = null;
        res();
      };
    });

  const loop = async () => {
    while (!stopping) {
      try {
        const job = await claimJob(ctx, workerId);
        if (job) {
          await processJob(ctx, job);
          continue;
        }
      } catch (e: any) {
        ctx.log.error({ err: e?.message }, 'worker loop error');
      }
      await sleep(ctx.env.WORKER_POLL_MS);
    }
  };

  for (let i = 0; i < concurrency; i++) loops.push(loop());

  const ticker = setInterval(async () => {
    try {
      await tickRounds(ctx);
      await tickLive(ctx);
      await tickRelay(ctx);
      await ctx.sql`
        insert into worker_heartbeats (worker_id, last_beat_at, info) values (${workerId}, now(), ${ctx.sql.json({ concurrency, judge: ctx.judge.mode })})
        on conflict (worker_id) do update set last_beat_at = now(), info = excluded.info`;
    } catch (e: any) {
      ctx.log.error({ err: e?.message }, 'worker tick error');
    }
  }, 1000);

  // Wake promptly when a submission is enqueued. A separate connection, because the main pool
  // may be Supabase's transaction pooler, which does not keep LISTEN subscriptions.
  const listenDb = ctx.env.DATABASE_LISTEN_URL ? createListenDb(ctx.env) : ctx.sql;
  listenDb.listen('anvay_jobs', () => wake?.()).catch((e) => ctx.log.warn({ err: e?.message }, 'LISTEN anvay_jobs unavailable; polling only'));

  return {
    workerId,
    async stop() {
      stopping = true;
      clearInterval(ticker);
      wake?.();
      await Promise.all(loops);
      if (listenDb !== ctx.sql) await listenDb.end({ timeout: 2 }).catch(() => {});
    },
  };
}
