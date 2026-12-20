import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { parse, SESSION_COOKIE } from '../app.js';
import { forbidden, notFound } from '../lib/errors.js';
import { getCompetition } from '../services/competition.js';
import { listRounds, roundPublicView, tickRounds } from '../services/rounds.js';
import { registerTeam, registrationSchema } from '../services/teams.js';
import { publicBoard } from '../services/round-board.js';
import { finalResults } from '../services/scores.js';
import { login, logout } from '../services/auth.js';

export async function publicRoutes(api: FastifyInstance, ctx: Ctx) {
  api.get('/health', async () => ({ ok: true, time: ctx.clock.now().toISOString() }));

  api.get('/ready', async (_req, reply) => {
    const checks: Record<string, unknown> = {};
    try {
      await ctx.sql`select 1`;
      checks.database = 'ok';
    } catch (e: any) {
      checks.database = 'error';
    }
    const [hb] = await ctx.sql`select max(last_beat_at) at from worker_heartbeats`.catch(() => [{ at: null }]);
    checks.worker = hb?.at && Date.now() - new Date(hb.at).getTime() < 15_000 ? 'ok' : 'stale';
    const judge = await ctx.judge.health();
    checks.judge = judge.ok ? `ok (${judge.mode})` : `unavailable (${judge.mode})`;
    const ok = checks.database === 'ok';
    return reply.status(ok ? 200 : 503).send({ ok, checks });
  });

  api.get('/public/event', async () => {
    const comp = await getCompetition(ctx.sql);
    const c = comp.config;
    const rounds = await listRounds(ctx.sql);
    const [{ registered }] = await ctx.sql`select count(*)::int registered from teams where status in ('registered','verified')`;
    const now = ctx.clock.now();
    return {
      eventName: c.eventName,
      tagline: c.tagline,
      organiser: c.organiser,
      venue: c.venue,
      eventDate: c.eventDate,
      hostCollegeName: c.hostCollegeName,
      registrationOpen: c.registrationOpen,
      capacity: c.capacity,
      registered,
      teamSize: c.teamSize,
      fees: c.fees,
      prizes: c.prizes,
      spectatorEnabled: c.leaderboard.spectatorEnabled,
      finalPublished: !!comp.finalResultsPublishedAt,
      rounds: rounds.filter((r) => r.enabled).map((r) => ({ ...roundPublicView(r, now), briefing: r.config.briefing })),
    };
  });

  api.post('/public/register', { config: { rateLimit: { max: 8, timeWindow: '10 minutes' } } }, async (req) => {
    const input = parse(registrationSchema, req.body);
    const result = await registerTeam(ctx, input, { id: null, role: 'anonymous', ip: req.ip });
    return result;
  });

  const spectatorGuard = async () => {
    const comp = await getCompetition(ctx.sql);
    if (!comp.config.leaderboard.spectatorEnabled) throw forbidden('Public leaderboard is disabled');
  };

  api.get('/public/leaderboard', async () => {
    await spectatorGuard();
    return publicBoard(ctx.sql, ctx.clock.now());
  });

  /** Projector view: active round timer, the current round's leaderboard, pinned announcements. */
  api.get('/public/projector', async () => {
    await spectatorGuard();
    await tickRounds(ctx);
    const rounds = await listRounds(ctx.sql);
    const now = ctx.clock.now();
    const active = rounds.find((r) => r.status === 'live' || r.status === 'paused') ?? null;
    const announcements = await ctx.sql`select id, body, severity, created_at from announcements where retracted_at is null and audience = 'all' order by pinned desc, created_at desc limit 3`;
    let relay = null;
    if (active?.kind === 'relay') {
      const { relayPosition } = await import('../domain/relay.js');
      const { elapsedSec } = await import('../domain/timing.js');
      const { timerOf } = await import('../services/rounds.js');
      relay = relayPosition(active.config as any, elapsedSec(timerOf(active), now));
    }
    return {
      active: active ? roundPublicView(active, now) : null,
      relay,
      next: rounds.find((r) => r.enabled && ['ready', 'scheduled'].includes(r.status))?.title ?? null,
      leaderboard: await publicBoard(ctx.sql, now),
      announcements,
    };
  });

  api.get('/public/results', async () => {
    const r = await finalResults(ctx.sql);
    if (!r) throw notFound('Final results have not been published yet');
    return r;
  });

  api.get('/public/announcements', async (req) => {
    const staff = req.user && req.user.role !== 'participant';
    const audiences = staff ? ['all', 'participants', 'staff'] : req.user ? ['all', 'participants'] : ['all'];
    return ctx.sql`select id, body, severity, pinned, created_at from announcements where retracted_at is null and audience in ${ctx.sql(audiences)} order by pinned desc, created_at desc limit 30`;
  });

  // ---------------------------------------------------------------------------
  // Auth
  // ---------------------------------------------------------------------------

  api.post('/auth/login', { config: { rateLimit: { max: 12, timeWindow: '1 minute', hook: 'preHandler' /* after the body is read: the key needs the username */, keyGenerator: (req: any) => `${req.ip}:${String(req.body?.username ?? '').toLowerCase().slice(0, 40)}` } } }, async (req, reply) => {
    const body = parse(z.object({ username: z.string().min(1).max(60), password: z.string().min(1).max(200) }), req.body);
    const { token, expires } = await login(ctx, body.username, body.password, { ip: req.ip, userAgent: req.headers['user-agent'] });
    reply.setCookie(SESSION_COOKIE, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: ctx.env.NODE_ENV === 'production',
      expires,
    });
    return { ok: true };
  });

  api.post('/auth/logout', async (req, reply) => {
    if (req.user) await logout(ctx, req.user.sessionId);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  api.get('/auth/me', async (req) => {
    if (!req.user) return { user: null };
    const u = req.user;
    let team = null;
    if (u.teamId) {
      const [t] = await ctx.sql`select id, code, name, college from teams where id = ${u.teamId}`;
      team = t;
    }
    return { user: { id: u.id, username: u.username, displayName: u.displayName, role: u.role, teamId: u.teamId }, team, judgeMode: ctx.judge.mode };
  });
}
