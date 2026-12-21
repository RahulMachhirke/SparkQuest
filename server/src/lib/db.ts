import postgres from 'postgres';
import type { Env } from './env.js';

export type Sql = postgres.Sql<{}>;
export type Tx = postgres.TransactionSql<{}>;
/** Either the pool or a transaction-scoped handle. */
export type Db = Sql | Tx;

export function createDb(env: Pick<Env, 'DATABASE_URL' | 'DATABASE_SSL' | 'DATABASE_POOL_MAX'>, opts: { max?: number } = {}): Sql {
  const ssl = env.DATABASE_SSL === 'disable' ? false : env.DATABASE_SSL === 'require' ? 'require' : { rejectUnauthorized: false };
  const transactionPooler = /:6543\b/.test(env.DATABASE_URL);
  return postgres(env.DATABASE_URL, {
    max: opts.max ?? env.DATABASE_POOL_MAX,
    ssl: ssl as any,
    idle_timeout: 30,
    connect_timeout: 15,
    // Supabase transaction pooler (port 6543) does not support prepared statements.
    prepare: !transactionPooler,
    // It also hangs when several queries are sent down one connection without waiting for replies.
    ...(transactionPooler ? { max_pipeline: 1 } : {}),
    onnotice: () => {},
    types: {
      // numeric -> JS number (scores are small, 2 decimal places)
      numeric: { to: 1700, from: [1700], serialize: (v: number) => String(v), parse: (v: string) => Number(v) },
      // bigint -> number (ids/counts in this app stay far below 2^53)
      bigint: { to: 20, from: [20], serialize: (v: number) => String(v), parse: (v: string) => Number(v) },
    },
  });
}

/**
 * Connection for LISTEN/NOTIFY. Supabase's transaction pooler (port 6543) drops LISTEN, so this
 * uses DATABASE_LISTEN_URL (session pooler or direct, port 5432) when set.
 */
export function createListenDb(env: Pick<Env, 'DATABASE_URL' | 'DATABASE_LISTEN_URL' | 'DATABASE_SSL' | 'DATABASE_POOL_MAX'>): Sql {
  return createDb({ ...env, DATABASE_URL: env.DATABASE_LISTEN_URL || env.DATABASE_URL }, { max: 1 });
}

/** A warning to log at start-up when live updates would silently degrade to polling, else null. */
export function listenConfigWarning(env: Pick<Env, 'DATABASE_URL' | 'DATABASE_LISTEN_URL'>): string | null {
  if (!env.DATABASE_LISTEN_URL && /:6543\b/.test(env.DATABASE_URL)) {
    return 'DATABASE_URL is a transaction pooler (port 6543) and DATABASE_LISTEN_URL is not set: live updates will fall back to polling. Set DATABASE_LISTEN_URL to the session pooler (port 5432).';
  }
  return null;
}

/** True for a database on this machine or in docker-compose (the only ones a reset may touch by default). */
export function isLocalDatabase(url: string): boolean {
  return /@(localhost|127\.0\.0\.1|\[::1\]|db|postgres)(:|\/)/.test(url);
}

/** True for a Supabase-hosted database (pooler or direct connection). */
export function isSupabaseDatabase(url: string): boolean {
  return /\.supabase\.(co|com)(:|\/)/.test(url);
}

/**
 * Drops every table, type and function in `public` and recreates the schema.
 * On Supabase the schema also carries grants for its built-in roles; they are restored so the
 * project's dashboard and API keep working. Callers must check isLocalDatabase first.
 */
export async function resetPublicSchema(sql: Sql): Promise<void> {
  await sql.unsafe(`
    drop schema public cascade;
    create schema public;
    grant usage, create on schema public to current_user;
    grant usage on schema public to public;
    do $$
    declare r text;
    begin
      foreach r in array array['anon', 'authenticated', 'service_role', 'postgres'] loop
        if exists (select 1 from pg_roles where rolname = r) then
          execute format('grant all on schema public to %I', r);
        end if;
      end loop;
    end $$;
  `);
}
