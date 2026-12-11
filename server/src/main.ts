import { createContext } from './runtime.js';
import { buildApp } from './app.js';
import { bootstrap } from './engine.js';
import { createListenDb, listenConfigWarning } from './lib/db.js';
import { startWorker } from './worker.js';

async function main() {
  const ctx = createContext();
  await bootstrap(ctx);
  const app = await buildApp(ctx, { serveStatic: true });

  // Cross-process change notifications (worker -> API -> SSE clients).
  const listenWarning = listenConfigWarning(ctx.env);
  if (listenWarning) app.log.warn(listenWarning);
  const listenDb = createListenDb(ctx.env);
  await ctx.bus.listen(listenDb).catch((e) => app.log.warn({ err: e?.message }, 'LISTEN unavailable; clients fall back to polling'));

  // Optional in-process worker for single-machine deployments.
  const worker = process.env.RUN_WORKER_IN_API === 'true' ? startWorker(ctx) : null;

  await app.listen({ port: ctx.env.PORT, host: ctx.env.HOST });
  app.log.info({ judge: ctx.judge.mode, worker: worker ? 'in-process' : 'separate' }, 'ANVAY API ready');

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    await app.close();
    await worker?.stop();
    await listenDb.end({ timeout: 5 });
    await ctx.sql.end({ timeout: 5 });
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((e) => {
  console.error(e?.message ?? e);
  process.exit(1);
});
