import { z } from 'zod';
import { LANGUAGE_KEYS } from './languages.js';

const lang = z.enum(LANGUAGE_KEYS as [string, ...string[]]);

/**
 * Competition-wide configuration. Defaults follow the proposal where it is explicit and are
 * otherwise *demonstration defaults* that organisers must review and confirm before going live.
 */
export const competitionConfigSchema = z.object({
  eventName: z.string().default('ANVAY'),
  tagline: z.string().default('Ignite the impossible'),
  organiser: z.string().default('Technospark Club, Department of Information Technology, PCCOER, Ravet'),
  eventDate: z.string().default(''),
  venue: z.string().default('Department of Information Technology, PCCOER, Ravet'),
  hostCollegeName: z.string().default('PCCOER, Ravet'),
  registrationOpen: z.boolean().default(true),
  capacity: z.number().int().min(1).max(500).default(15),
  teamSize: z.object({ min: z.number().int().min(1).default(2), max: z.number().int().max(6).default(4) }).default({ min: 2, max: 4 }),
  fees: z.object({ host: z.number().int().min(0).default(50), external: z.number().int().min(0).default(100) }).default({ host: 50, external: 100 }),
  prizes: z
    .array(z.object({ place: z.number().int().min(1), label: z.string(), amount: z.number().int().min(0) }))
    .default([
      { place: 1, label: 'Winner', amount: 7000 },
      { place: 2, label: 'First runner-up', amount: 5000 },
      { place: 3, label: 'Second runner-up', amount: 3000 },
    ]),
  qualification: z
    .object({
      /** none: everyone plays every round. after_round3: top N after Round 3 progress to Rounds 4 and 5. */
      method: z.preprocess((v) => (v === 'qualifier_quiz' ? 'none' : v), z.enum(['none', 'after_round3'])).default('none'),
      advanceTopN: z.number().int().min(1).default(15),
    })
    .default({ method: 'none', advanceTopN: 15 }),
  leaderboard: z
    .object({
      /** What participants see: nothing, or only rounds whose results organisers published. */
      participantVisibility: z.enum(['hidden', 'published_rounds']).default('published_rounds'),
      /** Public, unauthenticated spectator / projector access. */
      spectatorEnabled: z.boolean().default(true),
    })
    .default({ participantVisibility: 'published_rounds', spectatorEnabled: true }),
  ranking: z
    .object({
      /**
       * Ordered tie-break criteria applied after total score. Empty = ties stay tied until
       * organisers resolve them (Algorithm Sprint). Options:
       *  - round:<key>       higher score in that round wins
       *  - tiebreak_round    higher Algorithm Sprint score wins (always considered if the round has scores)
       */
      tieBreakers: z.array(z.string()).default(['tiebreak_round']),
    })
    .default({ tieBreakers: ['tiebreak_round'] }),
  sessions: z.object({ singleDevice: z.boolean().default(false) }).default({ singleDevice: false }),
  judge: z
    .object({
      /** Explicit app-language -> Judge0 language id overrides. Empty = use discovery. */
      languageIds: z.record(z.string(), z.number().int()).default({}),
    })
    .default({ languageIds: {} }),
});

export type CompetitionConfig = z.infer<typeof competitionConfigSchema>;

export function parseCompetitionConfig(raw: unknown): CompetitionConfig {
  return competitionConfigSchema.parse(raw ?? {});
}

// ---------------------------------------------------------------------------
// Round configuration by kind
// ---------------------------------------------------------------------------

export const rubricSchema = z
  .array(z.object({ key: z.string().min(1), label: z.string().min(1), max: z.number().min(0) }))
  .min(1);

export const quizConfigSchema = z.object({
  /**
   * exam: one timer for the round, free navigation, submit at the end.
   * live: the Round 1 format. Everyone gets the same question at once and the admin hosts;
   * up to 1000 points for a fast correct answer.
   * rapid: self-paced, from the original app: one question at a time with its own timer,
   * speed-weighted points and streak bonuses; the answer is revealed once it is locked.
   */
  mode: z.enum(['exam', 'rapid', 'live']).default('exam'),
  /** rapid: bonus per consecutive correct answer, as a percentage of the question's points. */
  streakBonusPct: z.number().min(0).max(100).default(5),
  /** rapid: show the correct options and explanation after each locked answer. */
  revealAfterAnswer: z.boolean().default(true),
  negativeMarking: z.boolean().default(false),
  /** none: any wrong/missing option = 0. proportional: fraction of correct options picked, zero if any wrong option picked. */
  multiPartial: z.enum(['none', 'proportional']).default('none'),
  shuffleQuestions: z.boolean().default(false),
  allowReview: z.boolean().default(true),
  showScoreAfterSubmit: z.boolean().default(false),
});

export const codeConfigSchema = z.object({
  languages: z.array(lang).min(1).default(['python', 'cpp', 'c', 'java']),
  scoringPolicy: z.enum(['best', 'latest']).default('best'),
  /** Points deducted per non-accepted submission before the scoring submission (0 = off). */
  wrongSubmissionPenalty: z.number().min(0).default(0),
  maxSubmissionsPerProblem: z.number().int().min(1).default(25),
  maxRunsPerMinute: z.number().int().min(1).default(8),
  customInput: z.boolean().default(true),
  autocomplete: z.boolean().default(false),
  syntaxHighlighting: z.boolean().default(true),
  allowPaste: z.boolean().default(true),
  /** Show per-test verdicts for hidden tests (never their data). */
  revealHiddenVerdicts: z.boolean().default(false),
});

export const blindConfigSchema = z.object({
  mode: z.enum(['typed', 'handwritten']).default('typed'),
  execution: z.boolean().default(false),
  syntaxHighlighting: z.boolean().default(false),
  autocomplete: z.boolean().default(false),
  languages: z.array(lang).min(1).default(['java', 'c', 'cpp', 'python']),
  drawMethod: z.enum(['physical', 'digital']).default('physical'),
  /** Digital draws must be explicitly approved by organisers. */
  digitalDrawApproved: z.boolean().default(false),
  /** rubric: evaluators mark; judge: Judge0 score only; judge_plus_rubric: both added. */
  scoring: z.enum(['rubric', 'judge', 'judge_plus_rubric']).default('rubric'),
  rubric: rubricSchema.default([
    { key: 'correctness', label: 'Correct output / logic', max: 10 },
    { key: 'syntax', label: 'Syntax accuracy', max: 6 },
    { key: 'structure', label: 'Structure and readability', max: 4 },
  ]),
});

export const manualConfigSchema = z.object({
  /** Pen-and-paper rounds: the most marks a team can get (one total per team is entered). */
  maxMarks: z.number().min(1).max(1000).default(20),
  /** 'total': one mark per team (the marks table). 'rubric': per-listing rubric marks. */
  entry: z.enum(['total', 'rubric']).default('total'),
  rubric: rubricSchema.default([
    { key: 'logic', label: 'Logical correctness', max: 8 },
    { key: 'sequence', label: 'Sequence of operations', max: 5 },
    { key: 'conditions', label: 'Handling of relevant conditions', max: 3 },
    { key: 'completeness', label: 'Completeness', max: 2 },
    { key: 'clarity', label: 'Clarity', max: 2 },
  ]),
  /** How multiple finalised evaluations for one team are combined. */
  aggregate: z.enum(['average', 'max', 'single']).default('average'),
  listings: z
    .array(z.object({ key: z.string(), title: z.string(), language: z.string(), code: z.string() }))
    .default([]),
});

export const relayConfigSchema = z.object({
  brainstormSec: z.number().int().min(0).default(600),
  relaySec: z.number().int().min(60).default(1200),
  integrationSec: z.number().int().min(0).default(600),
  slots: z.number().int().min(1).max(12).default(4),
  handoff: z.enum(['auto', 'manual']).default('auto'),
  languages: z.array(lang).min(1).default(['python', 'cpp', 'c', 'java']),
  leaseSec: z.number().int().min(10).max(300).default(45),
  scoringPolicy: z.enum(['best', 'latest']).default('latest'),
  maxRunsPerMinute: z.number().int().min(1).default(8),
});

export const sprintConfigSchema = z.object({
  languages: z.array(lang).min(1).default(['python', 'cpp', 'c', 'java']),
  execution: z.boolean().default(true),
  evaluation: z.enum(['judge', 'manual']).default('judge'),
  plainEditor: z.boolean().default(true),
  /** Resolution among sprint participants with equal sprint score. */
  winnerRule: z.enum(['score_then_earliest_accept', 'score_only']).default('score_then_earliest_accept'),
  rubric: rubricSchema.default([{ key: 'solution', label: 'Solution quality', max: 10 }]),
  maxRunsPerMinute: z.number().int().min(1).default(8),
});

export type QuizConfig = z.infer<typeof quizConfigSchema>;
export type CodeConfig = z.infer<typeof codeConfigSchema>;
export type BlindConfig = z.infer<typeof blindConfigSchema>;
export type ManualConfig = z.infer<typeof manualConfigSchema>;
export type RelayConfig = z.infer<typeof relayConfigSchema>;
export type SprintConfig = z.infer<typeof sprintConfigSchema>;

export type RoundKind = 'quiz' | 'code' | 'blind' | 'manual' | 'relay' | 'sprint';

/** Common config present on every round. */
export const roundCommonSchema = z.object({
  weight: z.number().min(0).default(1),
  /** all / qualified: every verified team; advanced: top N after Round 3 when that is on; selected: chosen teams only (tie-break). */
  eligibility: z.enum(['all', 'qualified', 'advanced', 'selected']).default('qualified'),
  briefing: z.string().default(''),
  confirmed: z.boolean().default(false),
});

const byKind = {
  quiz: quizConfigSchema,
  code: codeConfigSchema,
  blind: blindConfigSchema,
  manual: manualConfigSchema,
  relay: relayConfigSchema,
  sprint: sprintConfigSchema,
} as const;

export function parseRoundConfig(kind: RoundKind, raw: unknown) {
  const common = roundCommonSchema.parse(raw ?? {});
  const specific = (byKind[kind] as z.ZodTypeAny).parse(raw ?? {}) as Record<string, unknown>;
  return { ...common, ...specific } as z.infer<typeof roundCommonSchema> & Record<string, any>;
}

