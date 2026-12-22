// Runs tests/judge against Docker. Separate from `npm test`, which must work without Docker images.
import { spawnSync } from 'node:child_process';
const r = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', 'tests/judge'], { stdio: 'inherit', env: { ...process.env, JUDGE_RUNNER_TEST: '1' } });
process.exit(r.status ?? 1);
