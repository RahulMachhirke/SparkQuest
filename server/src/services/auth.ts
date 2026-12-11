import type { Ctx } from '../context.js';
import { audit } from '../lib/audit.js';
import { hashPassword, newToken, tokenHash, verifyPassword } from '../lib/crypto.js';
import { unauthorized } from '../lib/errors.js';
import { getConfig } from './competition.js';

export interface SessionUser {
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'organiser' | 'evaluator' | 'participant';
  teamId: string | null;
  sessionId: string;
}

// Constant-time-ish dummy hash so unknown usernames take as long as wrong passwords.
let dummyHash: Promise<string> | null = null;

export async function login(ctx: Ctx, username: string, password: string, meta: { ip?: string; userAgent?: string }) {
  const uname = username.trim().toLowerCase();
  const [u] = await ctx.sql`
    select u.*, t.status team_status from users u left join teams t on t.id = u.team_id where lower(u.username) = ${uname}`;
  dummyHash ??= hashPassword('not-a-real-password');
  const ok = await verifyPassword(password, u?.password_hash ?? (await dummyHash));
  if (!u || !ok || !u.active) {
    await audit(ctx.sql, { id: u?.id ?? null, role: 'anonymous', ip: meta.ip }, 'auth.login_failed', 'user', u?.id ?? null, { username: uname.slice(0, 40) });
    throw unauthorized('Incorrect username or password');
  }
  // One login per team: member roster rows never sign in, even if an older database gave them passwords.
  if (u.role === 'participant' && !u.team_login) {
    await audit(ctx.sql, { id: u.id, role: 'anonymous', ip: meta.ip }, 'auth.login_failed', 'user', u.id, { username: uname.slice(0, 40), reason: 'member_account' });
    throw unauthorized('Sign in with your team login (for example anv001), not a member account');
  }
  if (u.role === 'participant' && u.team_status !== 'verified') throw unauthorized('Your team has not been verified yet');
  const cfg = await getConfig(ctx.sql);
  if (u.role === 'participant' && cfg.sessions.singleDevice) {
    await ctx.sql`update sessions set revoked_at = now() where user_id = ${u.id} and revoked_at is null`;
  }
  const token = newToken();
  const expires = new Date(Date.now() + ctx.env.SESSION_TTL_HOURS * 3600_000);
  await ctx.sql`
    insert into sessions (token_hash, user_id, expires_at, ip, user_agent)
    values (${tokenHash(token, ctx.env.SESSION_SECRET)}, ${u.id}, ${expires}, ${meta.ip ?? null}, ${(meta.userAgent ?? '').slice(0, 200)})`;
  await audit(ctx.sql, { id: u.id, role: u.role, ip: meta.ip }, 'auth.login', 'user', u.id, {});
  return { token, expires };
}

export async function sessionFromToken(ctx: Ctx, token: string | undefined): Promise<SessionUser | null> {
  if (!token || token.length > 100) return null;
  const [s] = await ctx.sql`
    select s.id sid, s.last_seen_at, u.id, u.username, u.display_name, u.role, u.team_id, u.active, u.team_login, t.status team_status
    from sessions s join users u on u.id = s.user_id left join teams t on t.id = u.team_id
    where s.token_hash = ${tokenHash(token, ctx.env.SESSION_SECRET)} and s.revoked_at is null and s.expires_at > now()`;
  if (!s || !s.active) return null;
  if (s.role === 'participant' && (s.team_status !== 'verified' || !s.team_login)) return null;
  if (Date.now() - new Date(s.last_seen_at).getTime() > 60_000) {
    ctx.sql`update sessions set last_seen_at = now() where id = ${s.sid}`.catch(() => {});
  }
  return { id: s.id, username: s.username, displayName: s.display_name, role: s.role, teamId: s.team_id, sessionId: s.sid };
}

export async function logout(ctx: Ctx, sessionId: string) {
  await ctx.sql`update sessions set revoked_at = now() where id = ${sessionId}`;
}
