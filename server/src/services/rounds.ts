import type { Db, Tx } from '../lib/db.js';
import type { Ctx } from '../context.js';
import { audit, type Actor } from '../lib/audit.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { parseRoundConfig, type RoundKind } from '../domain/config.js';
import { acceptingWork, allowedActions, contentVisible, nextStatus, remainingSec, type RoundAction, type RoundStatus, type RoundTimerState } from '../domain/timing.js';
import { getCompetition } from './competition.js';

export interface Round {
  id: string;
  key: string;
  seq: number;
  title: string;
  kind: RoundKind;
  status: RoundStatus;
  config: ReturnType<typeof parseRoundConfig>;
  rawConfig: any;
  durationSec: number;
  scheduledAt: Date | null;
  startedAt: Date | null;
  endsAt: Date | null;
  remainingAtPauseSec: number | null;
  endedAt: Date | null;
  publishedAt: Date | null;
  enabled: boolean;
  version: number;
}

export function mapRound(r: any): Round {
  return {
    id: r.id,
    key: r.key,
    seq: r.seq,
    title: r.title,
    kind: r.kind,
    status: r.status,
    config: parseRoundConfig(r.kind, r.config),
    rawConfig: r.config,
    durationSec: r.duration_sec,
    scheduledAt: r.scheduled_at,
    startedAt: r.started_at,
    endsAt: r.ends_at,
    remainingAtPauseSec: r.remaining_at_pause_sec,
    endedAt: r.ended_at,
    publishedAt: r.published_at,
    enabled: r.enabled,
    version: r.version,
  };
}

export const timerOf = (r: Round): RoundTimerState => ({
  status: r.status,
  durationSec: r.durationSec,
  startedAt: r.startedAt,
  endsAt: r.endsAt,
  remainingAtPauseSec: r.remainingAtPauseSec,
});

export async function listRounds(db: Db): Promise<Round[]> {
  return (await db`select * from rounds order by seq`).map(mapRound);
}

export async function getRound(db: Db, key: string, lock = false): Promise<Round> {
  const rows = lock ? await db`select * from rounds where key = ${key} for update` : await db`select * from rounds where key = ${key}`;
  if (!rows[0]) throw notFound('Round not found');
  return mapRound(rows[0]);
}

export async function getRoundById(db: Db, id: string): Promise<Round> {
  const [r] = await db`select * from rounds where id = ${id}`;
  if (!r) throw notFound('Round not found');
  return mapRound(r);
}

/** Default round definitions. Durations not fixed by the proposal are demonstration defaults. */
export const DEFAULT_ROUNDS: { key: string; seq: number; title: string; kind: RoundKind; durationSec: number; enabled: boolean; config: any }[] = [
  { key: 'r1', seq: 1, title: 'Rapid Fire', kind: 'quiz', durationSec: 20 * 60, enabled: true, config: { mode: 'live', weight: 1, eligibility: 'qualified', briefing: 'Everyone answers the same question at the same time. Faster correct answers earn more points. Some questions have more than one correct option.' } },
  { key: 'r2', seq: 2, title: 'Bug Hunt', kind: 'code', durationSec: 45 * 60, enabled: true, config: { weight: 1, eligibility: 'qualified', briefing: 'Each problem ships with broken code. Find and fix the syntax, runtime and logic errors, then submit.' } },
  { key: 'r3', seq: 3, title: 'Blind Coding', kind: 'blind', durationSec: 15 * 60, enabled: false, config: { weight: 1, eligibility: 'qualified', briefing: 'One member per team writes a program in a randomly assigned language without seeing the output.' } },
  { key: 'r4', seq: 4, title: 'Reverse Logic', kind: 'manual', durationSec: 20 * 60, enabled: true, config: { weight: 1, eligibility: 'advanced', briefing: 'Pen-and-paper round. Read the code listing and write the step-by-step algorithm it implements.' } },
  { key: 'r5', seq: 5, title: 'Relay Coding', kind: 'relay', durationSec: 40 * 60, enabled: false, config: { weight: 1, eligibility: 'advanced', briefing: '10 minutes brainstorming, 20 minutes relay in hand-off slots, 10 minutes integrating together.' } },
  { key: 'tiebreak', seq: 6, title: 'Algorithm Sprint', kind: 'sprint', durationSec: 12 * 60, enabled: true, config: { weight: 0, eligibility: 'selected', briefing: 'Tie-breaker for tied teams only. Activated by organisers when needed.' } },
];

export async function ensureDefaultRounds(db: Db) {
  for (const r of DEFAULT_ROUNDS) {
    await db`
      insert into rounds (key, seq, title, kind, duration_sec, enabled, config)
      values (${r.key}, ${r.seq}, ${r.title}, ${r.kind}, ${r.durationSec}, ${r.enabled}, ${db.json(r.config)})
      on conflict (key) do nothing`;
  }
}

// ---------------------------------------------------------------------------
// Eligibility and entries
// ---------------------------------------------------------------------------

export async function eligibleTeamIds(db: Db, round: Round): Promise<string[]> {
  const comp = await getCompetition(db);
  const method = comp.config.qualification.method;
  const e = round.config.eligibility as string;
  if (e === 'selected') return [];
  const rows = await db<{ id: string; qualification: string; advanced: string }[]>`
    select id, qualification, advanced from teams where status = 'verified' order by code`;
  return rows
    .filter((t) => {
      if (e === 'all') return true;
      if (e === 'qualified') return true;
      return method !== 'after_round3' || t.advanced === 'advanced';
    })
    .map((t) => t.id);
}

export async function populateEntries(db: Db, round: Round) {
  const ids = await eligibleTeamIds(db, round);
  for (const id of ids) {
    await db`insert into round_entries (round_id, team_id) values (${round.id}, ${id}) on conflict do nothing`;
  }
  return ids.length;
}

/** A team verified after "Mark ready" still gets into the rounds that have not started. */
export async function enterReadyRounds(tx: Tx, teamId: string) {
  for (const round of (await listRounds(tx)).filter((r) => r.enabled && r.status === 'ready')) {
    if (!(await eligibleTeamIds(tx, round)).includes(teamId)) continue;
    await tx`insert into round_entries (round_id, team_id) values (${round.id}, ${teamId}) on conflict do nothing`;
  }
}

export interface Entry {
  status: string;
  extraSec: number;
  startedAt: Date | null;
  submittedAt: Date | null;
  finalisedAt: Date | null;
}

export async function getEntry(db: Db, roundId: string, teamId: string): Promise<Entry | null> {
  const [e] = await db`select * from round_entries where round_id = ${roundId} and team_id = ${teamId}`;
  if (!e) return null;
  return { status: e.status, extraSec: e.extra_sec, startedAt: e.started_at, submittedAt: e.submitted_at, finalisedAt: e.finalised_at };
}

/**
 * Participant access gate: the round must be enabled and visible, and the team must hold a
 * non-disqualified entry. Future rounds and rounds the team is not eligible for return 403.
 */
export async function requireParticipantAccess(db: Db, key: string, teamId: string, opts: { allowBeforeLive?: boolean } = {}) {
  const round = await getRound(db, key);
  if (!round.enabled) throw notFound('Round not found');
  const entry = await getEntry(db, round.id, teamId);
  if (!entry) throw forbidden('Your team is not entered in this round');
  if (entry.status === 'disqualified') throw forbidden('The host removed your team from this round. Talk to the organisers if this is a mistake.');
  if (!opts.allowBeforeLive && !contentVisible(round.status)) throw forbidden('This round has not started yet');
  return { round, entry };
}

/** Throws unless the team may still act in the round right now. */
export function assertAccepting(ctx: Pick<Ctx, 'clock'>, round: Round, entry: Entry) {
  if (round.status === 'paused') throw conflict('The round is paused. Your work is saved; wait for organisers to resume.');
  if (!acceptingWork(timerOf(round), ctx.clock.now(), entry.extraSec)) {
    const err = conflict('Time is up for this round. Late changes are not accepted.');
    err.status = 410;
    err.code = 'deadline_passed';
    throw err;
  }
}

export function roundPublicView(r: Round, now: Date, extraSec = 0) {
  return {
    key: r.key,
    seq: r.seq,
    title: r.title,
    kind: r.kind,
    status: r.status,
    enabled: r.enabled,
    durationSec: r.durationSec,
    remainingSec: remainingSec(timerOf(r), now, extraSec),
    endsAt: r.status === 'live' && r.endsAt ? new Date(r.endsAt.getTime() + extraSec * 1000).toISOString() : null,
    serverNow: now.toISOString(),
    scheduledAt: r.scheduledAt?.toISOString() ?? null,
    briefing: r.config.briefing,
    quizMode: r.kind === 'quiz' ? (r.config.mode as string) : null,
    weight: r.config.weight,
  };
}

// ---------------------------------------------------------------------------
// Lifecycle control
// ---------------------------------------------------------------------------

export type RoundHooks = {
  onEnded?: (ctx: Ctx, tx: Tx, round: Round, actor: Actor) => Promise<void>;
  onStarted?: (ctx: Ctx, tx: Tx, round: Round, actor: Actor) => Promise<void>;
};
let hooks: RoundHooks = {};
export function setRoundHooks(h: RoundHooks) {
  hooks = h;
}

export async function preflight(db: Db, round: Round): Promise<string[]> {
  const problems: string[] = [];
  const comp = await getCompetition(db);
  if (!comp.configConfirmedAt) problems.push('Competition settings have not been confirmed by an organiser (Settings → Confirm).');
  if (!round.config.confirmed) problems.push('This round’s configuration has not been confirmed.');
  if (!round.enabled) problems.push('Round is disabled.');
  if (round.kind === 'quiz') {
    const [{ n }] = await db`select count(*)::int n from questions where round_id = ${round.id} and active`;
    if (n === 0) problems.push('No active questions.');
  }
  if (round.kind === 'code' || round.kind === 'relay' || round.kind === 'sprint' || round.kind === 'blind') {
    const [{ n }] = await db`select count(*)::int n from problems where round_id = ${round.id} and active and current_version_id is not null`;
    if (n === 0) problems.push('No active problems.');
  }
  if (round.kind === 'relay') {
    const total = round.config.brainstormSec + round.config.relaySec + round.config.integrationSec;
    if (total !== round.durationSec) problems.push(`Relay phases add up to ${total / 60} min but the round lasts ${round.durationSec / 60} min.`);
  }
  return problems;
}

export async function transitionRound(ctx: Ctx, key: string, action: RoundAction, actor: Actor, expectedVersion?: number, opts: { force?: boolean } = {}) {
  return ctx.sql.begin(async (tx) => {
    const round = await getRound(tx, key, true);
    if (expectedVersion !== undefined && expectedVersion !== round.version) {
      throw conflict('Round state changed since you loaded it. Refresh and try again.', { currentVersion: round.version });
    }
    let to: RoundStatus;
    try {
      to = nextStatus(round.status, action);
    } catch (e: any) {
      throw conflict(e.message);
    }
    const now = ctx.clock.now();
    if (action === 'start' || action === 'ready') {
      const issues = await preflight(tx, round);
      if (issues.length && !(action === 'ready' && opts.force)) throw badRequest('Round is not ready to ' + action, { issues });
    }
    if (action === 'start') {
      const [{ n }] = await tx`select count(*)::int n from round_entries e join teams t on t.id = e.team_id where e.round_id = ${round.id} and e.status <> 'disqualified' and t.status = 'verified'`;
      if (n === 0) throw badRequest('No teams are entered in this round. Populate or add entries first.');
    }
    const r = round;
    // A hosted quiz runs until the admin finishes it, so it has no round deadline.
    const hosted = r.kind === 'quiz' && r.config.mode === 'live';
    switch (action) {
      case 'ready':
        if (r.config.eligibility !== 'selected') await populateEntries(tx, r);
        await tx`update rounds set status = ${to} where id = ${r.id}`;
        break;
      case 'start':
        await tx`update rounds set status = 'live', started_at = ${now}, ends_at = ${hosted ? null : new Date(now.getTime() + r.durationSec * 1000)}, remaining_at_pause_sec = null where id = ${r.id}`;
        break;
      case 'pause': {
        const rem = remainingSec(timerOf(r), now);
        await tx`update rounds set status = 'paused', ends_at = null, remaining_at_pause_sec = ${rem} where id = ${r.id}`;
        if (hosted) await tx`update quiz_live set paused_left = greatest(interval '0', closes_at - ${now}::timestamptz) where round_id = ${r.id} and phase = 'question'`;
        // Rapid fire: freeze each team's per-question timer too.
        if (r.kind === 'quiz') {
          await tx`update quiz_answers set paused_elapsed_ms = greatest(0, floor(extract(epoch from (${now}::timestamptz - served_at)) * 1000))::int
                   where round_id = ${r.id} and served_at is not null and not locked`;
        }
        break;
      }
      case 'resume':
        await tx`update rounds set status = 'live', ends_at = ${hosted ? null : new Date(now.getTime() + (r.remainingAtPauseSec ?? 0) * 1000)}, remaining_at_pause_sec = null where id = ${r.id}`;
        if (hosted) {
          await tx`update quiz_live set opens_at = ${now}::timestamptz + paused_left - (closes_at - opens_at), closes_at = ${now}::timestamptz + paused_left, paused_left = null, step = step + 1
                   where round_id = ${r.id} and paused_left is not null`;
          // Auto-play: an answer or leaderboard on screen at the pause gets its full time again.
          await tx`update quiz_live set phase_at = ${now} where round_id = ${r.id} and phase in ('reveal', 'leaderboard')`;
        }
        if (r.kind === 'quiz') {
          await tx`update quiz_answers set served_at = ${now}::timestamptz - make_interval(secs => paused_elapsed_ms / 1000.0), paused_elapsed_ms = null
                   where round_id = ${r.id} and paused_elapsed_ms is not null and not locked`;
        }
        break;
      case 'end':
        await tx`update rounds set status = 'ended', ended_at = ${now}, ends_at = coalesce(least(ends_at, ${now}), ${now}), remaining_at_pause_sec = null where id = ${r.id}`;
        break;
      case 'publish':
        await tx`update rounds set status = 'published', published_at = ${now} where id = ${r.id}`;
        break;
      default:
        await tx`update rounds set status = ${to} where id = ${r.id}`;
    }
    await tx`update rounds set version = version + 1, updated_at = now() where id = ${r.id}`;
    await audit(tx, actor, `round.${action}`, 'round', r.key, { from: r.status, to });
    const updated = await getRound(tx, key);
    if (action === 'start') await hooks.onStarted?.(ctx, tx, updated, actor);
    if (action === 'end') await hooks.onEnded?.(ctx, tx, updated, actor);
    await ctx.bus.publish(tx, 'round');
    await ctx.bus.publish(tx, 'leaderboard');
    return updated;
  });
}

/** Extend the whole round, or one team (e.g. after a verified disconnection). */
export async function extendRound(ctx: Ctx, key: string, seconds: number, actor: Actor, teamId?: string, reason = '') {
  if (!Number.isInteger(seconds) || seconds === 0 || Math.abs(seconds) > 3600) throw badRequest('Extension must be a non-zero whole number of seconds up to 3600');
  return ctx.sql.begin(async (tx) => {
    const round = await getRound(tx, key, true);
    if (round.kind === 'quiz' && round.config.mode === 'live') throw badRequest('The live quiz has no round timer to extend');
    if (teamId) {
      const res = await tx`update round_entries set extra_sec = greatest(0, extra_sec + ${seconds}) where round_id = ${round.id} and team_id = ${teamId} returning extra_sec`;
      if (!res[0]) throw notFound('Team is not entered in this round');
    } else if (round.status === 'live') {
      await tx`update rounds set ends_at = ends_at + make_interval(secs => ${seconds}), version = version + 1 where id = ${round.id}`;
    } else if (round.status === 'paused') {
      await tx`update rounds set remaining_at_pause_sec = greatest(0, remaining_at_pause_sec + ${seconds}), version = version + 1 where id = ${round.id}`;
    } else {
      await tx`update rounds set duration_sec = greatest(60, duration_sec + ${seconds}), version = version + 1 where id = ${round.id}`;
    }
    await audit(tx, actor, 'round.extend', 'round', key, { seconds, teamId: teamId ?? null, reason });
    await ctx.bus.publish(tx, 'round');
    return getRound(tx, key);
  });
}

/**
 * Ends live rounds whose deadline (including the largest per-team extension) has passed.
 * Called by the worker every second and opportunistically by the API.
 */
export async function tickRounds(ctx: Ctx) {
  const now = ctx.clock.now();
  const due = await ctx.sql`
    select r.key from rounds r
    where r.status = 'live' and r.ends_at is not null
      and r.ends_at + make_interval(secs => coalesce((select max(extra_sec) from round_entries e where e.round_id = r.id), 0)) <= ${now}`;
  for (const { key } of due) {
    try {
      await transitionRound(ctx, key, 'end', { id: null, role: 'system' });
      ctx.log.info({ round: key }, 'round ended automatically at deadline');
    } catch (e: any) {
      if (e?.status !== 409) ctx.log.error({ err: e, round: key }, 'auto-end failed');
    }
  }
}

export { allowedActions };
