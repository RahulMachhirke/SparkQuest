import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ZodError, type ZodType } from 'zod';
import type { Ctx } from './context.js';
import { AppError, badRequest, forbidden, unauthorized } from './lib/errors.js';
import type { Actor } from './lib/audit.js';
import { sessionFromToken, type SessionUser } from './services/auth.js';
import { publicRoutes } from './routes/public.js';
import { participantRoutes } from './routes/participant.js';
import { adminRoutes } from './routes/admin.js';
import { eventRoutes } from './routes/events.js';
import { TestClock } from './lib/clock.js';

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser | null;
    /** Before any database work, so a busy database costs no team speed points. */
    receivedAt: Date | null;
  }
}

export const SESSION_COOKIE = 'anvay_sid';
export type Role = SessionUser['role'];

export function parse<T>(schema: ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw badRequest(r.error.issues[0]?.message ?? 'Invalid request', { issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
  }
  return r.data;
}

export function requireUser(req: FastifyRequest): SessionUser {
  if (!req.user) throw unauthorized();
  return req.user;
}

export function requireRole(req: FastifyRequest, ...roles: Role[]): SessionUser {
  const u = requireUser(req);
  if (!roles.includes(u.role)) throw forbidden();
  return u;
}

export function requireTeam(req: FastifyRequest): SessionUser & { teamId: string } {
  const u = requireRole(req, 'participant');
  if (!u.teamId) throw forbidden();
  return u as SessionUser & { teamId: string };
}

export function actorOf(req: FastifyRequest): Actor & { id: string } {
  const u = requireUser(req);
  return { id: u.id, role: u.role, ip: req.ip };
}


export async function buildApp(ctx: Ctx, opts: { serveStatic?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: ctx.env.NODE_ENV === 'test' ? false : { level: ctx.env.LOG_LEVEL, redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'] },
    trustProxy: ctx.env.TRUST_PROXY === 'true',
    bodyLimit: 1024 * 1024,
  });
  if (ctx.env.NODE_ENV !== 'test') ctx.log = app.log;

  await app.register(cookie, { secret: ctx.env.SESSION_SECRET });
  await app.register(rateLimit, {
    global: true,
    max: 900,
    timeWindow: '1 minute',
    // Whole college labs share one public IP: key on the session where possible.
    keyGenerator: (req) => req.cookies?.[SESSION_COOKIE]?.slice(0, 24) ?? req.ip,
    errorResponseBuilder: () => ({ statusCode: 429, error: { code: 'rate_limited', message: 'Too many requests. Slow down and try again.' } }),
  });

  app.decorateRequest('user', null);
  app.decorateRequest('receivedAt', null);

  app.addHook('onRequest', async (req) => {
    if (!req.url.startsWith('/api/')) return;
    req.receivedAt = ctx.clock.now();
    req.user = await sessionFromToken(ctx, req.cookies?.[SESSION_COOKIE]);
    const unsafe = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    if (unsafe) {
      // CSRF defence: custom header (forces CORS preflight, which we never grant) + origin check.
      if (req.headers['x-anvay-csrf'] !== '1') throw forbidden('Missing request header');
      const origin = req.headers.origin;
      if (origin) {
        const host = req.headers.host;
        const allowed = [ctx.env.PUBLIC_ORIGIN, `http://${host}`, `https://${host}`];
        if (!allowed.includes(origin)) throw forbidden('Cross-origin request refused');
      }
    }
  });

  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'same-origin');
    reply.header('X-Frame-Options', 'SAMEORIGIN');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
    else {
      reply.header(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'",
      );
    }
    return payload;
  });

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.status).send({ error: { code: err.code, message: err.message, details: err.details } });
    }
    if (err instanceof ZodError) return reply.status(400).send({ error: { code: 'bad_request', message: err.issues[0]?.message ?? 'Invalid request' } });
    if (err?.statusCode === 429) return reply.status(429).send({ error: { code: 'rate_limited', message: 'Too many requests. Slow down and try again.' } });
    if (err?.statusCode && err.statusCode < 500) return reply.status(err.statusCode).send({ error: { code: 'bad_request', message: err.message } });
    req.log?.error({ err }, 'unhandled error');
    ctx.log.error({ err: { message: err?.message, stack: err?.stack } }, 'unhandled error');
    return reply.status(500).send({ error: { code: 'internal', message: 'Something went wrong on the server. The error was logged.' } });
  });

  await app.register(async (api) => {
    await publicRoutes(api, ctx);
    await participantRoutes(api, ctx);
    await adminRoutes(api, ctx);
    await eventRoutes(api, ctx);
    if (ctx.env.ANVAY_TEST_CLOCK === '1' && ctx.env.NODE_ENV !== 'production' && ctx.clock instanceof TestClock) {
      const clock = ctx.clock;
      api.post('/test/clock', async (req) => {
        const body = req.body as { advanceMs?: number; reset?: boolean };
        if (body.reset) clock.reset();
        if (body.advanceMs) clock.advance(body.advanceMs);
        return { now: clock.now().toISOString() };
      });
    }
    api.all('/*', async () => {
      throw new AppError(404, 'not_found', 'Unknown API route');
    });
  }, { prefix: '/api' });

  if (opts.serveStatic) {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const dist = [path.resolve(here, '../dist'), path.resolve(here, '../../dist')].find((p) => existsSync(path.join(p, 'index.html')));
    if (dist) {
      await app.register(fastifyStatic, { root: dist, wildcard: false, maxAge: '1h', immutable: false });
      app.setNotFoundHandler((req: FastifyRequest, reply: FastifyReply) => {
        if (req.url.startsWith('/api/')) return reply.status(404).send({ error: { code: 'not_found', message: 'Not found' } });
        return reply.type('text/html').sendFile('index.html', { maxAge: 0 });
      });
    } else {
      ctx.log.warn('web build (dist/) not found; run "npm run build:web"');
    }
  }
  return app;
}
