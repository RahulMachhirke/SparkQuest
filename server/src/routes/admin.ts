import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { actorOf, parse, requireRole } from '../app.js';
import { audit } from '../lib/audit.js';
import { hashPassword } from '../lib/crypto.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { competitionConfigSchema, parseRoundConfig, roundCommonSchema } from '../domain/config.js';
import { mapJudgeLanguages } from '../domain/languages.js';
import { allowedActions, remainingSec } from '../domain/timing.js';
import { getCompetition } from '../services/competition.js';
import { extendRound, getRound, listRounds, populateEntries, preflight, roundPublicView, tickRounds, timerOf, transitionRound } from '../services/rounds.js';
import { adminQuestions } from '../services/quiz.js';
import { adminProblem, adminProblemList, importQuestions } from '../services/content.js';
import { isAvatar } from '../domain/avatars.js';
import { parseQuestionFile, readSheetText } from '../services/question-file.js';
import { addMember, issueCredentials, listTeams, registerTeam, registrationSchema, updateMember, updateTeam } from '../services/teams.js';
import { invalidateSubmission, manualVerdict, requeueFailed, requeueSubmission, submissionSummary } from '../services/submissions.js';
import { queueStats, clearLanguageCache } from '../services/evaluation.js';
import { adminBlindOverview, recordAssignment } from '../services/blind.js';
import { evaluationDetail, evaluationQueue, saveEvaluation } from '../services/manual.js';
import { forceReleaseLease, manualHandoff, relayStateFor, restoreRevision, setWorkstationMode, tickRelay } from '../services/relay.js';
import { addAdjustment, buildLeaderboard, finalResults, podiumTies, publishFinalResults, recomputeRound, setFreeze, setScore, verifyScores, voidAdjustment } from '../services/scores.js';
import { applyQualification, qualificationPreview } from '../services/qualification.js';
import { finaliseQuiz, rapidProgress } from '../services/quiz.js';
import { hostNext, isLive, liveForHost, liveReview, resetLive, setAutoplay, tickLive } from '../services/live-quiz.js';
import { writeXlsx } from '../lib/xlsx.js';
import { roundRows } from '../services/round-board.js';
import { marksSheet, publishMarks, saveMarks } from '../services/marks.js';

const uuid = z.uuid();
const reason = z.string().trim().min(5, 'Give a reason (at least 5 characters)').max(500);

function csvEscape(v: unknown) {
  const s = v == null ? '' : String(v);
  // Neutralise spreadsheet formula injection.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
const toCsv = (rows: unknown[][]) => rows.map((r) => r.map(csvEscape).join(',')).join('\n') + '\n';

export async function adminRoutes(api: FastifyInstance, ctx: Ctx) {
  // ---------------------------------------------------------------------------
  // Overview
  // ---------------------------------------------------------------------------
  api.get('/admin/overview', async (req) => {
    requireRole(req, 'admin');
    await tickRounds(ctx);
    const comp = await getCompetition(ctx.sql);
    const now = ctx.clock.now();
    const rounds = await listRounds(ctx.sql);
    const [teams] = await ctx.sql`
      select count(*) filter (where status = 'registered')::int pending, count(*) filter (where status = 'verified')::int verified,
             count(*) filter (where status in ('rejected','withdrawn'))::int inactive, count(*) filter (where status = 'verified' and not fee_paid)::int unpaid
      from teams`;
    const [online] = await ctx.sql`select count(distinct u.team_id)::int teams from sessions s join users u on u.id = s.user_id where s.revoked_at is null and s.last_seen_at > now() - interval '3 minutes' and u.team_id is not null`;
    const queue = await queueStats(ctx);
    const judge = await ctx.judge.health();
    const roundRows = [];
    for (const r of rounds) {
      const [e] = await ctx.sql`
        select count(*)::int entered, count(*) filter (where e.status in ('submitted','finalised'))::int submitted
        from round_entries e join teams t on t.id = e.team_id where e.round_id = ${r.id} and t.status = 'verified'`;
      roundRows.push({ key: r.key, title: r.title, kind: r.kind, quizMode: r.kind === 'quiz' ? r.config.mode : null, status: r.status, enabled: r.enabled, remainingSec: remainingSec(timerOf(r), now), durationSec: r.durationSec, endsAt: r.endsAt, entered: e.entered, submitted: e.submitted, confirmed: r.config.confirmed, actions: allowedActions(r.status), version: r.version });
    }
    return {
      serverNow: now.toISOString(),
      configConfirmedAt: comp.configConfirmedAt,
      leaderboardFrozenAt: comp.leaderboardFrozenAt,
      finalResultsPublishedAt: comp.finalResultsPublishedAt,
      qualificationMethod: comp.config.qualification.method,
      capacity: comp.config.capacity,
      teams,
      onlineTeams: online.teams,
      rounds: roundRows,
      queue,
      judge,
    };
  });

  // ---------------------------------------------------------------------------
  // Configuration
  // ---------------------------------------------------------------------------
  api.get('/admin/config', async (req) => {
    requireRole(req, 'admin');
    const comp = await getCompetition(ctx.sql);
    return { config: comp.config, confirmedAt: comp.configConfirmedAt };
  });

  api.put('/admin/config', async (req) => {
    const actor = actorOf(req);
    requireRole(req, 'admin');
    const cfg = parse(competitionConfigSchema, req.body);
    await ctx.sql.begin(async (tx) => {
      const before = await getCompetition(tx);
      await tx`update competition set config = ${tx.json(cfg as any)}, config_confirmed_at = null, config_confirmed_by = null, updated_at = now() where id = 1`;
      await audit(tx, actor, 'config.update', 'competition', '1', { before: before.config, after: cfg });
      await ctx.bus.publish(tx, 'round');
    });
    clearLanguageCache();
    return { ok: true };
  });

  api.post('/admin/config/confirm', async (req) => {
    const actor = actorOf(req);
    requireRole(req, 'admin');
    await ctx.sql`update competition set config_confirmed_at = now(), config_confirmed_by = ${actor.id} where id = 1`;
    await audit(ctx.sql, actor, 'config.confirm', 'competition', '1');
    return { ok: true };
  });

  // ---------------------------------------------------------------------------
  // Teams
  // ---------------------------------------------------------------------------
  api.get('/admin/teams', async (req) => {
    requireRole(req, 'admin');
    return listTeams(ctx.sql);
  });

  api.post('/admin/teams', async (req) => {
    requireRole(req, 'admin');
    const extra = parse(z.object({ verify: z.boolean().default(false), feePaid: z.boolean().default(false) }), { verify: (req.body as any)?.verify, feePaid: (req.body as any)?.feePaid });
    const input = parse(registrationSchema, { ...(req.body as object), acceptRules: true });
    const team = await registerTeam(ctx, input, actorOf(req), { bypassClosed: true });
    // Teams added by organisers (help desk, spreadsheet import) can be verified in the same step.
    if (extra.verify || extra.feePaid) {
      await updateTeam(ctx, actorOf(req), team.id, { ...(extra.verify ? { status: 'verified' as const } : {}), ...(extra.feePaid ? { feePaid: true } : {}) });
    }
    return team;
  });

  /** Read an .xlsx team list. Nothing is saved: the admin checks the rows, then adds the teams. */
  api.post('/admin/teams/file', { bodyLimit: 5 * 1024 * 1024 }, async (req) => {
    requireRole(req, 'admin');
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw badRequest('Choose an Excel (.xlsx) file');
    return { rows: await readSheetText(req.body) };
  });

  api.patch<{ Params: { id: string } }>('/admin/teams/:id', async (req) => {
    requireRole(req, 'admin');
    const body = parse(
      z.object({
        name: z.string().trim().min(2).max(40).optional(),
        college: z.string().trim().min(2).max(120).optional(),
        avatar: z.string().refine(isAvatar, 'Choose a logo from the list').nullable().optional(),
        members: z.array(z.object({ id: uuid.optional(), name: z.string().trim().min(2, 'Member name is too short').max(60) })).max(6).optional(),
        feePaid: z.boolean().optional(),
        paymentRef: z.string().max(80).nullish(),
        notes: z.string().max(1000).nullish(),
        isHostCollege: z.boolean().optional(),
        status: z.enum(['registered', 'verified', 'rejected', 'withdrawn']).optional(),
      }),
      req.body,
    );
    await updateTeam(ctx, actorOf(req), parse(uuid, req.params.id), body);
    return { ok: true };
  });

  api.patch<{ Params: { id: string; uid: string } }>('/admin/teams/:id/members/:uid', async (req) => {
    requireRole(req, 'admin');
    const body = parse(z.object({ name: z.string().trim().min(2).max(60).optional(), email: z.string().max(120).nullish(), phone: z.string().max(30).nullish(), active: z.boolean().optional() }), req.body);
    await updateMember(ctx, actorOf(req), parse(uuid, req.params.id), parse(uuid, req.params.uid), body);
    return { ok: true };
  });

  api.post<{ Params: { id: string } }>('/admin/teams/:id/members', async (req) => {
    requireRole(req, 'admin');
    const body = parse(z.object({ name: z.string().trim().min(2).max(60) }), req.body);
    await addMember(ctx, actorOf(req), parse(uuid, req.params.id), body.name);
    return { ok: true };
  });

  api.post('/admin/teams/credentials', async (req) => {
    requireRole(req, 'admin');
    const body = parse(z.object({ teamIds: z.array(uuid).min(1).max(200), resetExisting: z.boolean().default(false) }), req.body);
    return issueCredentials(ctx, actorOf(req), body.teamIds, { resetExisting: body.resetExisting });
  });

  api.get('/admin/sessions', async (req) => {
    requireRole(req, 'admin');
    return ctx.sql`
      select s.id, s.created_at, s.last_seen_at, s.ip, s.user_agent, u.username, u.display_name, u.role, t.code team_code
      from sessions s join users u on u.id = s.user_id left join teams t on t.id = u.team_id
      where s.revoked_at is null and s.expires_at > now() order by s.last_seen_at desc limit 500`;
  });

  api.post<{ Params: { id: string } }>('/admin/sessions/:id/revoke', async (req) => {
    requireRole(req, 'admin');
    const id = parse(uuid, req.params.id);
    await ctx.sql`update sessions set revoked_at = now() where id = ${id}`;
    await audit(ctx.sql, actorOf(req), 'session.revoke', 'session', id);
    return { ok: true };
  });

  // ---------------------------------------------------------------------------
  // Staff accounts (admin only)
  // ---------------------------------------------------------------------------
  api.get('/admin/staff', async (req) => {
    requireRole(req, 'admin');
    return ctx.sql`select id, username, display_name, role, active, created_at from users where role <> 'participant' order by username`;
  });

  api.post('/admin/staff', async (req) => {
    requireRole(req, 'admin');
    const body = parse(z.object({ username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,30}$/, 'Username: 3–30 letters, digits, dot, dash or underscore'), displayName: z.string().trim().min(2).max(60), password: z.string().min(10, 'Password must be at least 10 characters').max(200) }), req.body);
    const [exists] = await ctx.sql`select 1 from users where lower(username) = ${body.username}`;
    if (exists) throw conflict('Username already exists');
    const [u] = await ctx.sql`insert into users (username, display_name, role, password_hash) values (${body.username}, ${body.displayName}, 'admin', ${await hashPassword(body.password)}) returning id`;
    await audit(ctx.sql, actorOf(req), 'staff.create', 'user', u.id, { username: body.username });
    return { id: u.id };
  });

  api.patch<{ Params: { id: string } }>('/admin/staff/:id', async (req) => {
    const me = requireRole(req, 'admin');
    const id = parse(uuid, req.params.id);
    const body = parse(z.object({ active: z.boolean().optional(), password: z.string().min(10).max(200).optional() }), req.body);
    if (id === me.id && body.active === false) throw badRequest('You cannot deactivate yourself');
    const [u] = await ctx.sql`select * from users where id = ${id} and role <> 'participant'`;
    if (!u) throw notFound('Staff account not found');
    await ctx.sql`update users set active = ${body.active ?? u.active}, password_hash = ${body.password ? await hashPassword(body.password) : u.password_hash} where id = ${id}`;
    if (body.active === false || body.password) await ctx.sql`update sessions set revoked_at = now() where user_id = ${id} and revoked_at is null`;
    await audit(ctx.sql, actorOf(req), 'staff.update', 'user', id, { active: body.active, passwordReset: !!body.password });
    return { ok: true };
  });

  // ---------------------------------------------------------------------------
  // Rounds
  // ---------------------------------------------------------------------------
  api.get('/admin/rounds', async (req) => {
    requireRole(req, 'admin');
    await tickRounds(ctx);
    const now = ctx.clock.now();
    return (await listRounds(ctx.sql)).map((r) => ({ key: r.key, seq: r.seq, title: r.title, kind: r.kind, quizMode: r.kind === 'quiz' ? r.config.mode : null, status: r.status, enabled: r.enabled, durationSec: r.durationSec, remainingSec: remainingSec(timerOf(r), now), confirmed: r.config.confirmed, weight: r.config.weight, version: r.version }));
  });

  api.get<{ Params: { key: string } }>('/admin/rounds/:key', async (req) => {
    requireRole(req, 'admin');
    await tickRounds(ctx);
    const r = await getRound(ctx.sql, req.params.key);
    const now = ctx.clock.now();
    const entries = await ctx.sql`
      select e.*, t.code, t.name, t.qualification, t.advanced from round_entries e join teams t on t.id = e.team_id where e.round_id = ${r.id} and t.status = 'verified' order by t.code`;
    return {
      key: r.key,
      title: r.title,
      kind: r.kind,
      status: r.status,
      enabled: r.enabled,
      version: r.version,
      durationSec: r.durationSec,
      startedAt: r.startedAt,
      endsAt: r.endsAt,
      endedAt: r.endedAt,
      publishedAt: r.publishedAt,
      remainingSec: remainingSec(timerOf(r), now),
      serverNow: now.toISOString(),
      config: r.config,
      actions: allowedActions(r.status),
      preflight: await preflight(ctx.sql, r),
      entries: entries.map((e) => ({ teamId: e.team_id, code: e.code, name: e.name, status: e.status, extraSec: e.extra_sec, startedAt: e.started_at, submittedAt: e.submitted_at, finalisedAt: e.finalised_at, note: e.note })),
    };
  });

  api.patch<{ Params: { key: string } }>('/admin/rounds/:key', async (req) => {
    requireRole(req, 'admin');
    const actor = actorOf(req);
    const body = parse(z.object({ title: z.string().trim().min(2).max(60).optional(), durationSec: z.number().int().min(60).max(6 * 3600).optional(), enabled: z.boolean().optional(), config: z.record(z.string(), z.any()).optional(), version: z.number().int() }), req.body);
    return ctx.sql.begin(async (tx) => {
      const r = await getRound(tx, req.params.key, true);
      if (r.version !== body.version) throw conflict('Round changed since you loaded it. Refresh and retry.');
      if (body.durationSec !== undefined && !['draft', 'scheduled', 'ready'].includes(r.status)) throw conflict('Use "extend time" once the round has started');
      let config = r.rawConfig;
      if (body.config) {
        const merged = { ...r.rawConfig, ...body.config };
        // Editing anything other than the confirmation flag clears confirmation.
        const changedKeys = Object.keys(body.config).filter((k) => k !== 'confirmed' && JSON.stringify(body.config![k]) !== JSON.stringify(r.rawConfig?.[k]));
        if (changedKeys.length && body.config.confirmed !== true) merged.confirmed = false;
        try {
          parseRoundConfig(r.kind, merged);
        } catch (e: any) {
          throw badRequest('Invalid round configuration: ' + (e?.issues?.[0]?.message ?? e.message));
        }
        if (!['draft', 'scheduled', 'ready'].includes(r.status)) {
          const locked = changedKeys.filter((k) => !['briefing', 'confirmed', 'weight'].includes(k));
          if (locked.length) throw conflict(`These settings are locked while the round is ${r.status}: ${locked.join(', ')}`);
        }
        config = merged;
      }
      await tx`update rounds set title = ${body.title ?? r.title}, duration_sec = ${body.durationSec ?? r.durationSec}, enabled = ${body.enabled ?? r.enabled},
               config = ${tx.json(config)}, version = version + 1, updated_at = now() where id = ${r.id}`;
      await audit(tx, actor, 'round.configure', 'round', r.key, { title: body.title, durationSec: body.durationSec, enabled: body.enabled, config: body.config });
      await ctx.bus.publish(tx, 'round');
      return { ok: true };
    });
  });

  api.post<{ Params: { key: string } }>('/admin/rounds/:key/action', async (req) => {
    requireRole(req, 'admin');
    const body = parse(z.object({ action: z.enum(['schedule', 'ready', 'start', 'pause', 'resume', 'end', 'evaluate', 'review', 'publish', 'unpublish', 'reopen_draft']), version: z.number().int(), force: z.boolean().optional() }), req.body);
    const r = await transitionRound(ctx, req.params.key, body.action, actorOf(req), body.version, { force: body.force });
    return { status: r.status, version: r.version };
  });

  api.post<{ Params: { key: string } }>('/admin/rounds/:key/extend', async (req) => {
    requireRole(req, 'admin');
    const body = parse(z.object({ seconds: z.number().int(), teamId: uuid.optional(), reason: z.string().max(300).default('') }), req.body);
    await extendRound(ctx, req.params.key, body.seconds, actorOf(req), body.teamId, body.reason);
    return { ok: true };
  });

  api.post<{ Params: { key: string } }>('/admin/rounds/:key/entries', async (req) => {
    requireRole(req, 'admin');
    const actor = actorOf(req);
    const body = parse(z.object({ populate: z.boolean().optional(), add: z.array(uuid).optional(), remove: z.array(uuid).optional(), disqualify: z.array(uuid).optional(), reinstate: z.array(uuid).optional(), note: z.string().max(300).optional() }), req.body);
    return ctx.sql.begin(async (tx) => {
      const r = await getRound(tx, req.params.key, true);
      let populated = 0;
      if (body.populate) populated = await populateEntries(tx, r);
      for (const id of body.add ?? []) {
        const [t] = await tx`select status from teams where id = ${id}`;
        if (t?.status !== 'verified') throw badRequest('Only verified teams can be entered');
        await tx`insert into round_entries (round_id, team_id, note) values (${r.id}, ${id}, ${body.note ?? null}) on conflict do nothing`;
      }
      if (body.remove?.length) {
        if (!['draft', 'scheduled', 'ready'].includes(r.status)) throw conflict('Use disqualify once the round has started');
        await tx`delete from round_entries where round_id = ${r.id} and team_id in ${tx(body.remove)}`;
      }
      if (body.disqualify?.length) await tx`update round_entries set status = 'disqualified', note = ${body.note ?? null} where round_id = ${r.id} and team_id in ${tx(body.disqualify)}`;
      if (body.reinstate?.length) await tx`update round_entries set status = 'eligible', note = ${body.note ?? null} where round_id = ${r.id} and team_id in ${tx(body.reinstate)} and status = 'disqualified'`;
      await audit(tx, actor, 'round.entries', 'round', r.key, body);
      await ctx.bus.publish(tx, 'round');
      if (body.disqualify?.length || body.reinstate?.length) for (const topic of ['quiz', 'leaderboard', 'staff']) await ctx.bus.publish(tx, topic);
      for (const id of [...(body.disqualify ?? []), ...(body.reinstate ?? [])]) await ctx.bus.publish(tx, `team:${id}`);
      return { ok: true, populated };
    });
  });

  api.post<{ Params: { key: string; teamId: string } }>('/admin/rounds/:key/quiz/:teamId/finalise', async (req) => {
    requireRole(req, 'admin');
    const teamId = parse(uuid, req.params.teamId);
    return ctx.sql.begin(async (tx) => {
      const r = await getRound(tx, req.params.key);
      if (r.kind !== 'quiz') throw badRequest('Not a quiz round');
      if (isLive(r)) throw badRequest('The live quiz ends for everyone together');
      const res = await finaliseQuiz(ctx, tx, r, teamId, 'organiser', actorOf(req));
      return { alreadyFinalised: res.alreadyFinalised };
    });
  });

  api.get<{ Params: { key: string } }>('/admin/rounds/:key/quiz/progress', async (req) => {
    requireRole(req, 'admin');
    return rapidProgress(ctx, req.params.key);
  });

  // Live quiz: the host's screen and its one "next" button.
  api.get<{ Params: { key: string } }>('/admin/rounds/:key/live', async (req) => {
    requireRole(req, 'admin');
    return liveForHost(ctx, req.params.key);
  });
  /** Everything the projector shows: the lobby before the quiz, then the host's view of the game. */
  api.get<{ Params: { key: string } }>('/admin/rounds/:key/screen', async (req) => {
    requireRole(req, 'admin');
    await tickLive(ctx);
    const round = await getRound(ctx.sql, req.params.key);
    const teams = await ctx.sql`
      select t.id, t.code, t.name, t.avatar, e.lobby_at from round_entries e join teams t on t.id = e.team_id
      where e.round_id = ${round.id} and e.status <> 'disqualified' and t.status = 'verified' order by e.lobby_at nulls last, t.code`;
    const removed = await ctx.sql`
      select t.id, t.code, t.name, t.avatar from round_entries e join teams t on t.id = e.team_id
      where e.round_id = ${round.id} and e.status = 'disqualified' order by t.code`;
    const [started] = await ctx.sql`select 1 from quiz_live where round_id = ${round.id}`;
    return {
      round: roundPublicView(round, ctx.clock.now()),
      url: `${ctx.env.PUBLIC_ORIGIN.replace(/\/$/, '')}/login`,
      address: ctx.env.PUBLIC_ORIGIN.replace(/^https?:\/\//, '').replace(/\/$/, ''),
      teams: teams.map((t) => ({ teamId: t.id, code: t.code, name: t.name, avatar: t.avatar, joined: !!t.lobby_at || round.status === 'live' })),
      removed: removed.map((t) => ({ teamId: t.id, code: t.code, name: t.name, avatar: t.avatar })),
      live: started ? await liveForHost(ctx, req.params.key) : null,
    };
  });
  /** Each closed question with its answer and how every team answered. */
  api.get<{ Params: { key: string } }>('/admin/rounds/:key/live/review', async (req) => {
    requireRole(req, 'admin');
    await tickLive(ctx);
    const round = await getRound(ctx.sql, req.params.key);
    if (!isLive(round)) throw badRequest('This round is not a live quiz');
    return liveReview(ctx.sql, round);
  });

  /** The same as an Excel file: standings, every answer, and a summary per question. */
  api.get<{ Params: { key: string } }>('/admin/rounds/:key/live/report', async (req, reply) => {
    requireRole(req, 'admin');
    await tickLive(ctx);
    const round = await getRound(ctx.sql, req.params.key);
    if (!isLive(round)) throw badRequest('This round is not a live quiz');
    const r = await liveReview(ctx.sql, round);
    const colleges = new Map((await ctx.sql`select id, college from teams`).map((t) => [t.id, t.college as string]));
    const letter = (o: number) => String.fromCharCode(65 + o);
    const pick = (opts: string[], sel: number[] | null) => (sel?.length ? sel.map((o) => `${letter(o)}. ${opts[o] ?? ''}`).join('; ') : '');
    const sec = (ms: number | null) => (ms === null ? null : Math.round(ms / 10) / 100);
    const file = writeXlsx([
      {
        name: 'Standings',
        widths: [7, 10, 26, 30, 16, 14, 10, 10, 16],
        rows: [
          ['Rank', 'Team code', 'Team', 'College', 'Quiz points', 'Admin change', 'Total', 'Correct', 'Answer time (s)'],
          ...r.standings.map((s) => [s.rank, s.code, s.name, colleges.get(s.teamId) ?? '', s.earned, s.adjustment || null, s.score, s.correct, sec(s.timeTakenMs)]),
        ],
      },
      {
        name: 'Answers',
        widths: [6, 50, 10, 26, 34, 10, 10, 9],
        rows: [
          ['Q', 'Question', 'Team code', 'Team', 'Answer', 'Result', 'Seconds', 'Points'],
          ...r.questions.flatMap((q) => q.teams.map((t) => [q.index + 1, q.prompt, t.code, t.name, pick(q.options, t.selected), t.outcome === 'correct' ? 'Right' : t.outcome === 'wrong' ? 'Wrong' : 'No answer', sec(t.ms), t.points])),
        ],
      },
      {
        name: 'Questions',
        widths: [6, 50, 16, 34, 12, 12, 20, 14],
        rows: [
          ['Q', 'Question', 'Type', 'Correct answer', 'Got it right', 'Answered', '% of all teams right', 'Avg seconds'],
          ...r.questions.map((q) => [q.index + 1, q.prompt, q.type === 'multiple' ? 'Choose all' : 'Choose one', pick(q.options, q.correct), q.correctCount, q.answered, q.teamCount ? Math.round((q.correctCount / q.teamCount) * 100) : 0, sec(q.avgMs)]),
        ],
      },
    ]);
    const name = `ANVAY Round ${round.seq} Results.xlsx`;
    return reply
      .header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('content-disposition', `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`)
      .header('cache-control', 'no-store')
      .send(file);
  });

  api.post<{ Params: { key: string } }>('/admin/rounds/:key/live/next', async (req) => {
    requireRole(req, 'admin');
    const { step } = parse(z.object({ step: z.number().int() }), req.body);
    await hostNext(ctx, req.params.key, step, actorOf(req));
    return liveForHost(ctx, req.params.key);
  });

  /** Auto-play on or off: the game moves on by itself a few seconds after each answer and leaderboard. */
  api.post<{ Params: { key: string } }>('/admin/rounds/:key/live/autoplay', async (req) => {
    requireRole(req, 'admin');
    const { on } = parse(z.object({ on: z.boolean() }), req.body);
    await setAutoplay(ctx, req.params.key, on, actorOf(req));
    return liveForHost(ctx, req.params.key);
  });

  /** Clear a practice game so the round can be played again. */
  api.post<{ Params: { key: string } }>('/admin/rounds/:key/reset', async (req) => {
    requireRole(req, 'admin');
    const { version } = parse(z.object({ version: z.number().int() }), req.body);
    await resetLive(ctx, req.params.key, version, actorOf(req));
    return { ok: true };
  });

  api.post<{ Params: { key: string } }>('/admin/rounds/:key/recompute', async (req) => {
    requireRole(req, 'admin');
    const n = await recomputeRound(ctx, req.params.key, 'organiser recompute', actorOf(req).id);
    await audit(ctx.sql, actorOf(req), 'round.recompute', 'round', req.params.key, { teams: n });
    return { teams: n };
  });

  // ---------------------------------------------------------------------------
  // Questions (loaded from an Excel file; not edited one by one here)
  // ---------------------------------------------------------------------------
  api.get<{ Params: { key: string } }>('/admin/rounds/:key/questions', async (req) => {
    requireRole(req, 'admin');
    return adminQuestions(ctx.sql, req.params.key);
  });

  api.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));

  /** Check an .xlsx question sheet. With ?apply=1, also replace the round's questions with it. */
  api.post<{ Params: { key: string }; Querystring: { apply?: string } }>('/admin/rounds/:key/questions/file', { bodyLimit: 5 * 1024 * 1024 }, async (req) => {
    requireRole(req, 'admin');
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw badRequest('Choose an Excel (.xlsx) file');
    const sheet = await parseQuestionFile(req.body);
    const apply = req.query.apply === '1';
    if (apply) {
      if (sheet.errors.length) throw badRequest(`Fix the ${sheet.errors.length} problem(s) in the file first. Nothing was changed.`);
      await importQuestions(ctx, actorOf(req), req.params.key, sheet.questions, true);
      await ctx.bus.publish(ctx.sql, 'staff');
    }
    return { ...sheet, applied: apply };
  });

  // ---------------------------------------------------------------------------
  // Problems & tests (read-only, plus validation against Judge0)
  // ---------------------------------------------------------------------------
  api.get<{ Params: { key: string } }>('/admin/rounds/:key/problems', async (req) => {
    requireRole(req, 'admin');
    return adminProblemList(ctx.sql, req.params.key);
  });

  api.get<{ Params: { id: string } }>('/admin/problems/:id', async (req) => {
    requireRole(req, 'admin');
    return adminProblem(ctx.sql, parse(uuid, req.params.id));
  });

  /** Run the reference solution against every test through Judge0 (synchronous, staff only). */
  api.post<{ Params: { id: string } }>('/admin/problems/:id/validate', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    requireRole(req, 'admin');
    const { validateReference } = await import('../services/validate.js');
    const body = parse(z.object({ language: z.string() }), req.body);
    return validateReference(ctx, parse(uuid, req.params.id), body.language);
  });

  // ---------------------------------------------------------------------------
  // Submissions & evaluation queue
  // ---------------------------------------------------------------------------
  api.get('/admin/submissions', async (req) => {
    requireRole(req, 'admin');
    const q = parse(z.object({ round: z.string().optional(), team: uuid.optional(), status: z.string().optional(), kind: z.enum(['run', 'submit']).optional(), limit: z.coerce.number().int().min(1).max(500).default(200) }), req.query);
    const rows = await ctx.sql`
      select s.*, t.code team_code, t.name team_name, p.title problem_title, r.key round_key, j.status job_status, j.attempts, j.last_error
      from submissions s join teams t on t.id = s.team_id join problems p on p.id = s.problem_id join rounds r on r.id = s.round_id
      left join eval_jobs j on j.submission_id = s.id
      where true
        ${q.round ? ctx.sql`and r.key = ${q.round}` : ctx.sql``}
        ${q.team ? ctx.sql`and s.team_id = ${q.team}` : ctx.sql``}
        ${q.status ? ctx.sql`and s.status = ${q.status}` : ctx.sql``}
        ${q.kind ? ctx.sql`and s.kind = ${q.kind}` : ctx.sql``}
      order by s.submitted_at desc limit ${q.limit}`;
    return rows.map((s) => ({ ...submissionSummary(s), teamId: s.team_id, teamCode: s.team_code, teamName: s.team_name, problemTitle: s.problem_title, round: s.round_key, jobStatus: s.job_status, attempts: s.attempts, lastError: s.last_error, manualOverride: s.manual_override }));
  });

  api.get<{ Params: { id: string } }>('/admin/submissions/:id', async (req) => {
    requireRole(req, 'admin');
    const id = parse(uuid, req.params.id);
    const [s] = await ctx.sql`
      select s.*, t.code team_code, t.name team_name, p.title problem_title, r.key round_key, pv.version problem_version, u.display_name author
      from submissions s join teams t on t.id = s.team_id join problems p on p.id = s.problem_id join rounds r on r.id = s.round_id
      join problem_versions pv on pv.id = s.problem_version_id left join users u on u.id = s.user_id where s.id = ${id}`;
    if (!s) throw notFound('Submission not found');
    const tests = await ctx.sql`select st.*, tc.input, tc.expected_output from submission_tests st left join test_cases tc on tc.id = st.test_case_id where st.submission_id = ${id} order by st.seq`;
    const [job] = await ctx.sql`select * from eval_jobs where submission_id = ${id}`;
    return {
      ...submissionSummary(s),
      teamCode: s.team_code,
      teamName: s.team_name,
      problemTitle: s.problem_title,
      problemVersion: s.problem_version,
      round: s.round_key,
      author: s.author,
      source: s.source,
      sourceSha256: s.source_sha256,
      customInput: s.custom_input,
      compileOutput: s.compile_output,
      manualOverride: s.manual_override,
      job: job ?? null,
      tests: tests.map((t) => ({ seq: t.seq, kind: t.kind, weight: t.weight, verdict: t.verdict, passed: t.passed, timeMs: t.time_ms, memoryKb: t.memory_kb, judgeStatusId: t.judge_status_id, input: t.kind === 'custom' ? s.custom_input : t.input, expected: t.expected_output, stdout: t.stdout, stderr: t.stderr })),
    };
  });

  api.post<{ Params: { id: string } }>('/admin/submissions/:id/requeue', async (req) => {
    requireRole(req, 'admin');
    const body = parse(z.object({ reason: z.string().max(300).default('requeue') }), req.body ?? {});
    await requeueSubmission(ctx, actorOf(req), parse(uuid, req.params.id), body.reason);
    return { ok: true };
  });

  api.post<{ Params: { id: string } }>('/admin/submissions/:id/invalidate', async (req) => {
    requireRole(req, 'admin');
    const body = parse(z.object({ reason }), req.body);
    await invalidateSubmission(ctx, actorOf(req), parse(uuid, req.params.id), body.reason);
    return { ok: true };
  });

  api.post<{ Params: { id: string } }>('/admin/submissions/:id/manual-verdict', async (req) => {
    requireRole(req, 'admin');
    const body = parse(z.object({ score: z.number().min(0), reason: z.string().trim().min(10, 'Explain the manual evaluation (at least 10 characters)') }), req.body);
    await manualVerdict(ctx, actorOf(req), parse(uuid, req.params.id), body.score, body.reason);
    return { ok: true };
  });

  api.get('/admin/queue', async (req) => {
    requireRole(req, 'admin');
    const stats = await queueStats(ctx);
    const failed = await ctx.sql`
      select j.id, j.submission_id, j.attempts, j.last_error, j.updated_at, t.code team_code, r.key round_key, p.title problem_title
      from eval_jobs j join submissions s on s.id = j.submission_id join teams t on t.id = s.team_id join rounds r on r.id = s.round_id join problems p on p.id = s.problem_id
      where j.status in ('failed') or (j.status = 'pending' and j.last_error is not null) order by j.updated_at desc limit 100`;
    return { ...stats, failed, judge: await ctx.judge.health() };
  });

  api.post('/admin/queue/requeue-failed', async (req) => {
    requireRole(req, 'admin');
    const body = parse(z.object({ round: z.string().optional() }), req.body ?? {});
    return { requeued: await requeueFailed(ctx, actorOf(req), body.round) };
  });

  api.get('/admin/judge', async (req) => {
    requireRole(req, 'admin');
    const health = await ctx.judge.health();
    let languages: { id: number; name: string }[] = [];
    let error: string | null = null;
    try {
      languages = await ctx.judge.languages();
    } catch (e: any) {
      error = e.message;
    }
    const cfg = (await getCompetition(ctx.sql)).config;
    return { health, mode: ctx.judge.mode, languages, discovered: mapJudgeLanguages(languages), overrides: cfg.judge.languageIds, error };
  });

  // ---------------------------------------------------------------------------
  // Blind coding
  // ---------------------------------------------------------------------------
  api.get<{ Params: { key: string } }>('/admin/rounds/:key/blind', async (req) => {
    requireRole(req, 'admin');
    return adminBlindOverview(ctx, req.params.key);
  });

  api.post<{ Params: { key: string } }>('/admin/rounds/:key/blind/assign', async (req) => {
    requireRole(req, 'admin');
    const body = parse(z.object({ teamId: uuid, participantId: uuid.nullable(), language: z.string(), problemId: uuid, reason: z.string().max(300).optional() }), req.body);
    await recordAssignment(ctx, actorOf(req), req.params.key, { ...body, method: 'physical' });
    return { ok: true };
  });

  // ---------------------------------------------------------------------------
  // Manual evaluation
  // ---------------------------------------------------------------------------
  api.get<{ Params: { key: string } }>('/admin/rounds/:key/evaluations', async (req) => {
    requireRole(req, 'admin');
    return evaluationQueue(ctx, actorOf(req), req.params.key);
  });

  api.get<{ Params: { key: string; teamId: string } }>('/admin/rounds/:key/evaluations/:teamId', async (req) => {
    requireRole(req, 'admin');
    return evaluationDetail(ctx, actorOf(req), req.params.key, parse(uuid, req.params.teamId));
  });

  api.put<{ Params: { key: string; teamId: string } }>('/admin/rounds/:key/evaluations/:teamId', async (req) => {
    requireRole(req, 'admin');
    const body = parse(z.object({ itemKey: z.string().min(1).max(40), scores: z.record(z.string(), z.number()), comments: z.string().max(2000).optional(), finalise: z.boolean().default(false), reason: z.string().max(500).optional() }), req.body);
    return saveEvaluation(ctx, actorOf(req), req.params.key, parse(uuid, req.params.teamId), body);
  });

  // Pen-and-paper rounds: one total per team, typed in by an organiser.
  api.get<{ Params: { key: string } }>('/admin/rounds/:key/marks', async (req) => {
    requireRole(req, 'admin');
    return marksSheet(ctx, req.params.key);
  });

  api.put<{ Params: { key: string } }>('/admin/rounds/:key/marks', async (req) => {
    requireRole(req, 'admin');
    const body = parse(z.object({ marks: z.array(z.object({ teamId: uuid, marks: z.number() })).min(1).max(1000) }), req.body);
    return saveMarks(ctx, actorOf(req), req.params.key, body.marks);
  });

  api.post<{ Params: { key: string } }>('/admin/rounds/:key/marks/publish', async (req) => {
    requireRole(req, 'admin');
    const body = parse(z.object({ version: z.number().int() }), req.body);
    await publishMarks(ctx, actorOf(req), req.params.key, body.version);
    return { ok: true };
  });

  // ---------------------------------------------------------------------------
  // Relay
  // ---------------------------------------------------------------------------
  api.get<{ Params: { key: string } }>('/admin/rounds/:key/relay', async (req) => {
    requireRole(req, 'admin');
    await tickRounds(ctx);
    await tickRelay(ctx);
    const r = await getRound(ctx.sql, req.params.key);
    const entries = await ctx.sql`select e.team_id, t.code, t.name from round_entries e join teams t on t.id = e.team_id where e.round_id = ${r.id} and e.status <> 'disqualified' order by t.code`;
    const out = [];
    for (const e of entries) {
      const st = await relayStateFor(ctx, r, e.team_id, null);
      const members = await ctx.sql`select id, display_name from users where team_id = ${e.team_id} and role = 'participant' and not team_login order by member_index`;
      const name = (id: string | null) => members.find((m) => m.id === id)?.display_name ?? null;
      out.push({
        teamId: e.team_id,
        code: e.code,
        name: e.name,
        language: st.session.language,
        version: st.session.version,
        lines: st.session.code.split('\n').length,
        position: st.position,
        editor: st.editor.mode === 'slot' ? name(st.editor.userId) : st.editor.mode === 'lease' ? name(st.leaseHolder) ?? '(lease free)' : null,
        workstationMode: st.session.workstation_mode,
        manualSlot: st.session.manual_slot,
        updatedAt: st.session.updated_at,
        schedule: (st.session.schedule as { slot: number; userId: string }[]).map((s) => ({ slot: s.slot, name: name(s.userId) })),
      });
    }
    return { round: { key: r.key, status: r.status, handoff: r.config.handoff, slots: r.config.slots }, teams: out };
  });

  api.get<{ Params: { key: string; teamId: string } }>('/admin/rounds/:key/relay/:teamId', async (req) => {
    requireRole(req, 'admin');
    const r = await getRound(ctx.sql, req.params.key);
    const teamId = parse(uuid, req.params.teamId);
    const [s] = await ctx.sql`select * from relay_sessions where round_id = ${r.id} and team_id = ${teamId}`;
    if (!s) throw notFound('No relay session yet');
    const revisions = await ctx.sql`select r.id, r.version, r.reason, r.phase, r.slot, r.created_at, r.code, u.display_name author from relay_revisions r left join users u on u.id = r.user_id where r.round_id = ${r.id} and r.team_id = ${teamId} and r.reason <> 'save' order by r.created_at desc limit 100`;
    return { code: s.code, version: s.version, language: s.language, revisions };
  });

  api.post<{ Params: { key: string } }>('/admin/rounds/:key/relay/handoff', async (req) => {
    requireRole(req, 'admin');
    const body = parse(z.object({ slot: z.number().int().min(0).nullable(), teamId: uuid.optional() }), req.body);
    await manualHandoff(ctx, actorOf(req), req.params.key, body.slot, body.teamId);
    return { ok: true };
  });

  api.post<{ Params: { key: string; teamId: string } }>('/admin/rounds/:key/relay/:teamId/workstation', async (req) => {
    requireRole(req, 'admin');
    const body = parse(z.object({ enabled: z.boolean() }), req.body);
    await setWorkstationMode(ctx, actorOf(req), req.params.key, parse(uuid, req.params.teamId), body.enabled);
    return { ok: true };
  });

  api.post<{ Params: { key: string; teamId: string } }>('/admin/rounds/:key/relay/:teamId/release-lease', async (req) => {
    requireRole(req, 'admin');
    await forceReleaseLease(ctx, actorOf(req), req.params.key, parse(uuid, req.params.teamId));
    return { ok: true };
  });

  api.post<{ Params: { key: string; teamId: string } }>('/admin/rounds/:key/relay/:teamId/restore', async (req) => {
    requireRole(req, 'admin');
    const body = parse(z.object({ revisionId: uuid, reason }), req.body);
    await restoreRevision(ctx, actorOf(req), req.params.key, parse(uuid, req.params.teamId), body.revisionId, body.reason);
    return { ok: true };
  });

  // ---------------------------------------------------------------------------
  // Scores, leaderboard, results
  // ---------------------------------------------------------------------------
  api.get('/admin/leaderboard', async (req) => {
    requireRole(req, 'admin');
    return buildLeaderboard(ctx.sql, ctx.clock.now());
  });

  api.get('/admin/scores/team/:teamId', async (req) => {
    requireRole(req, 'admin');
    const teamId = parse(uuid, (req.params as any).teamId);
    const components = await ctx.sql`select rs.*, r.key round_key, r.title from round_scores rs join rounds r on r.id = rs.round_id where rs.team_id = ${teamId} order by r.seq, rs.component`;
    const adjustments = await ctx.sql`select a.*, r.key round_key, u.display_name by_name from score_adjustments a join rounds r on r.id = a.round_id join users u on u.id = a.created_by where a.team_id = ${teamId} order by a.created_at desc`;
    const ledger = await ctx.sql`select l.*, r.key round_key from score_ledger l join rounds r on r.id = l.round_id where l.team_id = ${teamId} order by l.id desc limit 200`;
    return { components, adjustments, ledger };
  });

  api.post('/admin/scores/verify', async (req) => {
    requireRole(req, 'admin');
    const result = await verifyScores(ctx.sql);
    await audit(ctx.sql, actorOf(req), 'scores.verify', 'competition', '1', { ok: result.ok, mismatches: result.mismatches.length, pending: result.pendingEvaluations });
    return result;
  });

  /** One round's board with calculated scores and manual changes side by side. */
  api.get<{ Params: { key: string } }>('/admin/leaderboard/:key', async (req) => {
    requireRole(req, 'admin');
    const rounds = await listRounds(ctx.sql);
    const round = rounds.find((r) => r.key === req.params.key);
    if (!round) throw notFound('Round not found');
    return { round: { key: round.key, title: round.title, status: round.status }, rows: await roundRows(ctx.sql, round, rounds) };
  });

  api.post('/admin/scores/set', async (req) => {
    requireRole(req, 'admin');
    const body = parse(z.object({ roundKey: z.string(), teamId: uuid, score: z.number().min(0).max(1_000_000), reason }), req.body);
    return setScore(ctx, actorOf(req), body);
  });

  api.post('/admin/scores/adjust', async (req) => {
    requireRole(req, 'admin');
    const body = parse(z.object({ roundKey: z.string(), teamId: uuid, points: z.number().min(-1_000_000).max(1_000_000), kind: z.enum(['correction', 'penalty', 'bonus']), reason }), req.body);
    return addAdjustment(ctx, actorOf(req), body);
  });

  api.post<{ Params: { id: string } }>('/admin/scores/adjust/:id/void', async (req) => {
    requireRole(req, 'admin');
    const body = parse(z.object({ reason }), req.body);
    return voidAdjustment(ctx, actorOf(req), parse(uuid, req.params.id), body.reason);
  });

  api.post('/admin/leaderboard/freeze', async (req) => {
    requireRole(req, 'admin');
    const body = parse(z.object({ frozen: z.boolean() }), req.body);
    await setFreeze(ctx, actorOf(req), body.frozen);
    return { ok: true };
  });

  api.post('/admin/results/publish', async (req) => {
    requireRole(req, 'admin');
    const body = parse(z.object({ publish: z.boolean(), acknowledgeIssues: z.boolean().default(false) }), req.body);
    await publishFinalResults(ctx, actorOf(req), body.publish, { acknowledgeIssues: body.acknowledgeIssues });
    return { ok: true };
  });

  api.get('/admin/results', async (req) => {
    requireRole(req, 'admin');
    return { published: await finalResults(ctx.sql), ties: await podiumTies(ctx.sql) };
  });

  api.get('/admin/ties', async (req) => {
    requireRole(req, 'admin');
    const resolutions = await ctx.sql`select r.*, u.display_name by_name from tie_resolutions r join users u on u.id = r.created_by order by r.created_at desc`;
    return { podium: await podiumTies(ctx.sql), resolutions };
  });

  api.post('/admin/ties/resolve', async (req) => {
    requireRole(req, 'admin');
    const body = parse(z.object({ orderedTeamIds: z.array(uuid).min(2).max(20), method: z.string().trim().min(2).max(60), note: reason }), req.body);
    const actor = actorOf(req);
    const [row] = await ctx.sql`insert into tie_resolutions (ordered_team_ids, method, note, created_by) values (${ctx.sql.json(body.orderedTeamIds)}, ${body.method}, ${body.note}, ${actor.id}) returning id`;
    await audit(ctx.sql, actor, 'ties.resolve', 'competition', '1', body);
    await ctx.bus.publish(ctx.sql, 'leaderboard');
    return { id: row.id };
  });

  api.post<{ Params: { id: string } }>('/admin/ties/:id/void', async (req) => {
    requireRole(req, 'admin');
    const id = parse(uuid, req.params.id);
    await ctx.sql`update tie_resolutions set voided_at = now() where id = ${id}`;
    await audit(ctx.sql, actorOf(req), 'ties.void', 'competition', id);
    await ctx.bus.publish(ctx.sql, 'leaderboard');
    return { ok: true };
  });

  // ---------------------------------------------------------------------------
  // Progression after Round 3
  // ---------------------------------------------------------------------------
  api.get('/admin/qualification', async (req) => {
    requireRole(req, 'admin');
    const q = parse(z.object({ topN: z.coerce.number().int().min(1).optional() }), req.query);
    return qualificationPreview(ctx, q.topN);
  });

  api.post('/admin/qualification/apply', async (req) => {
    requireRole(req, 'admin');
    const body = parse(z.object({ teamIds: z.array(uuid).max(500), note: reason }), req.body);
    return applyQualification(ctx, actorOf(req), body.teamIds, body.note);
  });

  // ---------------------------------------------------------------------------
  // Announcements
  // ---------------------------------------------------------------------------
  api.post('/admin/announcements', async (req) => {
    requireRole(req, 'admin');
    const body = parse(z.object({ body: z.string().trim().min(2).max(1000), severity: z.enum(['info', 'warning', 'critical']).default('info'), audience: z.enum(['all', 'participants', 'staff']).default('all'), pinned: z.boolean().default(false) }), req.body);
    const actor = actorOf(req);
    const [a] = await ctx.sql`insert into announcements (body, severity, audience, pinned, created_by) values (${body.body}, ${body.severity}, ${body.audience}, ${body.pinned}, ${actor.id}) returning id`;
    await audit(ctx.sql, actor, 'announcement.create', 'announcement', a.id, body);
    await ctx.bus.publish(ctx.sql, 'announcement');
    return { id: a.id };
  });

  api.get('/admin/announcements', async (req) => {
    requireRole(req, 'admin');
    return ctx.sql`select a.*, u.display_name by_name from announcements a left join users u on u.id = a.created_by order by a.created_at desc limit 100`;
  });

  api.post<{ Params: { id: string } }>('/admin/announcements/:id/retract', async (req) => {
    requireRole(req, 'admin');
    const id = parse(uuid, req.params.id);
    await ctx.sql`update announcements set retracted_at = now() where id = ${id}`;
    await audit(ctx.sql, actorOf(req), 'announcement.retract', 'announcement', id);
    await ctx.bus.publish(ctx.sql, 'announcement');
    return { ok: true };
  });

  api.get('/admin/audit', async (req) => {
    requireRole(req, 'admin');
    const q = parse(z.object({ action: z.string().max(60).optional(), before: z.coerce.number().int().optional(), limit: z.coerce.number().int().min(1).max(500).default(150) }), req.query);
    return ctx.sql`
      select a.*, u.username from audit_events a left join users u on u.id = a.actor_id
      where true ${q.action ? ctx.sql`and a.action like ${q.action + '%'}` : ctx.sql``} ${q.before ? ctx.sql`and a.id < ${q.before}` : ctx.sql``}
      order by a.id desc limit ${q.limit}`;
  });

  // ---------------------------------------------------------------------------
  // Exports
  // ---------------------------------------------------------------------------
  api.get('/admin/export/leaderboard.csv', async (req, reply) => {
    requireRole(req, 'admin');
    const lb = await buildLeaderboard(ctx.sql, ctx.clock.now());
    const keys = lb.rounds.map((r) => r.key);
    const rows: unknown[][] = [['Rank', 'Tied', 'Team code', 'Team', 'College', ...lb.rounds.map((r) => r.title), 'Adjustments', 'Total', 'Pending evaluation']];
    for (const r of lb.rows) rows.push([r.rank, r.tied ? 'yes' : '', r.code, r.name, r.college, ...keys.map((k) => r.roundScores[k] ?? ''), r.adjustments, r.total, r.pending ? 'yes' : '']);
    await audit(ctx.sql, actorOf(req), 'export.leaderboard', null, null);
    reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename="anvay-leaderboard-${Date.now()}.csv"`);
    return toCsv(rows);
  });

  api.get('/admin/export/submissions.csv', async (req, reply) => {
    requireRole(req, 'admin');
    const rows = await ctx.sql`
      select s.id, r.key round, t.code team, p.slug problem, s.kind, s.language, s.status, s.verdict, s.score, s.passed_count, s.total_count, s.submitted_at, s.evaluated_at, s.source_sha256, s.manual_override
      from submissions s join rounds r on r.id = s.round_id join teams t on t.id = s.team_id join problems p on p.id = s.problem_id order by s.submitted_at`;
    reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename="anvay-submissions-${Date.now()}.csv"`);
    await audit(ctx.sql, actorOf(req), 'export.submissions', null, null);
    return toCsv([Object.keys(rows[0] ?? { id: '' }), ...rows.map((r) => Object.values(r).map((v) => (v instanceof Date ? v.toISOString() : v)))]);
  });

  /** Full JSON snapshot of competition data (secrets excluded) for archival / disaster recovery. */
  api.get('/admin/export/snapshot.json', async (req, reply) => {
    requireRole(req, 'admin');
    const { exportSnapshot } = await import('../services/backup.js');
    await audit(ctx.sql, actorOf(req), 'export.snapshot', null, null);
    reply.header('Content-Disposition', `attachment; filename="anvay-snapshot-${Date.now()}.json"`);
    return exportSnapshot(ctx.sql);
  });
}
