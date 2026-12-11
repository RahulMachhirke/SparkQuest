import postgres from 'postgres';
import type { Env } from './env.js';

export type Sql = postgres.Sql<{}>;
export type Tx = postgres.TransactionSql<{}>;
/** Either the pool or a transaction-scoped handle. */
export type Db = Sql | Tx;

export function createDb(env: Pick<Env, 'DATABASE_URL' | 'DATABASE_SSL' | 'DATABASE_POOL_MAX'>, opts: { max?: number } = {}): Sql {
  const ssl = env.DATABASE_SSL === 'disable' ? false : env.DATABASE_SSL === 'require' ? 'require' : { rejectUnauthorized: false };
  return postgres(env.DATABASE_URL, {
    max: opts.max ?? env.DATABASE_POOL_MAX,
    ssl: ssl as any,
    idle_timeout: 30,
    connect_timeout: 15,
    // Supabase transaction pooler (port 6543) does not support prepared statements.
    prepare: !/:6543\b/.test(env.DATABASE_URL),
    onnotice: () => {},
    types: {
      // numeric -> JS number (scores are small, 2 decimal places)
      numeric: { to: 1700, from: [1700], serialize: (v: number) => String(v), parse: (v: string) => Number(v) },
      // bigint -> number (ids/counts in this app stay far below 2^53)
      bigint: { to: 20, from: [20], serialize: (v: number) => String(v), parse: (v: string) => Number(v) },
    },
  });
}
