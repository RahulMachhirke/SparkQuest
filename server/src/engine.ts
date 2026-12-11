import type { Ctx } from './context.js';
import { migrate } from './lib/migrate.js';
import { ensureDefaultRounds, setRoundHooks } from './services/rounds.js';
import { finaliseAllOnEnd } from './services/quiz.js';
import { finaliseRelayOnEnd } from './services/relay.js';
import { recomputeTeamRound } from './services/scores.js';

let installed = false;

/** Wire round lifecycle hooks (quiz auto-finalisation, relay final submissions). */
export function installEngine() {
  if (installed) return;
  installed = true;
  setRoundHooks({
    onEnded: async (ctx, tx, round, actor) => {
      if (round.kind === 'quiz') {
        const n = await finaliseAllOnEnd(ctx, tx, round, actor);
        if (n) ctx.log.info({ round: round.key, finalised: n }, 'quiz attempts finalised at round end');
      }
      if (round.kind === 'relay') await finaliseRelayOnEnd(ctx, tx, round, actor);
      // Every entered team gets explicit (possibly zero) score rows, so the board is complete.
      const entries = await tx`select team_id from round_entries where round_id = ${round.id}`;
      for (const e of entries) await recomputeTeamRound(ctx, tx, round, e.team_id, 'round ended', actor.id);
    },
  });
}

export async function bootstrap(ctx: Ctx) {
  installEngine();
  const applied = await migrate(ctx.sql, (m) => ctx.log.info(m));
  await ensureDefaultRounds(ctx.sql);
  return applied;
}
