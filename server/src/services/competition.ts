import type { Db } from '../lib/db.js';
import { parseCompetitionConfig, type CompetitionConfig } from '../domain/config.js';

export interface CompetitionRow {
  config: CompetitionConfig;
  configConfirmedAt: Date | null;
  leaderboardFrozenAt: Date | null;
  leaderboardSnapshot: any;
  finalResultsPublishedAt: Date | null;
}

export async function getCompetition(db: Db): Promise<CompetitionRow> {
  const [row] = await db`select * from competition where id = 1`;
  if (!row) throw new Error('competition row missing; run migrations');
  return {
    config: parseCompetitionConfig(row.config),
    configConfirmedAt: row.config_confirmed_at,
    leaderboardFrozenAt: row.leaderboard_frozen_at,
    leaderboardSnapshot: row.leaderboard_snapshot,
    finalResultsPublishedAt: row.final_results_published_at,
  };
}

export async function getConfig(db: Db): Promise<CompetitionConfig> {
  return (await getCompetition(db)).config;
}
