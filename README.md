# ANVAY — competition platform

ANVAY (अन्वय, "Ignite the impossible") is a team programming contest run by the Technospark Club,
Department of Information Technology, PCCOER Ravet. This repository is the platform that runs it:
registration, round control, a Judge0 evaluation pipeline, scoring and the leaderboard.

**Status:** checkpoint 1 — the core engine and Round 2 (Bug Hunt) work end to end. Other rounds have
backend support but no participant UI yet. See [docs/PROGRESS.md](docs/PROGRESS.md).

## Quick start (local)

Needs Node 22+ and Docker.

```bash
cp .env.example .env            # then set SESSION_SECRET
docker compose up -d            # Postgres on localhost:54329
npm install
npm run seed:demo -- --reset    # schema + demo content + 15 demo teams + staff accounts
npm run dev                     # API :8080, worker, web :5173
```

Open http://localhost:5173. Demo password for every account: `anvay-demo-2026`.

| Role | Username |
| --- | --- |
| Admin | `admin` |
| Organiser | `organiser` |
| Evaluator | `evaluator` |
| Participants | `anv001-1` … `anv015-4` (team number, member number) |

`JUDGE0_MODE=mock` simulates verdicts so the flow can be tested without Judge0. Every participant and
organiser screen says so while it is on. Production refuses to start in mock mode.

## Trying Round 2

1. Sign in as `organiser`. Settings → **Confirm settings**.
2. Rounds → Bug Hunt → **Save and confirm** → **Mark ready** → **Start round**.
3. In another browser profile, sign in as `anv001-1` → **Enter round**.
4. Run and submit the buggy code (wrong answer), fix it, submit again.
   In mock mode only the exact reference fix is accepted (see the problem page under Rounds).
5. Watch Submissions and Leaderboard on the organiser side.

Reset everything with `npm run seed:demo -- --reset` (local databases only).

## Tests

```bash
npm test                 # unit + integration + reference-solution checks (needs Postgres; python3, gcc, g++, javac for the reference checks)
npm run test:e2e         # Playwright, against the running dev stack; reset the DB first
```
