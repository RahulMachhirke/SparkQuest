import type { Db } from '../lib/db.js';

/** Tables exported in dependency order. Sessions are excluded; password hashes are stripped. */
export const SNAPSHOT_TABLES = [
  'competition', 'teams', 'users', 'rounds', 'round_entries', 'questions', 'quiz_answers', 'quiz_results', 'quiz_live',
  'problems', 'problem_versions', 'test_cases', 'code_drafts', 'submissions', 'submission_tests', 'eval_jobs',
  'blind_assignments', 'manual_evaluations', 'manual_evaluation_history', 'evaluator_assignments',
  'relay_sessions', 'relay_revisions', 'round_scores', 'score_adjustments', 'score_ledger', 'tie_resolutions',
  'announcements', 'incidents', 'audit_events',
] as const;

export async function exportSnapshot(db: Db) {
  const out: Record<string, unknown[]> = {};
  for (const t of SNAPSHOT_TABLES) {
    const rows = await db.unsafe(`select * from ${t}`);
    out[t] = t === 'users' ? rows.map(({ password_hash, ...rest }: any) => ({ ...rest, has_password: !!password_hash })) : [...rows];
  }
  return { format: 'anvay-snapshot', version: 1, exportedAt: new Date().toISOString(), tables: out };
}
