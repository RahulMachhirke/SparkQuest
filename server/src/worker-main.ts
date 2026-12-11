import { createContext } from './runtime.js';
import { bootstrap } from './engine.js';
import { startWorker } from './worker.js';

async function main() {
  const ctx = createContext();
  await bootstrap(ctx);
  const health = await ctx.judge.health();
  console.log(`[worker] judge mode=${ctx.judge.mode} healthy=${health.ok}${health.error ? ` (${health.error})` : ''}`);
  const w = startWorker(ctx);
  console.log(`[worker] ${w.workerId} started`);
  const shutdown = async () => {
    console.log('[worker] stopping after in-flight jobs…');
    await w.stop();
    await ctx.sql.end({ timeout: 5 });
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((e) => {
  console.error(e?.message ?? e);
  process.exit(1);
});
