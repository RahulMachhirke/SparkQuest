import { createContext } from '../runtime.js';
import { bootstrap } from '../engine.js';
import { ensureStaff, seedContent, seedTeams } from '../seed/seed.js';

/**
 * Demo data for local development ONLY. Refuses to run in production.
 * Usage: npm run seed:demo -- [teamCount=15] [--reset]
 *   --reset drops every table first (local databases only; refused for hosted/Supabase URLs
 *           unless ANVAY_ALLOW_RESET=1 is also set).
 */
const ctx = createContext();
if (ctx.env.NODE_ENV === 'production') {
  console.error('Refusing to seed demo data in production.');
  process.exit(1);
}
const args = process.argv.slice(2);
if (args.includes('--reset')) {
  const url = ctx.env.DATABASE_URL;
  const local = /@(localhost|127\.0\.0\.1|\[::1\]|db|postgres)(:|\/)/.test(url);
  if (!local && process.env.ANVAY_ALLOW_RESET !== '1') {
    console.error('Refusing --reset on a non-local database. Set ANVAY_ALLOW_RESET=1 if you really mean it.');
    process.exit(1);
  }
  await ctx.sql.unsafe('drop schema public cascade; create schema public;');
  console.log('Database reset.');
}
await bootstrap(ctx);
await seedContent(ctx);
const count = Number(args.find((a) => /^\d+$/.test(a)) ?? 15);
const [{ n }] = await ctx.sql`select count(*)::int n from teams`;
const password = process.env.DEMO_PASSWORD ?? 'anvay-demo-2026';
if (n === 0) {
  const teams = await seedTeams(ctx, count, { verify: true, password });
  console.log(`Seeded ${teams.length} verified demo teams. Team logins are anv001 … anv${String(count).padStart(3, '0')} (one per team), password: ${password}`);
} else {
  console.log(`Teams already exist (${n}); skipping team seed.`);
}
await ensureStaff(ctx, [
  { username: 'admin', name: 'Demo Admin', role: 'admin', password },
  { username: 'organiser', name: 'Demo Organiser', role: 'organiser', password },
  { username: 'evaluator', name: 'Demo Evaluator', role: 'evaluator', password },
]);
console.log(`Staff: admin / organiser / evaluator — password: ${password}`);
await ctx.sql.end();
