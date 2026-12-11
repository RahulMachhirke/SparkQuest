import type { Ctx } from '../context.js';
import { audit, type Actor } from '../lib/audit.js';
import { secureChoice } from '../lib/crypto.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { isLanguageKey } from '../domain/languages.js';
import { contentVisible } from '../domain/timing.js';
import { getRound, requireParticipantAccess, roundPublicView } from './rounds.js';
import { recomputeTeamRound } from './scores.js';

async function assignmentView(ctx: Ctx, roundId: string, teamId: string, revealTask: boolean) {
  const [a] = await ctx.sql`
    select a.*, u.display_name participant_name, p.title, p.slug from blind_assignments a
    left join users u on u.id = a.participant_id join problems p on p.id = a.problem_id
    where a.round_id = ${roundId} and a.team_id = ${teamId}`;
  if (!a) return null;
  let task: any = null;
  if (revealTask) {
    const [pv] = await ctx.sql`select pv.* from problems p join problem_versions pv on pv.id = p.current_version_id where p.id = ${a.problem_id}`;
    const samples = await ctx.sql`select seq, input, expected_output from test_cases where problem_version_id = ${pv.id} and kind = 'sample' order by seq`;
    task = { problemId: a.problem_id, title: a.title, statement: pv.statement, inputSpec: pv.input_spec, outputSpec: pv.output_spec, constraints: pv.constraints, samples: samples.map((s) => ({ input: s.input, output: s.expected_output })) };
  }
  return { participantId: a.participant_id, participantName: a.participant_name, language: a.language, method: a.method, assignedAt: a.assigned_at, taskTitle: revealTask ? a.title : null, task };
}

export async function participantBlindView(ctx: Ctx, key: string, teamId: string, userId: string) {
  const { round, entry } = await requireParticipantAccess(ctx.sql, key, teamId, { allowBeforeLive: true });
  if (round.kind !== 'blind') throw badRequest('Not a blind coding round');
  const visible = contentVisible(round.status);
  const assignment = await assignmentView(ctx, round.id, teamId, visible);
  const members = await ctx.sql`select id, display_name from users where team_id = ${teamId} and role = 'participant' and active and not team_login order by member_index`;
  let submission: any = null;
  let draft: any = null;
  if (assignment && visible) {
    const [s] = await ctx.sql`select id, status, verdict, submitted_at from submissions where round_id = ${round.id} and team_id = ${teamId} and kind = 'submit' order by submitted_at desc limit 1`;
    submission = s ?? null;
    const [d] = await ctx.sql`select source, updated_at from code_drafts where round_id = ${round.id} and team_id = ${teamId} order by updated_at desc limit 1`;
    draft = d ?? null;
  }
  const c = round.config;
  return {
    round: roundPublicView(round, ctx.clock.now(), entry.extraSec),
    settings: { mode: c.mode, execution: c.execution && c.scoring !== 'rubric', syntaxHighlighting: c.syntaxHighlighting, autocomplete: c.autocomplete, drawMethod: c.drawMethod, digitalDrawEnabled: c.drawMethod === 'digital' && c.digitalDrawApproved, languages: c.languages },
    assignment,
    // One login per team: the team's device is used by whichever member was drawn.
    isAssignedParticipant: !!assignment,
    members: members.map((m) => ({ id: m.id, name: m.display_name })),
    submission,
    draft,
  };
}

/**
 * Digital draw: server-side cryptographic randomness, persisted immediately. A repeated call
 * (refresh, double click, second device) returns the existing assignment unchanged.
 */
export async function digitalDraw(ctx: Ctx, key: string, teamId: string, actor: Actor & { id: string }, participantId: string) {
  return ctx.sql.begin(async (tx) => {
    const { round } = await requireParticipantAccess(tx, key, teamId, { allowBeforeLive: true });
    if (round.kind !== 'blind') throw badRequest('Not a blind coding round');
    const c = round.config;
    if (c.drawMethod !== 'digital' || !c.digitalDrawApproved) throw forbidden('Digital draw is not enabled; organisers record the physical chit draw');
    if (!['ready', 'live'].includes(round.status)) throw conflict('The draw opens when the round is ready');
    await tx`select pg_advisory_xact_lock(hashtext(${'draw:' + round.id + ':' + teamId}))`;
    const [existing] = await tx`select 1 from blind_assignments where round_id = ${round.id} and team_id = ${teamId}`;
    if (existing) return { alreadyDrawn: true };
    const [member] = await tx`select id from users where id = ${participantId} and team_id = ${teamId} and role = 'participant' and active and not team_login`;
    if (!member) throw badRequest('Choose a member of your team');
    const problems = await tx`select id from problems where round_id = ${round.id} and active and current_version_id is not null order by seq`;
    if (!problems.length) throw conflict('No tasks are configured for this round');
    const language = secureChoice(c.languages as string[]);
    const problem = secureChoice(problems).id;
    await tx`insert into blind_assignments (round_id, team_id, participant_id, language, problem_id, method, assigned_by)
             values (${round.id}, ${teamId}, ${participantId}, ${language}, ${problem}, 'digital', ${actor.id}) on conflict do nothing`;
    await audit(tx, actor, 'blind.draw', 'team', teamId, { round: key, language, problemId: problem, participantId });
    await ctx.bus.publish(tx, `team:${teamId}`);
    await ctx.bus.publish(tx, 'staff');
    return { alreadyDrawn: false };
  });
}

/** Organiser records a physical chit draw, or corrects an assignment (audited, reason required). */
export async function recordAssignment(ctx: Ctx, actor: Actor, key: string, input: { teamId: string; participantId: string | null; language: string; problemId: string; reason?: string; method?: 'physical' | 'digital' }) {
  if (!isLanguageKey(input.language)) throw badRequest('Unsupported language');
  return ctx.sql.begin(async (tx) => {
    const round = await getRound(tx, key);
    if (round.kind !== 'blind') throw badRequest('Not a blind coding round');
    const [p] = await tx`select 1 from problems where id = ${input.problemId} and round_id = ${round.id}`;
    if (!p) throw notFound('Task not found');
    if (input.participantId) {
      const [m] = await tx`select 1 from users where id = ${input.participantId} and team_id = ${input.teamId} and not team_login`;
      if (!m) throw badRequest('Participant is not in this team');
    }
    const [existing] = await tx`select * from blind_assignments where round_id = ${round.id} and team_id = ${input.teamId}`;
    if (existing && (!input.reason || input.reason.trim().length < 5)) throw badRequest('Changing an existing assignment requires a reason');
    await tx`
      insert into blind_assignments (round_id, team_id, participant_id, language, problem_id, method, assigned_by)
      values (${round.id}, ${input.teamId}, ${input.participantId}, ${input.language}, ${input.problemId}, ${input.method ?? 'physical'}, ${actor.id})
      on conflict (round_id, team_id) do update set participant_id = excluded.participant_id, language = excluded.language,
        problem_id = excluded.problem_id, method = excluded.method, assigned_by = excluded.assigned_by, assigned_at = now()`;
    await audit(tx, actor, existing ? 'blind.reassign' : 'blind.record', 'team', input.teamId, { round: key, ...input, previous: existing ?? null });
    await recomputeTeamRound(ctx, tx, round, input.teamId, 'assignment recorded', actor.id);
    await ctx.bus.publish(tx, `team:${input.teamId}`);
  });
}

export async function adminBlindOverview(ctx: Ctx, key: string) {
  const round = await getRound(ctx.sql, key);
  const rows = await ctx.sql`
    select t.id team_id, t.code, t.name, a.participant_id, u.display_name participant_name, a.language, a.problem_id, p.title task, a.method, a.assigned_at
    from round_entries e join teams t on t.id = e.team_id
    left join blind_assignments a on a.round_id = e.round_id and a.team_id = e.team_id
    left join users u on u.id = a.participant_id left join problems p on p.id = a.problem_id
    where e.round_id = ${round.id} order by t.code`;
  const tasks = await ctx.sql`select id, title, slug from problems where round_id = ${round.id} and active order by seq`;
  return { rows, tasks, languages: round.config.languages };
}
