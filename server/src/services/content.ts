import { z } from 'zod';
import type { Ctx } from '../context.js';
import type { Db } from '../lib/db.js';
import { audit, type Actor } from '../lib/audit.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { LANGUAGE_KEYS } from '../domain/languages.js';
import { getRound, requireParticipantAccess, roundPublicView } from './rounds.js';
import { listTeamSubmissions } from './submissions.js';

// ---------------------------------------------------------------------------
// Questions
// ---------------------------------------------------------------------------

export const questionSchema = z
  .object({
    type: z.enum(['single', 'multiple']),
    category: z.string().trim().max(40).default('General'),
    prompt: z.string().trim().min(3).max(2000),
    code: z.string().max(4000).nullish(),
    codeLanguage: z.string().max(20).nullish(),
    options: z.array(z.string().trim().min(1).max(400)).min(2).max(8),
    correct: z.array(z.number().int().min(0)).min(1),
    marks: z.number().min(0).max(100).default(4),
    negativeMarks: z.number().min(0).max(100).default(1),
    explanation: z.string().max(2000).nullish(),
    /** Rapid fire: seconds allowed for this question. */
    timeLimitSec: z.number().int().min(5).max(600).default(20),
    active: z.boolean().default(true),
  })
  .refine((q) => q.correct.every((c) => c < q.options.length), { message: 'Correct option index out of range' })
  .refine((q) => q.type === 'multiple' || q.correct.length === 1, { message: 'Single-correct questions need exactly one answer' })
  .refine((q) => new Set(q.correct).size === q.correct.length, { message: 'Duplicate correct options' });

export type QuestionInput = z.infer<typeof questionSchema>;

function assertEditable(status: string) {
  if (!['draft', 'scheduled', 'ready'].includes(status)) throw conflict('Questions and problems are locked once a round has started');
}

export async function upsertQuestion(ctx: Ctx, actor: Actor, roundKey: string, input: QuestionInput, id?: string) {
  return ctx.sql.begin(async (tx) => {
    const round = await getRound(tx, roundKey, true);
    if (round.kind !== 'quiz') throw badRequest('Not a quiz round');
    assertEditable(round.status);
    let row;
    if (id) {
      [row] = await tx`
        update questions set type = ${input.type}, category = ${input.category}, prompt = ${input.prompt}, code = ${input.code ?? null},
          code_language = ${input.codeLanguage ?? null}, options = ${tx.json(input.options)}, correct = ${tx.json(input.correct)},
          marks = ${input.marks}, negative_marks = ${input.negativeMarks}, explanation = ${input.explanation ?? null}, active = ${input.active},
          time_limit_sec = ${input.timeLimitSec}
        where id = ${id} and round_id = ${round.id} returning id`;
      if (!row) throw notFound('Question not found');
    } else {
      const [{ seq }] = await tx`select coalesce(max(seq), 0) + 1 seq from questions where round_id = ${round.id}`;
      [row] = await tx`
        insert into questions (round_id, seq, type, category, prompt, code, code_language, options, correct, marks, negative_marks, explanation, active, time_limit_sec)
        values (${round.id}, ${seq}, ${input.type}, ${input.category}, ${input.prompt}, ${input.code ?? null}, ${input.codeLanguage ?? null},
                ${tx.json(input.options)}, ${tx.json(input.correct)}, ${input.marks}, ${input.negativeMarks}, ${input.explanation ?? null}, ${input.active}, ${input.timeLimitSec})
        returning id`;
    }
    await audit(tx, actor, id ? 'question.update' : 'question.create', 'question', row.id, { round: roundKey });
    return row.id as string;
  });
}

export async function deleteQuestion(ctx: Ctx, actor: Actor, roundKey: string, id: string) {
  return ctx.sql.begin(async (tx) => {
    const round = await getRound(tx, roundKey, true);
    assertEditable(round.status);
    const res = await tx`delete from questions where id = ${id} and round_id = ${round.id} returning id`;
    if (!res.length) throw notFound('Question not found');
    await audit(tx, actor, 'question.delete', 'question', id, { round: roundKey });
  });
}

/** Import questions from JSON. Validates everything before writing anything. */
export async function importQuestions(ctx: Ctx, actor: Actor, roundKey: string, items: unknown[], replace: boolean) {
  const parsed: QuestionInput[] = [];
  items.forEach((it, i) => {
    const r = questionSchema.safeParse(it);
    if (!r.success) throw badRequest(`Question ${i + 1}: ${r.error.issues.map((x) => x.message).join('; ')}`);
    parsed.push(r.data);
  });
  return ctx.sql.begin(async (tx) => {
    const round = await getRound(tx, roundKey, true);
    if (round.kind !== 'quiz') throw badRequest('Not a quiz round');
    assertEditable(round.status);
    if (replace) await tx`delete from questions where round_id = ${round.id}`;
    const [{ seq }] = await tx`select coalesce(max(seq), 0) seq from questions where round_id = ${round.id}`;
    let s = Number(seq);
    for (const q of parsed) {
      s++;
      await tx`
        insert into questions (round_id, seq, type, category, prompt, code, code_language, options, correct, marks, negative_marks, explanation, active, time_limit_sec)
        values (${round.id}, ${s}, ${q.type}, ${q.category}, ${q.prompt}, ${q.code ?? null}, ${q.codeLanguage ?? null},
                ${tx.json(q.options)}, ${tx.json(q.correct)}, ${q.marks}, ${q.negativeMarks}, ${q.explanation ?? null}, ${q.active}, ${q.timeLimitSec})`;
    }
    await audit(tx, actor, 'question.import', 'round', roundKey, { count: parsed.length, replace });
    return parsed.length;
  });
}

// ---------------------------------------------------------------------------
// Problems & versions
// ---------------------------------------------------------------------------

const codeMap = z.record(z.string(), z.string().max(64 * 1024)).refine((m) => Object.keys(m).every((k) => (LANGUAGE_KEYS as string[]).includes(k)), { message: 'Unknown language key' });

export const problemVersionSchema = z.object({
  statement: z.string().trim().min(10).max(20000),
  inputSpec: z.string().max(4000).default(''),
  outputSpec: z.string().max(4000).default(''),
  constraints: z.string().max(4000).default(''),
  starterCode: codeMap.default({}),
  referenceSolution: codeMap.default({}),
  bugNotes: z.string().max(4000).nullish(),
  timeLimitMs: z.number().int().min(100).max(15000).default(2000),
  memoryLimitKb: z.number().int().min(16384).max(512000).default(262144),
  compareMode: z.enum(['exact', 'trim_lines', 'tokens', 'float']).default('trim_lines'),
  floatTolerance: z.number().min(0).max(1).default(1e-6),
  maxScore: z.number().min(0).max(1000).default(100),
  scoring: z.enum(['weighted', 'all_or_nothing']).default('weighted'),
  tests: z
    .array(
      z.object({
        kind: z.enum(['sample', 'hidden', 'edge']),
        input: z.string().max(256 * 1024),
        expectedOutput: z.string().max(256 * 1024),
        weight: z.number().min(0).max(100).default(1),
        explanation: z.string().max(2000).nullish(),
      }),
    )
    .min(1),
});
export type ProblemVersionInput = z.infer<typeof problemVersionSchema>;

export async function createProblem(ctx: Ctx, actor: Actor, roundKey: string, input: { slug: string; title: string; version: ProblemVersionInput }) {
  if (!/^[a-z0-9-]{2,40}$/.test(input.slug)) throw badRequest('Slug must be 2–40 lowercase letters, digits or dashes');
  return ctx.sql.begin(async (tx) => {
    const round = await getRound(tx, roundKey, true);
    if (!['code', 'blind', 'relay', 'sprint'].includes(round.kind)) throw badRequest('This round does not use coding problems');
    assertEditable(round.status);
    const [{ seq }] = await tx`select coalesce(max(seq), 0) + 1 seq from problems where round_id = ${round.id}`;
    const [p] = await tx`insert into problems (round_id, slug, title, seq) values (${round.id}, ${input.slug}, ${input.title.trim()}, ${seq}) returning id`;
    await insertVersion(tx, p.id, 1, input.version, actor.id);
    await audit(tx, actor, 'problem.create', 'problem', p.id, { round: roundKey, slug: input.slug });
    return p.id as string;
  });
}

async function insertVersion(tx: Db, problemId: string, version: number, v: ProblemVersionInput, actorId: string | null) {
  if (!v.tests.some((t) => t.kind === 'sample')) throw badRequest('Add at least one public sample test');
  const [pv] = await tx`
    insert into problem_versions (problem_id, version, statement, input_spec, output_spec, constraints, starter_code, reference_solution, bug_notes,
      time_limit_ms, memory_limit_kb, compare_mode, float_tolerance, max_score, scoring, created_by)
    values (${problemId}, ${version}, ${v.statement}, ${v.inputSpec}, ${v.outputSpec}, ${v.constraints}, ${tx.json(v.starterCode)}, ${tx.json(v.referenceSolution)},
      ${v.bugNotes ?? null}, ${v.timeLimitMs}, ${v.memoryLimitKb}, ${v.compareMode}, ${v.floatTolerance}, ${v.maxScore}, ${v.scoring}, ${actorId})
    returning id`;
  let seq = 0;
  for (const t of v.tests) {
    await tx`insert into test_cases (problem_version_id, seq, kind, input, expected_output, weight, explanation)
             values (${pv.id}, ${seq++}, ${t.kind}, ${t.input}, ${t.expectedOutput}, ${t.weight}, ${t.explanation ?? null})`;
  }
  await tx`update problems set current_version_id = ${pv.id} where id = ${problemId}`;
  return pv.id as string;
}

/** Versions are immutable: edits create a new version; submissions keep the version they were judged against. */
export async function addProblemVersion(ctx: Ctx, actor: Actor, problemId: string, v: ProblemVersionInput, reason: string) {
  return ctx.sql.begin(async (tx) => {
    const [p] = await tx`select p.*, r.status, r.key from problems p join rounds r on r.id = p.round_id where p.id = ${problemId} for update`;
    if (!p) throw notFound('Problem not found');
    if (!['draft', 'scheduled', 'ready'].includes(p.status) && (!reason || reason.trim().length < 10)) {
      throw badRequest('Changing a problem after the round started requires a reason (at least 10 characters)');
    }
    const [{ v: next }] = await tx`select coalesce(max(version), 0) + 1 v from problem_versions where problem_id = ${problemId}`;
    const id = await insertVersion(tx, problemId, next, v, actor.id);
    await audit(tx, actor, 'problem.version', 'problem', problemId, { version: next, reason, roundStatus: p.status });
    return { id, version: next };
  });
}

export async function setProblemActive(ctx: Ctx, actor: Actor, problemId: string, active: boolean, title?: string) {
  const [p] = await ctx.sql`select p.*, r.status from problems p join rounds r on r.id = p.round_id where p.id = ${problemId}`;
  if (!p) throw notFound('Problem not found');
  assertEditable(p.status);
  await ctx.sql`update problems set active = ${active}, title = ${title?.trim() || p.title} where id = ${problemId}`;
  await audit(ctx.sql, actor, 'problem.update', 'problem', problemId, { active, title });
}

export async function adminProblem(db: Db, problemId: string) {
  const [p] = await db`select * from problems where id = ${problemId}`;
  if (!p) throw notFound('Problem not found');
  const versions = await db`select id, version, created_at from problem_versions where problem_id = ${problemId} order by version desc`;
  const [cur] = await db`select * from problem_versions where id = ${p.current_version_id}`;
  const tests = cur ? await db`select * from test_cases where problem_version_id = ${cur.id} order by seq` : [];
  return {
    id: p.id,
    slug: p.slug,
    title: p.title,
    active: p.active,
    versions,
    current: cur && {
      id: cur.id,
      version: cur.version,
      statement: cur.statement,
      inputSpec: cur.input_spec,
      outputSpec: cur.output_spec,
      constraints: cur.constraints,
      starterCode: cur.starter_code,
      referenceSolution: cur.reference_solution,
      bugNotes: cur.bug_notes,
      timeLimitMs: cur.time_limit_ms,
      memoryLimitKb: cur.memory_limit_kb,
      compareMode: cur.compare_mode,
      floatTolerance: cur.float_tolerance,
      maxScore: cur.max_score,
      scoring: cur.scoring,
      tests: tests.map((t) => ({ id: t.id, seq: t.seq, kind: t.kind, input: t.input, expectedOutput: t.expected_output, weight: t.weight, explanation: t.explanation })),
    },
  };
}

export async function adminProblemList(db: Db, roundKey: string) {
  const round = await getRound(db, roundKey);
  return db`
    select p.id, p.slug, p.title, p.seq, p.active, pv.version, pv.max_score,
      (select count(*)::int from test_cases t where t.problem_version_id = pv.id) tests,
      (select count(*)::int from test_cases t where t.problem_version_id = pv.id and t.kind <> 'sample') hidden_tests
    from problems p left join problem_versions pv on pv.id = p.current_version_id where p.round_id = ${round.id} order by p.seq`;
}

/**
 * Participant problem set for code / sprint rounds. Hidden tests, reference solutions and bug
 * notes are never included.
 */
export async function participantProblems(ctx: Ctx, roundKey: string, teamId: string) {
  const { round, entry } = await requireParticipantAccess(ctx.sql, roundKey, teamId);
  if (!['code', 'sprint'].includes(round.kind)) throw badRequest('Not a coding round');
  if (entry.status === 'eligible' && round.status === 'live') {
    await ctx.sql`update round_entries set status = 'started', started_at = coalesce(started_at, ${ctx.clock.now()}) where round_id = ${round.id} and team_id = ${teamId} and status = 'eligible'`;
  }
  const problems = await ctx.sql`
    select p.id, p.slug, p.title, p.seq, pv.statement, pv.input_spec, pv.output_spec, pv.constraints, pv.starter_code,
           pv.time_limit_ms, pv.memory_limit_kb, pv.max_score, pv.version, pv.id version_id
    from problems p join problem_versions pv on pv.id = p.current_version_id
    where p.round_id = ${round.id} and p.active order by p.seq`;
  const samples = await ctx.sql`
    select problem_version_id, seq, input, expected_output, explanation from test_cases
    where kind = 'sample' and problem_version_id in ${ctx.sql(problems.map((p) => p.version_id).concat(['00000000-0000-0000-0000-000000000000']))} order by seq`;
  const drafts = await ctx.sql`select problem_id, language, source, updated_at from code_drafts where round_id = ${round.id} and team_id = ${teamId}`;
  const scores = await ctx.sql`select component, points, pending from round_scores where round_id = ${round.id} and team_id = ${teamId}`;
  const c = round.config;
  const languages = (c.languages as string[]) ?? [];
  const starterFor = (sc: Record<string, string>) => Object.fromEntries(languages.filter((l) => sc[l] != null).map((l) => [l, sc[l]!]));
  return {
    round: roundPublicView(round, ctx.clock.now(), entry.extraSec),
    settings: {
      languages,
      customInput: round.kind === 'code' ? c.customInput : c.execution,
      execution: round.kind === 'code' ? true : c.execution && c.evaluation === 'judge',
      autocomplete: round.kind === 'code' ? c.autocomplete : false,
      syntaxHighlighting: round.kind === 'code' ? c.syntaxHighlighting : !c.plainEditor,
      allowPaste: round.kind === 'code' ? c.allowPaste : true,
      maxSubmissions: round.kind === 'code' ? c.maxSubmissionsPerProblem : 25,
      scoringPolicy: round.kind === 'code' ? c.scoringPolicy : 'best',
      penalty: round.kind === 'code' ? c.wrongSubmissionPenalty : 0,
    },
    problems: problems.map((p) => ({
      id: p.id,
      slug: p.slug,
      title: p.title,
      statement: p.statement,
      inputSpec: p.input_spec,
      outputSpec: p.output_spec,
      constraints: p.constraints,
      timeLimitMs: p.time_limit_ms,
      memoryLimitKb: p.memory_limit_kb,
      maxScore: p.max_score,
      version: p.version,
      starterCode: starterFor(p.starter_code ?? {}),
      samples: samples.filter((s) => s.problem_version_id === p.version_id).map((s) => ({ input: s.input, output: s.expected_output, explanation: s.explanation })),
      drafts: Object.fromEntries(drafts.filter((d) => d.problem_id === p.id).map((d) => [d.language, { source: d.source, updatedAt: d.updated_at }])),
      score: round.status === 'published' || round.kind === 'code' ? scores.find((s) => s.component === p.slug) ?? null : null,
    })),
    submissions: await listTeamSubmissions(ctx.sql, round.id, teamId),
  };
}
