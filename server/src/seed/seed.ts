import type { Ctx } from '../context.js';
import type { Actor } from '../lib/audit.js';
import { hashPassword } from '../lib/crypto.js';
import { createProblem, importQuestions } from '../services/content.js';
import { getRound } from '../services/rounds.js';
import { registerTeam } from '../services/teams.js';
import { BLIND_TASKS, BUG_HUNT, RELAY_PROBLEM, REVERSE_LOGIC_LISTINGS, SPRINT_PROBLEM } from './problems.js';
import { QUALIFIER, RAPID_FIRE } from './questions.js';

const SEED_ACTOR: Actor = { id: null, role: 'system' };

/** Load demonstration questions and problems into rounds that are still empty. */
export async function seedContent(ctx: Ctx) {
  const r1 = await getRound(ctx.sql, 'r1');
  const [{ n: q1 }] = await ctx.sql`select count(*)::int n from questions where round_id = ${r1.id}`;
  if (!q1) await importQuestions(ctx, SEED_ACTOR, 'r1', RAPID_FIRE, false);
  const qual = await getRound(ctx.sql, 'qualifier');
  const [{ n: q0 }] = await ctx.sql`select count(*)::int n from questions where round_id = ${qual.id}`;
  if (!q0) await importQuestions(ctx, SEED_ACTOR, 'qualifier', QUALIFIER, false);

  const ensure = async (key: string, items: { slug: string; title: string; version: any }[]) => {
    const round = await getRound(ctx.sql, key);
    for (const p of items) {
      const [exists] = await ctx.sql`select 1 from problems where round_id = ${round.id} and slug = ${p.slug}`;
      if (!exists) await createProblem(ctx, SEED_ACTOR, key, p);
    }
  };
  await ensure('r2', BUG_HUNT);
  await ensure('r3', BLIND_TASKS);
  await ensure('r5', [RELAY_PROBLEM]);
  await ensure('tiebreak', [SPRINT_PROBLEM]);

  const r4 = await getRound(ctx.sql, 'r4');
  if (!(r4.rawConfig?.listings?.length)) {
    await ctx.sql`update rounds set config = config || ${ctx.sql.json({ listings: REVERSE_LOGIC_LISTINGS })} where id = ${r4.id}`;
  }
}

const FIRST = ['Aarav', 'Sneha', 'Rohan', 'Pooja', 'Aditya', 'Tanvi', 'Kunal', 'Ananya', 'Siddharth', 'Yash', 'Isha', 'Rutwik', 'Meera', 'Omkar', 'Prachi', 'Varun', 'Neha', 'Harsh', 'Riya', 'Tejas'];
const LAST = ['Sharma', 'Patil', 'Deshmukh', 'More', 'Shinde', 'Verma', 'Joshi', 'Rane', 'Bhosale', 'Jadhav', 'Kulkarni', 'Pawar', 'Gaikwad', 'Naik', 'Kale'];
const TEAM_NAMES = ['Null Pointers', 'Binary Beasts', 'Stack Smashers', 'Syntax Sentinels', 'Runtime Rebels', 'Off By One', 'Segfault Society', 'Heap Heroes', 'Lambda League', 'Kernel Panic', 'Byte Brigade', 'Recursion Ring', 'Merge Conflict', 'Dangling Refs', 'Big O Crew', 'Cache Miss', 'Deadlock Duo', 'Pivot Point', 'Hash Collision', 'Bit Shifters'];
const COLLEGES = ['PCCOER, Ravet', 'PCCOE, Akurdi', 'DYPIEMR, Akurdi', 'VIT, Pune', 'AISSMS IOIT, Pune', 'MIT WPU, Pune'];

/**
 * Register `count` demonstration teams with a deterministic mix of 2-, 3- and 4-member teams.
 * Optionally verifies them and sets each team login's password to `password` (demo only).
 */
export async function seedTeams(ctx: Ctx, count: number, opts: { verify: boolean; password?: string }) {
  const sizes = [4, 3, 2, 4, 3];
  const created: { id: string; code: string; name: string; size: number }[] = [];
  const hash = opts.password ? await hashPassword(opts.password) : null;
  for (let i = 0; i < count; i++) {
    const size = sizes[i % sizes.length]!;
    const college = COLLEGES[i % COLLEGES.length]!;
    const name = TEAM_NAMES[i % TEAM_NAMES.length]! + (i >= TEAM_NAMES.length ? ` ${Math.floor(i / TEAM_NAMES.length) + 1}` : '');
    const members = Array.from({ length: size }, (_, k) => ({
      name: `${FIRST[(i * 3 + k) % FIRST.length]} ${LAST[(i * 2 + k * 5) % LAST.length]}`,
      email: `team${i + 1}.m${k + 1}@example.edu`,
      phone: '',
      year: ['SE', 'TE', 'BE'][k % 3]!,
    }));
    const t = await registerTeam(
      ctx,
      { teamName: name, college, isHostCollege: college.startsWith('PCCOER'), contactEmail: `team${i + 1}@example.edu`, contactPhone: '+91 90000 0' + String(1000 + i).padStart(4, '0'), members, acceptRules: true },
      SEED_ACTOR,
      { bypassClosed: true },
    );
    if (opts.verify) {
      await ctx.sql`update teams set status = 'verified', verified_at = now(), fee_paid = true, payment_ref = ${'DEMO-' + t.code} where id = ${t.id}`;
      if (hash) await ctx.sql`update users set password_hash = ${hash} where team_id = ${t.id} and team_login`;
    }
    created.push({ id: t.id, code: t.code, name: t.name, size });
  }
  return created;
}

export async function ensureStaff(ctx: Ctx, users: { username: string; name: string; role: 'admin' | 'organiser' | 'evaluator'; password: string }[]) {
  for (const u of users) {
    const hash = await hashPassword(u.password);
    await ctx.sql`
      insert into users (username, display_name, role, password_hash) values (${u.username}, ${u.name}, ${u.role}, ${hash})
      on conflict (username) do update set password_hash = excluded.password_hash, display_name = excluded.display_name, role = excluded.role`;
  }
}
