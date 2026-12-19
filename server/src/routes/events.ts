import type { FastifyInstance } from 'fastify';
import type { Ctx } from '../context.js';

const PUBLIC_TOPICS = new Set(['round', 'quiz', 'leaderboard', 'announcement']);
let connections = 0;
const MAX_CONNECTIONS = 2000;

/**
 * Server-sent events carrying only topic names. Clients refetch over authorised endpoints, so
 * this stream never carries scores, code or answers. Clients also poll as a fallback.
 */
export async function eventRoutes(api: FastifyInstance, ctx: Ctx) {
  api.get('/events', { config: { rateLimit: false } }, (req, reply) => {
    if (connections >= MAX_CONNECTIONS) {
      reply.status(503).send({ error: { code: 'unavailable', message: 'Too many live connections' } });
      return;
    }
    const user = req.user;
    const allowed = (topic: string) => {
      if (PUBLIC_TOPICS.has(topic)) return true;
      if (!user) return false;
      if (user.role !== 'participant') return true;
      const [kind, id] = topic.split(':');
      return !!id && id === user.teamId && (kind === 'team' || kind === 'relay' || kind === 'submission');
    };
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`retry: 3000\nevent: hello\ndata: ${JSON.stringify({ serverNow: ctx.clock.now().toISOString() })}\n\n`);
    connections++;
    const onEvent = (e: { topic: string; at: number }) => {
      if (allowed(e.topic)) res.write(`data: ${JSON.stringify({ topic: e.topic })}\n\n`);
    };
    ctx.bus.on('event', onEvent);
    const ping = setInterval(() => res.write(`event: ping\ndata: ${JSON.stringify({ serverNow: ctx.clock.now().toISOString() })}\n\n`), 20_000);
    req.raw.on('close', () => {
      connections--;
      clearInterval(ping);
      ctx.bus.off('event', onEvent);
    });
  });
}
