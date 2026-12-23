import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { actorOf, parse, requireTeam, requireUser } from '../app.js';
import { badRequest, forbidden } from '../lib/errors.js';
import { getCompetition } from '../services/competition.js';
import { getEntry, getRound, listRounds, requireParticipantAccess, roundPublicView, tickRounds } from '../services/rounds.js';
import { answerLive, tickLive } from '../services/live-quiz.js';
import { answerRapid, getQuizForTeam, saveAnswer, submitQuiz } from '../services/quiz.js';
import { participantProblems } from '../services/content.js';
import { createSubmission, listTeamSubmissions, participantSubmission, saveDraft } from '../services/submissions.js';
import { digitalDraw, participantBlindView } from '../services/blind.js';
import { participantRelayView, saveRelayCode, setRelayLanguage, takeLease, tickRelay } from '../services/relay.js';
import { publicBoard } from '../services/round-board.js';
import { isLanguageKey } from '../domain/languages.js';
import { isAvatar } from '../domain/avatars.js';
import { audit } from '../lib/audit.js';

const uuid = z.uuid();

export async function participantRoutes(api: FastifyInstance, ctx: Ctx) {
  api.get('/me/dashboard', async (req) => {
    const u = requireTeam(req);
    await tickRounds(ctx);
    const [team] = await ctx.sql`select id, code, name, college, avatar, qualification, advanced, status from teams where id = ${u.teamId}`;
    const members = await ctx.sql`select id, display_name, member_index, is_leader from users where team_id = ${u.teamId} and role = 'participant' and active and not team_login order by member_index`;
    const rounds = await listRounds(ctx.sql);
    const now = ctx.clock.now();
    const comp = await getCompetition(ctx.sql);
    const out = [];
    for (const r of rounds) {
      if (!r.enabled) continue;
      const entry = await getEntry(ctx.sql, r.id, u.teamId);
      if (r.key === 'tiebreak' && !entry) continue;
      const [res] = await ctx.sql`select 1 from quiz_results where round_id = ${r.id} and team_id = ${u.teamId}`;
      out.push({ ...roundPublicView(r, now, entry?.extraSec ?? 0), entered: !!entry && entry.status !== 'disqualified', entryStatus: entry?.status ?? null, quizSubmitted: !!res });
    }
    const announcements = await ctx.sql`select id, body, severity, pinned, created_at from announcements where retracted_at is null and audience in ('all','participants') order by pinned desc, created_at desc limit 20`;
    return {
      me: { id: u.id, name: u.displayName, username: u.username },
      team: { ...team, members: members.map((m) => ({ id: m.id, name: m.display_name, index: m.member_index, isLeader: m.is_leader })) },
      rounds: out,
      announcements,
      leaderboardVisible: comp.config.leaderboard.participantVisibility !== 'hidden',
      judgeMode: ctx.judge.mode,
      serverNow: now.toISOString(),
    };
  });

  api.get<{ Params: { key: string } }>('/rounds/:key', async (req) => {
    const u = requireTeam(req);
    await tickRounds(ctx);
    const { round, entry } = await requireParticipantAccess(ctx.sql, req.params.key, u.teamId, { allowBeforeLive: true });
    return { ...roundPublicView(round, ctx.clock.now(), entry.extraSec), entryStatus: entry.status };
  });

  // --- Quiz -----------------------------------------------------------------
  api.get<{ Params: { key: string } }>('/rounds/:key/quiz', async (req) => {
    const u = requireTeam(req);
    await tickRounds(ctx);
    return getQuizForTeam(ctx, req.params.key, u.teamId);
  });

  api.put<{ Params: { key: string; qid: string } }>('/rounds/:key/quiz/answers/:qid', async (req) => {
    const u = requireTeam(req);
    const body = parse(z.object({ selected: z.array(z.number().int().min(0).max(20)).max(20), markedReview: z.boolean().default(false) }), req.body);
    return saveAnswer(ctx, req.params.key, u.teamId, u.id, parse(uuid, req.params.qid), body.selected, body.markedReview);
  });

  // Rapid fire: lock the answer to the question on screen; the reply reveals how it scored.
  api.post<{ Params: { key: string; qid: string } }>('/rounds/:key/quiz/rapid/:qid', async (req) => {
    const u = requireTeam(req);
    const body = parse(z.object({ selected: z.array(z.number().int().min(0).max(20)).max(20) }), req.body);
    return answerRapid(ctx, req.params.key, u.teamId, u.id, parse(uuid, req.params.qid), body.selected, req.receivedAt!);
  });

  /** The team picks its logo from the built-in set. */
  api.patch('/me/avatar', async (req) => {
    const u = requireTeam(req);
    const { avatar } = parse(z.object({ avatar: z.string().refine(isAvatar, 'Choose a logo from the list') }), req.body);
    await ctx.sql.begin(async (tx) => {
      await tx`update teams set avatar = ${avatar} where id = ${u.teamId}`;
      await audit(tx, actorOf(req), 'team.avatar', 'team', u.teamId, { avatar });
      for (const topic of ['staff', 'quiz', 'leaderboard', `team:${u.teamId}`]) await ctx.bus.publish(tx, topic);
    });
    return { avatar };
  });

  /** The team has the quiz waiting screen open, so the projector can show it as joined. */
  api.post<{ Params: { key: string } }>('/rounds/:key/lobby', async (req) => {
    const u = requireTeam(req);
    // Only marks the entry; nothing of the round's content is sent before it starts.
    const round = await getRound(ctx.sql, req.params.key);
    const entry = await getEntry(ctx.sql, round.id, u.teamId);
    if (!entry) throw forbidden('Your team is not entered in this round');
    if (entry.status === 'disqualified') throw forbidden('The host removed your team from this round. Talk to the organisers if this is a mistake.');
    const now = await ctx.sql`update round_entries set lobby_at = ${ctx.clock.now()} where round_id = ${round.id} and team_id = ${u.teamId} and lobby_at is null returning 1`;
    if (now.length) await ctx.bus.publish(ctx.sql, 'staff');
    return { joined: true };
  });

  // Live quiz: lock the answer to the question everyone is on. Right or wrong comes at the reveal.
  api.post<{ Params: { key: string; qid: string } }>('/rounds/:key/quiz/live/:qid', async (req) => {
    const u = requireTeam(req);
    const body = parse(z.object({ selected: z.array(z.number().int().min(0).max(20)).max(20) }), req.body);
    return answerLive(ctx, req.params.key, u.teamId, u.id, parse(uuid, req.params.qid), body.selected, req.receivedAt!);
  });

  api.post<{ Params: { key: string } }>('/rounds/:key/quiz/submit', async (req) => {
    const u = requireTeam(req);
    return submitQuiz(ctx, req.params.key, u.teamId, actorOf(req));
  });

  // --- Coding rounds ----------------------------------------------------------
  api.get<{ Params: { key: string } }>('/rounds/:key/problems', async (req) => {
    const u = requireTeam(req);
    await tickRounds(ctx);
    return participantProblems(ctx, req.params.key, u.teamId);
  });

  api.put<{ Params: { key: string; pid: string } }>('/rounds/:key/drafts/:pid', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req) => {
    const u = requireTeam(req);
    const body = parse(z.object({ language: z.string(), source: z.string().max(70000) }), req.body);
    return saveDraft(ctx, u.teamId, u.id, req.params.key, parse(uuid, req.params.pid), body.language, body.source);
  });

  api.post<{ Params: { key: string } }>('/rounds/:key/submissions', { config: { rateLimit: { max: 40, timeWindow: '1 minute' } } }, async (req) => {
    const u = requireTeam(req);
    const body = parse(
      z.object({
        problemId: uuid,
        language: z.string().refine(isLanguageKey, 'Unsupported language'),
        source: z.string().max(70000).optional(),
        kind: z.enum(['run', 'submit']),
        customInput: z.string().max(20000).nullish(),
        idempotencyKey: z.string().min(8).max(80),
      }),
      req.body,
    );
    return createSubmission(ctx, actorOf(req), u.teamId, req.params.key, body as any);
  });

  api.get<{ Params: { key: string } }>('/rounds/:key/submissions', async (req) => {
    const u = requireTeam(req);
    const { round } = await requireParticipantAccess(ctx.sql, req.params.key, u.teamId);
    return listTeamSubmissions(ctx.sql, round.id, u.teamId);
  });

  api.get<{ Params: { id: string } }>('/submissions/:id', async (req) => {
    const u = requireTeam(req);
    const id = parse(uuid, req.params.id);
    const [s] = await ctx.sql`select r.key, r.kind, r.config from submissions s join rounds r on r.id = s.round_id where s.id = ${id} and s.team_id = ${u.teamId}`;
    if (!s) throw forbidden('Submission not found');
    return participantSubmission(ctx.sql, id, u.teamId, s.kind === 'code' && !!s.config?.revealHiddenVerdicts);
  });

  // --- Blind coding -----------------------------------------------------------
  api.get<{ Params: { key: string } }>('/rounds/:key/blind', async (req) => {
    const u = requireTeam(req);
    await tickRounds(ctx);
    return participantBlindView(ctx, req.params.key, u.teamId, u.id);
  });

  api.post<{ Params: { key: string } }>('/rounds/:key/blind/draw', async (req) => {
    const u = requireTeam(req);
    const body = parse(z.object({ participantId: uuid }), req.body);
    return digitalDraw(ctx, req.params.key, u.teamId, actorOf(req), body.participantId);
  });

  // --- Relay ------------------------------------------------------------------
  api.get<{ Params: { key: string } }>('/rounds/:key/relay', async (req) => {
    const u = requireTeam(req);
    await tickRounds(ctx);
    await tickRelay(ctx);
    return participantRelayView(ctx, req.params.key, u.teamId, u.id);
  });

  api.put<{ Params: { key: string } }>('/rounds/:key/relay/code', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req) => {
    const u = requireTeam(req);
    const body = parse(z.object({ code: z.string().max(70000), baseVersion: z.number().int().min(0) }), req.body);
    return saveRelayCode(ctx, req.params.key, u.teamId, u.id, body.code, body.baseVersion);
  });

  api.post<{ Params: { key: string } }>('/rounds/:key/relay/language', async (req) => {
    const u = requireTeam(req);
    const body = parse(z.object({ language: z.string() }), req.body);
    await setRelayLanguage(ctx, req.params.key, u.teamId, u.id, body.language);
    return { ok: true };
  });

  api.post<{ Params: { key: string } }>('/rounds/:key/relay/lease', async (req) => {
    const u = requireTeam(req);
    const body = parse(z.object({ release: z.boolean().default(false) }), req.body ?? {});
    return takeLease(ctx, req.params.key, u.teamId, u.id, body.release);
  });

  // --- Leaderboard ------------------------------------------------------------
  api.get('/leaderboard', async (req) => {
    const u = requireUser(req);
    await tickLive(ctx);
    const comp = await getCompetition(ctx.sql);
    if (u.role === 'participant' && comp.config.leaderboard.participantVisibility === 'hidden') throw forbidden('The leaderboard is hidden until organisers publish results');
    return publicBoard(ctx.sql, ctx.clock.now());
  });

  void badRequest;
}
