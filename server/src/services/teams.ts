import { z } from 'zod';
import type { Ctx } from '../context.js';
import type { Db, Tx } from '../lib/db.js';
import { audit, type Actor } from '../lib/audit.js';
import { generatePassword, hashPassword } from '../lib/crypto.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { getCompetition } from './competition.js';
import { enterReadyRounds } from './rounds.js';

const phone = z.string().trim().regex(/^[+0-9 ()-]{7,20}$/, 'Enter a valid phone number');
export const registrationSchema = z.object({
  teamName: z.string().trim().min(2, 'Team name is too short').max(40, 'Team name is too long'),
  college: z.string().trim().min(2).max(120),
  isHostCollege: z.boolean(),
  contactEmail: z.email('Enter a valid email').max(120),
  contactPhone: phone,
  members: z
    .array(
      z.object({
        name: z.string().trim().min(2, 'Member name is too short').max(60),
        email: z.email('Enter a valid email').max(120).optional().or(z.literal('')),
        phone: phone.optional().or(z.literal('')),
        year: z.string().trim().max(20).optional().or(z.literal('')),
      }),
    )
    .min(1)
    .max(6),
  acceptRules: z.literal(true, { error: 'You must accept the competition rules' }),
});

export type RegistrationInput = z.infer<typeof registrationSchema>;

/** Username of a team's single login account: the team code without the dash (ANV-001 → anv001). */
export const teamLoginUsername = (code: string) => code.toLowerCase().replace('-', '');

/** Create the team's login account if it does not exist yet (one per team; members do not sign in). */
export async function ensureTeamLogin(db: Db, teamId: string) {
  const [t] = await db`select code, name from teams where id = ${teamId}`;
  if (!t) throw notFound('Team not found');
  await db`
    insert into users (username, display_name, role, team_id, member_index, team_login)
    values (${teamLoginUsername(t.code)}, ${t.name}, 'participant', ${teamId}, null, true)
    on conflict do nothing`;
  const [u] = await db`select * from users where team_id = ${teamId} and team_login`;
  if (!u) throw conflict(`Username ${teamLoginUsername(t.code)} is already taken`);
  return u;
}

export async function nextTeamCode(db: Db) {
  const [{ n }] = await db`select nextval('team_code_seq')::int n`;
  return `ANV-${String(n).padStart(3, '0')}`;
}

export async function registerTeam(ctx: Ctx, input: RegistrationInput, actor: Actor, opts: { bypassClosed?: boolean } = {}) {
  const comp = await getCompetition(ctx.sql);
  const cfg = comp.config;
  if (!cfg.registrationOpen && !opts.bypassClosed) throw conflict('Registration is closed');
  if (input.members.length < cfg.teamSize.min || input.members.length > cfg.teamSize.max) {
    throw badRequest(`Teams must have ${cfg.teamSize.min}–${cfg.teamSize.max} members`);
  }
  return ctx.sql.begin(async (tx) => {
    const [dupe] = await tx`select 1 from teams where lower(name) = lower(${input.teamName}) and status <> 'rejected'`;
    if (dupe) throw conflict('A team with this name is already registered');
    const code = await nextTeamCode(tx);
    const fee = input.isHostCollege ? cfg.fees.host : cfg.fees.external;
    const [team] = await tx`
      insert into teams (code, name, college, is_host_college, contact_email, contact_phone, fee_amount)
      values (${code}, ${input.teamName}, ${input.college}, ${input.isHostCollege}, ${input.contactEmail.toLowerCase()}, ${input.contactPhone}, ${fee})
      returning id, code, name, fee_amount`;
    let i = 1;
    for (const m of input.members) {
      await tx`
        insert into users (username, display_name, role, team_id, member_index, is_leader, email, phone, year_of_study, password_hash)
        values (${`${code.toLowerCase().replace('-', '')}-${i}`}, ${m.name}, 'participant', ${team.id}, ${i}, ${i === 1}, ${m.email || null}, ${m.phone || null}, ${m.year || null}, null)`;
      i++;
    }
    await ensureTeamLogin(tx, team.id);
    const [{ count }] = await tx`select count(*)::int count from teams where status in ('registered','verified')`;
    await audit(tx, actor, 'team.register', 'team', team.id, { code, name: input.teamName, members: input.members.length });
    await ctx.bus.publish(tx, 'staff');
    return { id: team.id, code: team.code, name: team.name, fee: team.fee_amount, overCapacity: count > cfg.capacity };
  });
}

export async function listTeams(db: Db) {
  const teams = await db`select * from teams order by code`;
  const members = await db`select id, team_id, username, display_name, member_index, is_leader, email, phone, year_of_study, active, password_hash is not null has_credentials from users where role = 'participant' and not team_login order by member_index`;
  const logins = await db`select team_id, username, active, password_hash is not null has_credentials from users where team_login`;
  const lMap = new Map(logins.map((l) => [l.team_id, l]));
  const sessions = await db`select u.team_id, count(*)::int n, max(s.last_seen_at) last_seen from sessions s join users u on u.id = s.user_id where s.revoked_at is null and s.expires_at > now() group by u.team_id`;
  const sMap = new Map(sessions.map((s) => [s.team_id, s]));
  return teams.map((t) => ({
    id: t.id,
    code: t.code,
    name: t.name,
    college: t.college,
    avatar: t.avatar,
    isHostCollege: t.is_host_college,
    contactEmail: t.contact_email,
    contactPhone: t.contact_phone,
    status: t.status,
    feeAmount: t.fee_amount,
    feePaid: t.fee_paid,
    paymentRef: t.payment_ref,
    notes: t.notes,
    qualification: t.qualification,
    advanced: t.advanced,
    createdAt: t.created_at,
    verifiedAt: t.verified_at,
    activeSessions: sMap.get(t.id)?.n ?? 0,
    lastSeenAt: sMap.get(t.id)?.last_seen ?? null,
    login: lMap.has(t.id) ? { username: lMap.get(t.id)!.username, hasCredentials: lMap.get(t.id)!.has_credentials, active: lMap.get(t.id)!.active } : null,
    members: members.filter((m) => m.team_id === t.id).map((m) => ({ id: m.id, username: m.username, name: m.display_name, index: m.member_index, isLeader: m.is_leader, email: m.email, phone: m.phone, year: m.year_of_study, active: m.active, hasCredentials: m.has_credentials })),
  }));
}

export async function updateTeam(ctx: Ctx, actor: Actor, id: string, patch: { name?: string; college?: string; feePaid?: boolean; paymentRef?: string | null; notes?: string | null; isHostCollege?: boolean; status?: 'registered' | 'verified' | 'rejected' | 'withdrawn'; members?: { id?: string; name: string }[]; avatar?: string | null }) {
  return ctx.sql.begin(async (tx) => {
    const [t] = await tx`select * from teams where id = ${id} for update`;
    if (!t) throw notFound('Team not found');
    const cfg = (await getCompetition(tx)).config;
    const next = {
      name: patch.name?.trim() || t.name,
      college: patch.college?.trim() || t.college,
      fee_paid: patch.feePaid ?? t.fee_paid,
      payment_ref: patch.paymentRef === undefined ? t.payment_ref : patch.paymentRef,
      notes: patch.notes === undefined ? t.notes : patch.notes,
      is_host_college: patch.isHostCollege ?? t.is_host_college,
      status: patch.status ?? t.status,
    };
    if (next.name.toLowerCase() !== t.name.toLowerCase()) {
      const [dupe] = await tx`select 1 from teams where lower(name) = lower(${next.name}) and id <> ${id} and status <> 'rejected'`;
      if (dupe) throw conflict('A team with this name is already registered');
    }
    if (patch.members) await replaceMembers(tx, { id, code: t.code }, patch.members, cfg.teamSize);
    const fee = next.is_host_college === t.is_host_college ? t.fee_amount : next.is_host_college ? cfg.fees.host : cfg.fees.external;
    if (next.status === 'verified' && t.status !== 'verified') {
      const [{ n }] = await tx`select count(*)::int n from users where team_id = ${id} and active and not team_login`;
      if (n < cfg.teamSize.min || n > cfg.teamSize.max) throw badRequest(`Team has ${n} active members; ${cfg.teamSize.min}–${cfg.teamSize.max} required`);
    }
    await tx`
      update teams set name = ${next.name}, college = ${next.college}, fee_paid = ${next.fee_paid}, payment_ref = ${next.payment_ref},
        notes = ${next.notes}, avatar = ${patch.avatar === undefined ? t.avatar : patch.avatar}, is_host_college = ${next.is_host_college}, fee_amount = ${fee}, status = ${next.status},
        verified_at = case when ${next.status} = 'verified' and status <> 'verified' then now() else verified_at end,
        verified_by = case when ${next.status} = 'verified' and status <> 'verified' then ${actor.id}::uuid else verified_by end
      where id = ${id}`;
    await tx`update users set display_name = ${next.name} where team_id = ${id} and team_login`;
    if (next.status !== 'verified' && t.status === 'verified') {
      await tx`update sessions set revoked_at = now() where revoked_at is null and user_id in (select id from users where team_id = ${id})`;
    }
    if (next.status === 'verified' && t.status !== 'verified') await enterReadyRounds(tx, id);
    await audit(tx, actor, 'team.update', 'team', id, { before: { name: t.name, college: t.college, status: t.status, fee_paid: t.fee_paid }, patch });
    await ctx.bus.publish(tx, 'staff');
    await ctx.bus.publish(tx, `team:${id}`);
    if (next.name !== t.name || next.college !== t.college || next.status !== t.status || (patch.avatar !== undefined && patch.avatar !== t.avatar)) {
      for (const topic of ['round', 'quiz', 'leaderboard']) await ctx.bus.publish(tx, topic);
    }
  });
}

/** The full member list as the admin sees it: rename, add, and take out whoever is not on it. */
async function replaceMembers(tx: Tx, team: { id: string; code: string }, list: { id?: string; name: string }[], size: { min: number; max: number }) {
  if (list.length < size.min || list.length > size.max) throw badRequest(`Teams must have ${size.min}–${size.max} members`);
  const current = await tx`select id, member_index, is_leader, active from users where team_id = ${team.id} and not team_login order by member_index`;
  const keep = list.filter((m) => m.id).map((m) => m.id!);
  if (new Set(keep).size !== keep.length || keep.some((k) => !current.some((u) => u.id === k && u.active))) throw conflict('The members changed since you opened this. Close it and try again.');
  for (const u of current) if (u.active && !keep.includes(u.id)) await tx`update users set active = false, is_leader = false where id = ${u.id}`;
  let index = Math.max(0, ...current.map((u) => u.member_index ?? 0));
  for (const m of list) {
    if (m.id) await tx`update users set display_name = ${m.name} where id = ${m.id}`;
    else {
      index++;
      await tx`insert into users (username, display_name, role, team_id, member_index) values (${`${teamLoginUsername(team.code)}-${index}`}, ${m.name}, 'participant', ${team.id}, ${index})`;
    }
  }
  // If the leader was taken out, the first member leads.
  await tx`
    update users set is_leader = true where id = (select id from users where team_id = ${team.id} and active and not team_login order by member_index limit 1)
      and not exists (select 1 from users where team_id = ${team.id} and active and is_leader and not team_login)`;
}

export async function updateMember(ctx: Ctx, actor: Actor, teamId: string, userId: string, patch: { name?: string; email?: string | null; phone?: string | null; active?: boolean }) {
  const [u] = await ctx.sql`select * from users where id = ${userId} and team_id = ${teamId}`;
  if (!u) throw notFound('Member not found');
  await ctx.sql`update users set display_name = ${patch.name?.trim() || u.display_name}, email = ${patch.email === undefined ? u.email : patch.email},
                phone = ${patch.phone === undefined ? u.phone : patch.phone}, active = ${patch.active ?? u.active} where id = ${userId}`;
  if (patch.active === false) await ctx.sql`update sessions set revoked_at = now() where user_id = ${userId} and revoked_at is null`;
  await audit(ctx.sql, actor, 'team.member.update', 'user', userId, { teamId, patch });
}

export async function addMember(ctx: Ctx, actor: Actor, teamId: string, name: string) {
  return ctx.sql.begin(async (tx) => {
    const [t] = await tx`select code from teams where id = ${teamId} for update`;
    if (!t) throw notFound('Team not found');
    const cfg = (await getCompetition(tx)).config;
    const [{ n, mx }] = await tx`select count(*) filter (where active)::int n, coalesce(max(member_index),0)::int mx from users where team_id = ${teamId} and not team_login`;
    if (n >= cfg.teamSize.max) throw badRequest(`Teams may have at most ${cfg.teamSize.max} members`);
    const idx = mx + 1;
    await tx`insert into users (username, display_name, role, team_id, member_index) values (${`${t.code.toLowerCase().replace('-', '')}-${idx}`}, ${name.trim()}, 'participant', ${teamId}, ${idx})`;
    await audit(tx, actor, 'team.member.add', 'team', teamId, { name });
  });
}

/**
 * Issue (or reset) the login for verified teams: one username and password per team. Plain
 * passwords are returned exactly once for printing and are never stored; the team's existing
 * sessions are revoked on reset.
 */
export async function issueCredentials(ctx: Ctx, actor: Actor, teamIds: string[], opts: { resetExisting: boolean }) {
  const out: { teamCode: string; teamName: string; members: { name: string; username: string; password: string }[] }[] = [];
  for (const teamId of teamIds) {
    await ctx.sql.begin(async (tx) => {
      const [t] = await tx`select * from teams where id = ${teamId}`;
      if (!t) throw notFound('Team not found');
      if (t.status !== 'verified') throw conflict(`${t.code} is not verified`);
      const login = await ensureTeamLogin(tx, teamId);
      const issued: { name: string; username: string; password: string }[] = [];
      if (!login.password_hash || opts.resetExisting) {
        const password = generatePassword(10);
        await tx`update users set password_hash = ${await hashPassword(password)}, active = true where id = ${login.id}`;
        await tx`update sessions set revoked_at = now() where user_id = ${login.id} and revoked_at is null`;
        issued.push({ name: t.name, username: login.username, password });
      }
      await audit(tx, actor, 'team.credentials', 'team', teamId, { issued: issued.length, reset: opts.resetExisting });
      out.push({ teamCode: t.code, teamName: t.name, members: issued });
    });
  }
  return out;
}
