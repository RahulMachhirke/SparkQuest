import type { Ctx } from '../context.js';
import type { Db } from '../lib/db.js';
import { audit, type Actor } from '../lib/audit.js';
import { sha256 } from '../lib/crypto.js';
import { badRequest, conflict, forbidden, notFound, tooMany } from '../lib/errors.js';
import { isLanguageKey, LANGUAGES } from '../domain/languages.js';
import { assertAccepting, getRound, requireParticipantAccess, type Round } from './rounds.js';
import { recomputeTeamRound } from './scores.js';
import { relayStateFor } from './relay.js';

export const MAX_SOURCE_BYTES = 64 * 1024;
export const MAX_INPUT_BYTES = 16 * 1024;

export interface SubmitInput {
  problemId: string;
  language: string;
  source?: string;
  kind: 'run' | 'submit';
  customInput?: string | null;
  idempotencyKey: string;
}

/** Determine whether code for this round goes through Judge0, and which languages are allowed. */
async function submissionPolicy(ctx: Ctx, round: Round, teamId: string, userId: string, input: SubmitInput) {
  const c = round.config;
  switch (round.kind) {
    case 'code':
      return { execute: true, languages: c.languages as string[], customInput: c.customInput as boolean, maxRunsPerMinute: c.maxRunsPerMinute as number, maxSubmits: c.maxSubmissionsPerProblem as number, source: input.source };
    case 'sprint':
      return { execute: c.execution && c.evaluation === 'judge', languages: c.languages as string[], customInput: c.execution as boolean, maxRunsPerMinute: c.maxRunsPerMinute as number, maxSubmits: 25, source: input.source };
    case 'blind': {
      const [a] = await ctx.sql`select * from blind_assignments where round_id = ${round.id} and team_id = ${teamId}`;
      if (!a) throw forbidden('Your team has no assignment yet');
      if (a.participant_id && a.participant_id !== userId) throw forbidden('Only the assigned team member may submit in this round');
      if (a.problem_id !== input.problemId) throw forbidden('You may only submit the assigned task');
      if (c.mode === 'handwritten') throw forbidden('This round is handwritten; submissions are collected on paper');
      return { execute: c.execution && c.scoring !== 'rubric', languages: [a.language as string], customInput: false, maxRunsPerMinute: 4, maxSubmits: 5, source: input.source };
    }
    case 'relay': {
      // Relay always evaluates the team's shared server-side code, never a client copy.
      const state = await relayStateFor(ctx, round, teamId, userId);
      if (input.kind === 'run' && !state.canEdit) throw forbidden('Only the member currently holding the editor can run code');
      if (input.kind === 'submit' && state.position.phase !== 'integration' && state.position.phase !== 'over') throw forbidden('Final submission opens in the integration phase');
      return { execute: true, languages: [state.session.language as string], customInput: true, maxRunsPerMinute: c.maxRunsPerMinute as number, maxSubmits: 10, source: state.session.code as string };
    }
    default:
      throw badRequest('This round does not accept code');
  }
}

export async function createSubmission(ctx: Ctx, actor: Actor & { id: string }, teamId: string, roundKey: string, input: SubmitInput) {
  if (!isLanguageKey(input.language)) throw badRequest('Unsupported language');
  if (!input.idempotencyKey || input.idempotencyKey.length > 80) throw badRequest('Missing idempotency key');
  if (input.customInput && Buffer.byteLength(input.customInput) > MAX_INPUT_BYTES) throw badRequest('Custom input is too large');

  const { round, entry } = await requireParticipantAccess(ctx.sql, roundKey, teamId);
  const [problem] = await ctx.sql`select * from problems where id = ${input.problemId} and round_id = ${round.id} and active`;
  if (!problem || !problem.current_version_id) throw notFound('Problem not found');

  // Idempotent replay: return the original submission for a repeated request.
  const [dupe] = await ctx.sql`select id, source_sha256 from submissions where team_id = ${teamId} and idempotency_key = ${input.idempotencyKey}`;
  if (dupe) return { id: dupe.id, duplicate: true };

  assertAccepting(ctx, round, entry);
  const policy = await submissionPolicy(ctx, round, teamId, actor.id, input);
  const source = policy.source ?? '';
  if (!source.trim()) throw badRequest('Source code is empty');
  if (Buffer.byteLength(source) > MAX_SOURCE_BYTES) throw badRequest('Source code exceeds 64 KB');
  if (!policy.languages.includes(input.language)) throw badRequest(`${LANGUAGES[input.language].label} is not allowed in this round`);
  if (input.kind === 'run' && !policy.execute) throw forbidden('Code execution is disabled for this round');
  const customInput = input.kind === 'run' && policy.customInput && input.customInput != null && input.customInput !== '' ? input.customInput : null;

  return ctx.sql.begin(async (tx) => {
    // Serialise per team to make rate limits exact under concurrent requests.
    await tx`select pg_advisory_xact_lock(hashtext(${'submit:' + teamId}))`;
    const [again] = await tx`select id from submissions where team_id = ${teamId} and idempotency_key = ${input.idempotencyKey}`;
    if (again) return { id: again.id, duplicate: true };
    if (input.kind === 'run') {
      const [{ n }] = await tx`select count(*)::int n from submissions where team_id = ${teamId} and kind = 'run' and submitted_at > ${new Date(ctx.clock.now().getTime() - 60_000)}`;
      if (n >= policy.maxRunsPerMinute) throw tooMany(`Run limit reached (${policy.maxRunsPerMinute} per minute). Try again shortly.`);
    } else {
      const [{ n }] = await tx`select count(*)::int n from submissions where team_id = ${teamId} and problem_id = ${problem.id} and kind = 'submit' and status <> 'invalidated'`;
      if (n >= policy.maxSubmits) throw tooMany(`Submission limit reached for this problem (${policy.maxSubmits}).`);
    }
    const now = ctx.clock.now();
    const status = policy.execute ? 'queued' : 'completed';
    const [sub] = await tx`
      insert into submissions (round_id, problem_id, problem_version_id, team_id, user_id, kind, language, source, source_sha256,
                               custom_input, idempotency_key, status, verdict, submitted_at, evaluated_at)
      values (${round.id}, ${problem.id}, ${problem.current_version_id}, ${teamId}, ${actor.id}, ${input.kind}, ${input.language},
              ${source}, ${sha256(source)}, ${customInput}, ${input.idempotencyKey}, ${status}, ${policy.execute ? null : 'manual'}, ${now},
              ${policy.execute ? null : now})
      returning id`;
    if (policy.execute) {
      await tx`insert into eval_jobs (submission_id, priority) values (${sub.id}, ${input.kind === 'submit' ? 4 : 5})`;
      await tx`select pg_notify('anvay_jobs', ${sub.id})`;
    }
    if (input.kind === 'submit') {
      await tx`update round_entries set status = case when status = 'eligible' or status = 'started' then 'submitted' else status end,
               submitted_at = coalesce(submitted_at, ${now}) where round_id = ${round.id} and team_id = ${teamId}`;
      await recomputeTeamRound(ctx, tx, round, teamId, 'submission received', actor.id);
    }
    await ctx.bus.publish(tx, `submission:${teamId}`);
    await ctx.bus.publish(tx, 'staff');
    return { id: sub.id as string, duplicate: false };
  });
}

/** Tests whose input and output a team may see. */
export const VISIBLE_KINDS = new Set(['sample', 'custom']);
const truncate = (s: string | null, n = 4000) => (s == null ? null : s.length > n ? s.slice(0, n) + '\n… (truncated)' : s);

/**
 * Participant-safe submission view. Hidden/edge tests never expose input, expected output,
 * program output or stderr; at most their verdict, when the round allows it.
 */
export async function participantSubmission(db: Db, id: string, teamId: string, revealHiddenVerdicts: boolean) {
  const [s] = await db`select * from submissions where id = ${id} and team_id = ${teamId}`;
  if (!s) throw notFound('Submission not found');
  const tests = await db`
    select st.*, tc.input, tc.expected_output from submission_tests st
    left join test_cases tc on tc.id = st.test_case_id where st.submission_id = ${id} order by st.seq`;
  const visible = tests.filter((t) => VISIBLE_KINDS.has(t.kind));
  const hidden = tests.filter((t) => !VISIBLE_KINDS.has(t.kind));
  return {
    ...submissionSummary(s),
    source: s.source,
    compileOutput: truncate(s.compile_output, 3000),
    tests: visible.map((t) => ({
      seq: t.seq,
      kind: t.kind,
      input: t.kind === 'custom' ? s.custom_input : t.input,
      expected: t.kind === 'custom' ? null : t.expected_output,
      stdout: truncate(t.stdout),
      stderr: truncate(t.stderr, 2000),
      verdict: t.verdict,
      passed: t.passed,
      timeMs: t.time_ms,
      memoryKb: t.memory_kb,
    })),
    hidden: {
      total: hidden.length,
      passed: hidden.filter((t) => t.passed).length,
      verdicts: revealHiddenVerdicts ? hidden.map((t) => ({ seq: t.seq, verdict: t.verdict, passed: t.passed })) : null,
    },
  };
}

export function submissionSummary(s: any) {
  return {
    id: s.id,
    problemId: s.problem_id,
    kind: s.kind,
    language: s.language,
    status: s.status,
    verdict: s.verdict,
    score: s.kind === 'submit' ? s.score : null,
    passed: s.passed_count,
    total: s.total_count,
    submittedAt: s.submitted_at,
    evaluatedAt: s.evaluated_at,
    invalidatedReason: s.invalidated_reason,
  };
}

export async function listTeamSubmissions(db: Db, roundId: string, teamId: string) {
  const rows = await db`select * from submissions where round_id = ${roundId} and team_id = ${teamId} order by submitted_at desc limit 200`;
  return rows.map(submissionSummary);
}

// ---------------------------------------------------------------------------
// Staff operations
// ---------------------------------------------------------------------------

export async function requeueSubmission(ctx: Ctx, actor: Actor, id: string, reason: string) {
  return ctx.sql.begin(async (tx) => {
    const [s] = await tx`select * from submissions where id = ${id} for update`;
    if (!s) throw notFound('Submission not found');
    if (s.status === 'invalidated' || s.status === 'cancelled') throw conflict('Submission was invalidated; it cannot be requeued');
    if (s.status === 'completed' && s.verdict === 'manual') throw conflict('Manually evaluated submission');
    await tx`delete from submission_tests where submission_id = ${id}`;
    await tx`update submissions set status = 'queued', verdict = null, score = null, passed_count = null, total_count = null, compile_output = null, evaluated_at = null where id = ${id}`;
    await tx`
      insert into eval_jobs (submission_id, priority) values (${id}, 3)
      on conflict (submission_id) do update set status = 'pending', attempts = 0, run_after = now(), locked_at = null, locked_by = null, last_error = null, updated_at = now()`;
    const round = await getRoundByIdSafe(tx, s.round_id);
    if (s.kind === 'submit') await recomputeTeamRound(ctx, tx, round, s.team_id, 'requeued', actor.id);
    await audit(tx, actor, 'submission.requeue', 'submission', id, { reason, previousStatus: s.status, previousVerdict: s.verdict });
    await tx`select pg_notify('anvay_jobs', ${id})`;
    await ctx.bus.publish(tx, 'staff');
    await ctx.bus.publish(tx, `submission:${s.team_id}`);
  });
}

export async function requeueFailed(ctx: Ctx, actor: Actor, roundKey?: string) {
  const rows = roundKey
    ? await ctx.sql`select s.id from submissions s join rounds r on r.id = s.round_id where s.status = 'infra_error' and r.key = ${roundKey}`
    : await ctx.sql`select id from submissions where status = 'infra_error'`;
  for (const r of rows) await requeueSubmission(ctx, actor, r.id, 'bulk requeue of infrastructure failures');
  return rows.length;
}

export async function invalidateSubmission(ctx: Ctx, actor: Actor, id: string, reason: string) {
  if (!reason || reason.trim().length < 5) throw badRequest('A reason is required');
  return ctx.sql.begin(async (tx) => {
    const [s] = await tx`update submissions set status = 'invalidated', invalidated_reason = ${reason} where id = ${id} and status <> 'invalidated' returning *`;
    if (!s) throw notFound('Submission not found or already invalidated');
    await tx`update eval_jobs set status = 'cancelled', updated_at = now() where submission_id = ${id} and status in ('pending','processing','failed')`;
    const round = await getRoundByIdSafe(tx, s.round_id);
    if (s.kind === 'submit') await recomputeTeamRound(ctx, tx, round, s.team_id, 'submission invalidated: ' + reason, actor.id);
    await audit(tx, actor, 'submission.invalidate', 'submission', id, { reason });
    await ctx.bus.publish(tx, `submission:${s.team_id}`);
  });
}

/**
 * Emergency manual evaluation, for when Judge0 cannot evaluate a submission in time. Records
 * an explicit organiser-assigned score; it is never presented as a Judge0 result.
 */
export async function manualVerdict(ctx: Ctx, actor: Actor, id: string, score: number, reason: string) {
  if (!reason || reason.trim().length < 10) throw badRequest('Explain the manual evaluation (at least 10 characters)');
  return ctx.sql.begin(async (tx) => {
    const [s] = await tx`select s.*, pv.max_score from submissions s join problem_versions pv on pv.id = s.problem_version_id where s.id = ${id} for update`;
    if (!s) throw notFound('Submission not found');
    if (s.kind !== 'submit') throw badRequest('Only final submissions can be manually evaluated');
    if (!(score >= 0 && score <= Number(s.max_score))) throw badRequest(`Score must be between 0 and ${s.max_score}`);
    await tx`update submissions set status = 'completed', verdict = 'manual', score = ${score}, manual_override = true, evaluated_at = now() where id = ${id}`;
    await tx`update eval_jobs set status = 'cancelled', updated_at = now() where submission_id = ${id} and status <> 'done'`;
    const round = await getRoundByIdSafe(tx, s.round_id);
    await recomputeTeamRound(ctx, tx, round, s.team_id, 'manual evaluation: ' + reason, actor.id);
    await audit(tx, actor, 'submission.manual_verdict', 'submission', id, { score, reason, previousStatus: s.status, previousVerdict: s.verdict });
    await ctx.bus.publish(tx, `submission:${s.team_id}`);
  });
}

async function getRoundByIdSafe(db: Db, id: string) {
  const [r] = await db`select key from rounds where id = ${id}`;
  return getRound(db, r.key);
}

// ---------------------------------------------------------------------------
// Drafts (autosave)
// ---------------------------------------------------------------------------

export async function saveDraft(ctx: Ctx, teamId: string, userId: string, roundKey: string, problemId: string, language: string, source: string) {
  if (!isLanguageKey(language)) throw badRequest('Unsupported language');
  if (Buffer.byteLength(source) > MAX_SOURCE_BYTES) throw badRequest('Source code exceeds 64 KB');
  const { round, entry } = await requireParticipantAccess(ctx.sql, roundKey, teamId);
  if (round.kind === 'relay') throw badRequest('Relay code is saved through the relay workspace');
  assertAccepting(ctx, round, entry);
  const [p] = await ctx.sql`select 1 from problems where id = ${problemId} and round_id = ${round.id}`;
  if (!p) throw notFound('Problem not found');
  const now = ctx.clock.now();
  await ctx.sql`
    insert into code_drafts (round_id, team_id, problem_id, language, source, updated_at, updated_by)
    values (${round.id}, ${teamId}, ${problemId}, ${language}, ${source}, ${now}, ${userId})
    on conflict (round_id, team_id, problem_id, language) do update set source = excluded.source, updated_at = excluded.updated_at, updated_by = excluded.updated_by`;
  return { savedAt: now.toISOString() };
}
