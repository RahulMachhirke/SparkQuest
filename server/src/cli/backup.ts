import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createContext } from '../runtime.js';
import { exportSnapshot } from '../services/backup.js';

/**
 * Logical JSON snapshot of all competition data (password hashes and sessions excluded).
 * Complements, not replaces, a pg_dump of the database (see docs/DEPLOYMENT.md).
 */
const ctx = createContext();
const dir = path.resolve(process.argv[2] ?? 'backups');
await mkdir(dir, { recursive: true });
const snap = await exportSnapshot(ctx.sql);
const file = path.join(dir, `anvay-snapshot-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
await writeFile(file, JSON.stringify(snap));
const counts = Object.entries(snap.tables).map(([t, r]) => `${t}=${(r as unknown[]).length}`).join(' ');
console.log(`Wrote ${file}\n${counts}`);
await ctx.sql.end();
