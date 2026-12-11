import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { Sql } from './db.js';

const here = path.dirname(fileURLToPath(import.meta.url));
// Works from both server/src/lib (tsx) and dist-server/lib (compiled).
const candidates = [path.resolve(here, '../../migrations'), path.resolve(here, '../../server/migrations')];

async function migrationsDir() {
  for (const c of candidates) {
    try {
      await readdir(c);
      return c;
    } catch {}
  }
  throw new Error('migrations directory not found');
}

/**
 * Applies pending forward-only SQL migrations inside one transaction each, guarded by an
 * advisory lock so that concurrently starting processes do not race.
 */
export async function migrate(sql: Sql, log: (m: string) => void = () => {}) {
  const dir = await migrationsDir();
  const files = (await readdir(dir)).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
  await sql`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
  const applied: string[] = [];
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(72710001)`;
    const done = new Set((await tx<{ name: string }[]>`select name from schema_migrations`).map((r) => r.name));
    for (const f of files) {
      if (done.has(f)) continue;
      const body = await readFile(path.join(dir, f), 'utf8');
      await tx.unsafe(body);
      await tx`insert into schema_migrations (name) values (${f})`;
      applied.push(f);
      log(`applied ${f}`);
    }
  });
  return applied;
}
