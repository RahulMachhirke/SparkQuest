import { describe, expect, it } from 'vitest';
import { isLocalDatabase, isSupabaseDatabase, listenConfigWarning } from '../../server/src/lib/db';

const POOLER = 'postgres://postgres.abcd:pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres';
const SESSION = 'postgres://postgres.abcd:pw@aws-0-ap-south-1.pooler.supabase.com:5432/postgres';

describe('database URL rules (Docker and Supabase)', () => {
  it('treats Docker and localhost as local, Supabase as hosted', () => {
    expect(isLocalDatabase('postgres://anvay:anvay@localhost:54329/anvay')).toBe(true);
    expect(isLocalDatabase('postgres://anvay:anvay@db:5432/anvay')).toBe(true);
    expect(isLocalDatabase(POOLER)).toBe(false);
    expect(isSupabaseDatabase(POOLER)).toBe(true);
    expect(isSupabaseDatabase('postgres://postgres:pw@db.abcd.supabase.co:5432/postgres')).toBe(true);
    expect(isSupabaseDatabase('postgres://anvay:anvay@localhost:54329/anvay')).toBe(false);
  });

  it('warns when the transaction pooler is used without a LISTEN connection', () => {
    expect(listenConfigWarning({ DATABASE_URL: POOLER })).toMatch(/DATABASE_LISTEN_URL/);
    expect(listenConfigWarning({ DATABASE_URL: POOLER, DATABASE_LISTEN_URL: SESSION })).toBeNull();
    expect(listenConfigWarning({ DATABASE_URL: SESSION })).toBeNull();
    expect(listenConfigWarning({ DATABASE_URL: 'postgres://anvay:anvay@localhost:54329/anvay' })).toBeNull();
  });
});
