import type { Ctx } from '../context.js';
import type { Db, Tx } from '../lib/db.js';
import { audit, type Actor } from '../lib/audit.js';
import { sha256 } from '../lib/crypto.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { buildSchedule, editorFor, relayPosition, type RelayPosition } from '../domain/relay.js';
import { acceptingWork, elapsedSec } from '../domain/timing.js';
import { isLanguageKey } from '../domain/languages.js';
import { getRound, requireParticipantAccess, assertAccepting, timerOf, type Round } from './rounds.js';
import { recomputeTeamRound } from './scores.js';

const MAX_CODE = 64 * 1024;

function marker(pos: RelayPosition): number {
  if (pos.phase === 'brainstorm') return -1;
  if (pos.phase === 'relay') return pos.slot ?? 0;
  if (pos.phase === 'integration') return 1000;
  return 2000;
}

export async function ensureSession(db: Db, round: Round, teamId: string) {
  const [s] = await db`select * from relay_sessions where round_id = ${round.id} and team_id = ${teamId}`;
  if (s) return s;
  const members = await db`select id from users where team_id = ${teamId} and role = 'participant' and active and not team_login order by member_index`;
  if (!members.length) throw badRequest('Team has no active members');
  const schedule = buildSchedule(members.map((m) => m.id), round.config.slots);
  const [problem] = await db`select pv.starter_code from problems p join problem_versions pv on pv.id = p.current_version_id where p.round_id = ${round.id} and p.active order by p.seq limit 1`;
  const language = round.config.languages[0];
  const starter = (problem?.starter_code as Record<string, string> | undefined)?.[language] ?? '';
  await db`
    insert into relay_sessions (round_id, team_id, language, code, schedule)
    values (${round.id}, ${teamId}, ${language}, ${starter}, ${db.json(schedule)})
    on conflict do nothing`;
  const [created] = await db`select * from relay_sessions where round_id = ${round.id} and team_id = ${teamId}`;
  return created;
}

export async function relayStateFor(ctx: Ctx, round: Round, teamId: string, userId: string | null, db: Db = ctx.sql) {
  const session = await ensureSession(db, round, teamId);
  const now = ctx.clock.now();
  const elapsed = elapsedSec(timerOf(round), now);
  const manual = round.config.handoff === 'manual' ? session.manual_slot ?? 0 : session.manual_slot;
  const position = relayPosition(round.config as any, elapsed, round.status === 'live' || round.status === 'paused' ? manual : null);
  const schedule = session.schedule as { slot: number; userId: string }[];
  const editor = editorFor(position, schedule);
  const [entry] = await db`select extra_sec from round_entries where round_id = ${round.id} and team_id = ${teamId}`;
  const live = acceptingWork(timerOf(round), now, entry?.extra_sec ?? 0);
  const leaseActive = session.lease_user_id && session.lease_expires_at && new Date(session.lease_expires_at) > now;
  let canEdit = false;
  // One login per team: the signed-in team account is the team's workstation, so it may edit in
  // every relay slot (members hand over the keyboard). Member ids still drive the slot schedule.
  const [who] = userId ? await db`select team_login from users where id = ${userId}` : [];
  const teamDevice = !!who?.team_login;
  if (live && userId) {
    if (editor.mode === 'slot') canEdit = editor.userId === userId || session.workstation_mode || teamDevice;
    else if (editor.mode === 'lease') canEdit = !!leaseActive && session.lease_user_id === userId;
  }
  return { session, position, editor, canEdit, live, leaseHolder: leaseActive ? session.lease_user_id : null, leaseExpiresAt: leaseActive ? session.lease_expires_at : null };
}

export async function participantRelayView(ctx: Ctx, key: string, teamId: string, userId: string) {
  const { round, entry } = await requireParticipantAccess(ctx.sql, key, teamId);
  if (round.kind !== 'relay') throw badRequest('Not a relay round');
  const st = await relayStateFor(ctx, round, teamId, userId);
  const members = await ctx.sql`select id, display_name, member_index from users where team_id = ${teamId} and role = 'participant' and not team_login order by member_index`;
  const revisions = await ctx.sql`select id, version, reason, phase, slot, user_id, created_at from relay_revisions where round_id = ${round.id} and team_id = ${teamId} and reason <> 'save' order by created_at desc limit 50`;
  return {
    roundExtraSec: entry.extraSec,
    language: st.session.language,
    code: st.session.code,
    version: st.session.version,
    schedule: st.session.schedule,
    workstationMode: st.session.workstation_mode,
    position: st.position,
    editor: st.editor,
    canEdit: st.canEdit,
    leaseHolder: st.leaseHolder,
    leaseExpiresAt: st.leaseExpiresAt,
    members: members.map((m) => ({ id: m.id, name: m.display_name, index: m.member_index })),
    snapshots: revisions,
    phases: { brainstormSec: round.config.brainstormSec, relaySec: round.config.relaySec, integrationSec: round.config.integrationSec, slots: round.config.slots },
    languages: round.config.languages,
    handoff: round.config.handoff,
    updatedAt: st.session.updated_at,
  };
}

export async function saveRelayCode(ctx: Ctx, key: string, teamId: string, userId: string, code: string, baseVersion: number) {
  if (typeof code !== 'string' || Buffer.byteLength(code) > MAX_CODE) throw badRequest('Code is too large');
  return ctx.sql.begin(async (tx) => {
    const { round, entry } = await requireParticipantAccess(tx, key, teamId);
    assertAccepting(ctx, round, entry);
    await ensureSession(tx, round, teamId);
    await tx`select 1 from relay_sessions where round_id = ${round.id} and team_id = ${teamId} for update`;
    const st = await relayStateFor(ctx, round, teamId, userId, tx);
    if (!st.canEdit) {
      if (st.editor.mode === 'none') throw forbidden('Editing is closed during the brainstorming phase');
      throw forbidden('Another team member holds the editor right now');
    }
    if (baseVersion !== st.session.version) {
      throw conflict('The code changed since your last sync', { version: st.session.version, code: st.session.code });
    }
    if (code === st.session.code) return { version: st.session.version, savedAt: ctx.clock.now().toISOString() };
    const version = st.session.version + 1;
    await tx`update relay_sessions set code = ${code}, version = ${version}, updated_at = ${ctx.clock.now()}, updated_by = ${userId}
             ${st.editor.mode === 'lease' ? tx`, lease_expires_at = ${new Date(ctx.clock.now().getTime() + round.config.leaseSec * 1000)}` : tx``}
             where round_id = ${round.id} and team_id = ${teamId}`;
    await tx`insert into relay_revisions (round_id, team_id, version, code, user_id, reason, phase, slot)
             values (${round.id}, ${teamId}, ${version}, ${code}, ${userId}, 'save', ${st.position.phase}, ${st.position.slot})`;
    await ctx.bus.publish(tx, `relay:${teamId}`);
    return { version, savedAt: ctx.clock.now().toISOString() };
  });
}

export async function setRelayLanguage(ctx: Ctx, key: string, teamId: string, userId: string, language: string) {
  if (!isLanguageKey(language)) throw badRequest('Unsupported language');
  return ctx.sql.begin(async (tx) => {
    const { round, entry } = await requireParticipantAccess(tx, key, teamId);
    assertAccepting(ctx, round, entry);
    if (!round.config.languages.includes(language)) throw badRequest('Language not allowed in this round');
    const st = await relayStateFor(ctx, round, teamId, userId, tx);
    if (st.position.phase !== 'brainstorm') throw forbidden('The language can only be chosen during brainstorming');
    const [p] = await tx`select pv.starter_code from problems p join problem_versions pv on pv.id = p.current_version_id where p.round_id = ${round.id} and p.active order by p.seq limit 1`;
    const starter = (p?.starter_code as Record<string, string> | undefined)?.[language] ?? '';
    await tx`update relay_sessions set language = ${language}, code = ${starter}, version = version + 1 where round_id = ${round.id} and team_id = ${teamId}`;
    await ctx.bus.publish(tx, `relay:${teamId}`);
  });
}

/** Integration phase: take or renew the single-writer lease. */
export async function takeLease(ctx: Ctx, key: string, teamId: string, userId: string, release = false) {
  return ctx.sql.begin(async (tx) => {
    const { round, entry } = await requireParticipantAccess(tx, key, teamId);
    assertAccepting(ctx, round, entry);
    await ensureSession(tx, round, teamId);
    const [s] = await tx`select * from relay_sessions where round_id = ${round.id} and team_id = ${teamId} for update`;
    const st = await relayStateFor(ctx, round, teamId, userId, tx);
    if (st.editor.mode !== 'lease') throw forbidden('Shared editing opens in the integration phase');
    const now = ctx.clock.now();
    if (release) {
      if (s.lease_user_id === userId) await tx`update relay_sessions set lease_user_id = null, lease_expires_at = null where round_id = ${round.id} and team_id = ${teamId}`;
    } else {
      const heldByOther = s.lease_user_id && s.lease_user_id !== userId && s.lease_expires_at && new Date(s.lease_expires_at) > now;
      if (heldByOther) {
        const [u] = await tx`select display_name from users where id = ${s.lease_user_id}`;
        throw conflict(`${u?.display_name ?? 'A teammate'} is editing. The editor frees up when they release it or go idle.`);
      }
      await tx`update relay_sessions set lease_user_id = ${userId}, lease_expires_at = ${new Date(now.getTime() + round.config.leaseSec * 1000)} where round_id = ${round.id} and team_id = ${teamId}`;
    }
    await ctx.bus.publish(tx, `relay:${teamId}`);
    return relayStateFor(ctx, round, teamId, userId, tx).then((x) => ({ leaseHolder: x.leaseHolder, leaseExpiresAt: x.leaseExpiresAt, canEdit: x.canEdit }));
  });
}

/** Snapshot code at every phase/slot boundary. Runs from the worker tick and before reads. */
export async function tickRelay(ctx: Ctx) {
  const rounds = await ctx.sql`select key from rounds where kind = 'relay' and status in ('live','paused')`;
  for (const { key } of rounds) {
    const round = await getRound(ctx.sql, key);
    const sessions = await ctx.sql`select team_id from relay_sessions where round_id = ${round.id}`;
    for (const { team_id } of sessions) {
      await ctx.sql.begin(async (tx) => {
        const [s] = await tx`select * from relay_sessions where round_id = ${round.id} and team_id = ${team_id} for update`;
        const st = await relayStateFor(ctx, round, team_id, null, tx);
        const m = marker(st.position);
        if (s.last_snapshot_slot === m) return;
        const reason = st.position.phase === 'relay' && (s.last_snapshot_slot ?? -1) >= 0 && s.last_snapshot_slot < 1000 ? 'handoff' : 'phase';
        await tx`insert into relay_revisions (round_id, team_id, version, code, user_id, reason, phase, slot)
                 values (${round.id}, ${team_id}, ${s.version}, ${s.code}, ${null}, ${reason}, ${st.position.phase}, ${st.position.slot})`;
        await tx`update relay_sessions set last_snapshot_slot = ${m}, lease_user_id = null, lease_expires_at = null where round_id = ${round.id} and team_id = ${team_id}`;
        await ctx.bus.publish(tx, `relay:${team_id}`);
      });
    }
  }
}

/** Organiser-controlled hand-off: set the active slot for one team or every team. */
export async function manualHandoff(ctx: Ctx, actor: Actor, key: string, slot: number | null, teamId?: string) {
  return ctx.sql.begin(async (tx) => {
    const round = await getRound(tx, key);
    if (round.kind !== 'relay') throw badRequest('Not a relay round');
    if (slot !== null && (!Number.isInteger(slot) || slot < 0 || slot >= round.config.slots)) throw badRequest('Invalid slot');
    const teams = teamId ? [{ team_id: teamId }] : await tx`select team_id from round_entries where round_id = ${round.id} and status <> 'disqualified'`;
    for (const t of teams) {
      await ensureSession(tx, round, t.team_id);
      const [s] = await tx`select * from relay_sessions where round_id = ${round.id} and team_id = ${t.team_id} for update`;
      if (s.manual_slot === slot) continue;
      await tx`update relay_sessions set manual_slot = ${slot}, lease_user_id = null, lease_expires_at = null where round_id = ${round.id} and team_id = ${t.team_id}`;
      await tx`insert into relay_revisions (round_id, team_id, version, code, user_id, reason, phase, slot)
               values (${round.id}, ${t.team_id}, ${s.version}, ${s.code}, ${actor.id}, 'handoff', 'relay', ${slot})`;
      await ctx.bus.publish(tx, `relay:${t.team_id}`);
    }
    await audit(tx, actor, 'relay.handoff', 'round', key, { slot, teamId: teamId ?? 'all' });
  });
}

export async function setWorkstationMode(ctx: Ctx, actor: Actor, key: string, teamId: string, enabled: boolean) {
  return ctx.sql.begin(async (tx) => {
    const round = await getRound(tx, key);
    await ensureSession(tx, round, teamId);
    await tx`update relay_sessions set workstation_mode = ${enabled} where round_id = ${round.id} and team_id = ${teamId}`;
    await audit(tx, actor, 'relay.workstation', 'team', teamId, { enabled });
    await ctx.bus.publish(tx, `relay:${teamId}`);
  });
}

export async function forceReleaseLease(ctx: Ctx, actor: Actor, key: string, teamId: string) {
  const round = await getRound(ctx.sql, key);
  await ctx.sql`update relay_sessions set lease_user_id = null, lease_expires_at = null where round_id = ${round.id} and team_id = ${teamId}`;
  await audit(ctx.sql, actor, 'relay.release_lease', 'team', teamId, {});
  await ctx.bus.publish(ctx.sql, `relay:${teamId}`);
}

export async function restoreRevision(ctx: Ctx, actor: Actor, key: string, teamId: string, revisionId: string, reason: string) {
  if (!reason || reason.trim().length < 5) throw badRequest('A reason is required');
  return ctx.sql.begin(async (tx) => {
    const round = await getRound(tx, key);
    const [rev] = await tx`select * from relay_revisions where id = ${revisionId} and round_id = ${round.id} and team_id = ${teamId}`;
    if (!rev) throw notFound('Revision not found');
    const [s] = await tx`select version from relay_sessions where round_id = ${round.id} and team_id = ${teamId} for update`;
    const version = s.version + 1;
    await tx`update relay_sessions set code = ${rev.code}, version = ${version} where round_id = ${round.id} and team_id = ${teamId}`;
    await tx`insert into relay_revisions (round_id, team_id, version, code, user_id, reason) values (${round.id}, ${teamId}, ${version}, ${rev.code}, ${actor.id}, 'restore')`;
    await audit(tx, actor, 'relay.restore', 'team', teamId, { revisionId, reason });
    await ctx.bus.publish(tx, `relay:${teamId}`);
  });
}

/** At round end: final snapshot and an automatic final submission of each team's shared code. */
export async function finaliseRelayOnEnd(ctx: Ctx, tx: Tx, round: Round, actor: Actor) {
  const [problem] = await tx`select id, current_version_id from problems where round_id = ${round.id} and active order by seq limit 1`;
  const sessions = await tx`select * from relay_sessions where round_id = ${round.id}`;
  let created = 0;
  for (const s of sessions) {
    await tx`insert into relay_revisions (round_id, team_id, version, code, user_id, reason, phase) values (${round.id}, ${s.team_id}, ${s.version}, ${s.code}, ${null}, 'final', 'over')`;
    if (!problem?.current_version_id || !s.code.trim()) continue;
    const [already] = await tx`select 1 from submissions where round_id = ${round.id} and team_id = ${s.team_id} and kind = 'submit' and source_sha256 = ${sha256(s.code)} and status <> 'invalidated'`;
    if (already) continue;
    const [sub] = await tx`
      insert into submissions (round_id, problem_id, problem_version_id, team_id, user_id, kind, language, source, source_sha256, idempotency_key, status, submitted_at)
      values (${round.id}, ${problem.id}, ${problem.current_version_id}, ${s.team_id}, ${null}, 'submit', ${s.language}, ${s.code}, ${sha256(s.code)},
              ${'relay-final-' + round.id}, 'queued', ${round.endsAt ?? ctx.clock.now()})
      on conflict (team_id, idempotency_key) do nothing returning id`;
    if (sub) {
      await tx`insert into eval_jobs (submission_id, priority) values (${sub.id}, 3)`;
      await recomputeTeamRound(ctx, tx, round, s.team_id, 'relay final submission', actor.id);
      created++;
    }
  }
  await audit(tx, actor, 'relay.finalise', 'round', round.key, { autoSubmissions: created });
}
