# HANDOFF — read this first

This file is for the next engineer or AI agent working on ANVAY. It records:

- what has been built
- why it was built that way
- what is left to do
- the rules that must not be broken

Branch: `arya`. Last updated: 2026-12-11.

---

## 1. What ANVAY is

ANVAY (अन्वय, "IGNITE THE IMPOSSIBLE") is a team programming competition. It is run by the
Technospark Club, Department of IT, PCCOER Ravet.

| Item | Value |
| --- | --- |
| Team size | 2–4 members |
| Capacity | 15 teams |
| Entry fee | ₹50 host college (PCCOER), ₹100 external |
| Prizes | ₹7000 / ₹5000 / ₹3000 |
| Lifecycle | registration → verification → rounds (optional top-N advancement after Round 3, confirmed by an admin) → tie-breaker → score verification → results |

The rounds are:

| Key | Round | Format | How it is scored |
| --- | --- | --- | --- |
| `r1` | Rapid Fire | Timed quiz | Automatic, against the answer key |
| `r2` | Bug Hunt | Fix buggy code (Python, C++, C, Java) | Judge0 against hidden tests. **Highest priority.** |
| `r3` | Blind Coding | Write code without seeing the output | Judge0. Switched off until decided. |
| `r4` | Reverse Logic | Pen and paper | Faculty mark the papers; an admin types each team's total. **No AI grading.** |
| `r5` | Relay | Members hand off one problem in 10 / 20 / 10 minute legs | Judge0. Switched off until decided. |
| `tiebreak` | Algorithm Sprint | Short coding problem | Judge0. Used only to break ties. |

The original brief also asks for:

- a public leaderboard
- an organiser console
- role-based access
- a set of documents
- Playwright screenshots
- a simulation with 15 teams

---

## 2. Current state

### Done and tested

**Engine** (`server/src`)

- **Stack:** Fastify 5, postgres.js and zod 4.
- **Auth:** our own session auth with scrypt passwords and HMAC'd tokens in the httpOnly cookie
  `anvay_sid`. Every write needs the CSRF header `x-anvay-csrf: 1` and an Origin check. Login is
  rate-limited.
- **Roles:** `admin` (runs the event) and `participant` (one login per team). Organiser and evaluator were removed on 2026-12-12 (migration 004).
- **Round lifecycle:** draft → scheduled → ready → live ⇄ paused → ended → evaluating → review →
  published.
  - Each change is checked against the row version and runs preflight checks.
  - Each change is written to the audit log.
- **Timer:** the server decides the time.
  - Pause freezes the remaining time.
  - Organisers can extend the round for everyone or for one team.
  - The round ends automatically.
- **Evaluation queue:** stored in Postgres and claimed with `FOR UPDATE SKIP LOCKED`.
  - Judge0 tokens are saved before polling.
  - The queue survives a restart.
  - Retries are bounded and back off.
  - A Judge0 or infrastructure failure is **never** counted as a wrong answer.
- **Submissions** are idempotent per key.
- **Scores** are recomputed deterministically into `round_scores`, with an append-only `score_ledger`.
  - "Verify scores" recomputes everything and reports mismatches.
- **Ranking:** competition ranking. Ties stay ties; they are never broken by registration or database
  order.
- **Live updates:** SSE carries topic names only. Clients then re-fetch the data they are allowed to see.
- Backend services already exist for every round: `quiz.ts`, `blind.ts`, `manual.ts` (R4 rubric),
  `relay.ts`, `qualification.ts`.
  - The admin API endpoints for them exist in `server/src/routes/admin.ts`.
  - **Only Round 2 has participant screens.**

**Judge**

- `server/src/judge/http.ts` is the Judge0 CE adapter.
  - It sends base64 data and never sends `expected_output`; the worker compares output itself.
  - It works out language IDs from `/languages`.
  - Status 13 and 14 map to `infra_error`, never to a wrong answer.
- `server/src/judge/mock.ts` is a mock judge for development.
  - It accepts only the exact reference fix.
  - A banner appears on every screen while it is on.
  - Production refuses to start with it.
- `tools/judge-runner/runner.mjs` is a Judge0-API-compatible runner that executes code in Docker sandboxes.
  - Each run has no network, a read-only root, an unprivileged user, and memory, CPU, process and
    output limits.
  - It exists because stock Judge0 1.13 needs cgroup v1, which current Linux distributions
    (cgroup v2 only) do not have.
- **Verified 2026-12-11:** every reference solution, in every language, passed through the full HTTP
  pipeline on real compilers (18/18).
  - TLE, memory kill, blocked network and auth rejection were also checked.

**Web** (`web/src`)

- **Stack:** React 18, Vite, CodeMirror 6.
- Light and dark themes. The choice is stored in localStorage key `anvay-theme`.
  - `web/public/theme-init.js` applies it before the page first paints.
  - The CSP is `script-src 'self'`, so the theme script cannot be inline.
- **Fonts:** Inter and JetBrains Mono, plus IBM Plex Sans Devanagari for अन्वय. The accent colour is
  orange.
- **Landing page:** a minimal splash with the ANVAY logo, an orange/amber aurora background and one
  sheen across the logo on load.
  - The owner asked for exactly this: no extra hero content, no pink, purple or blue, no repeating
    shine.
- **Participant:** login, dashboard, and the Round 2 workspace.
  - Problem tabs and a resizable split.
  - Autosave to the server.
  - Run against samples or custom input.
  - Submit, with submission history.
- **Organiser console:**
  - overview
  - rounds list and round control
  - problem page with reference validation
  - submissions, with requeue, manual score and invalidate
  - leaderboard (verify, freeze, CSV export)
  - settings
  - teams

**Teams and credentials** (`web/src/pages/admin/Teams.tsx`)

- Organisers can add a team, optionally marking it verified and paid in the same step.
- CSV import accepts a template and matches header names loosely. Each row shows its own result.
- Credentials can be generated, or reset, in bulk.
  - Passwords are shown once, as printable slips and as a CSV download. Only hashes are stored.
- **One login per team** (decided 2026-12-12). The username is `anv<team number>` (`anv007` for
  ANV-007), stored as a `users` row with `team_login = true`. Member rows remain for the roster and
  cannot sign in. A new sign-in revokes the team's older sessions.

**Merge of `main` and `arya` (branch `merged`, 2026-12-12)**

- `arya` is the base: its server, auth, database, Round 2 and style.
- From `main`: Round 1 rapid fire (per-question timer, speed points, streaks, sounds, confetti,
  room monitor, question bank) rebuilt on the server, and the leaderboard search, podium and
  quick score adjustment (now audited adjustments).
- `main`'s original files are under `legacy/main-app/`, unchanged and not built.
- Migration `003_team_login_rapid_fire.sql` adds the team logins and the rapid-fire columns.
- Round 1 is in `services/quiz.ts` (`getRapidForTeam`, `answerRapid`, `rapidProgress`),
  scoring in `domain/scoring.ts` (`markRapid`), UI in `web/src/pages/QuizPage.tsx` and
  `web/src/pages/admin/QuizAdmin.tsx`. Tests: `tests/integration/round1.test.ts`.
- Pausing a rapid round freezes each team's question timer; resuming gives the time back.

### Test results (2026-12-11)

- `npm run typecheck`: 0 errors.
- `npx vitest run`: 92/92 passed. This covers unit tests, the Round 2 integration test and
  reference-solution compile checks.
- `npx playwright test`: the full Round 2 browser flow passed against the **real** judge (runner).

### Screenshots

- Curated screenshots are in `docs/screenshots/` and shown in the README.
- `npm run test:e2e` writes raw screenshots to `artifacts/screenshots/` (git-ignored).

---

## 3. What to build next (in priority order)

1. ~~Round 1 — Rapid Fire~~ done in the merge (see above). Still open: write the real
   question set with the event team (seed questions are placeholders, 10 points each).
2. **Round 3 — Blind Coding UI.**
   - Reuse `CodeWorkspace.tsx`, with output hidden and Run disabled or limited by config.
   - Service: `blind.ts`.
3. **Round 5 — Relay UI.**
   - The 10 / 20 / 10 minute legs come from the server schedule (`relay.ts`).
   - With one login per team, the team account edits during every leg; the screen shows whose
     turn it is.
   - The code carries over at each hand-off.
4. ~~Round 4 — Reverse Logic~~ done: marks table (`services/marks.ts`, `PaperMarks.tsx`).
5. **Tie-break Algorithm Sprint.**
   - Start it only when there is a real tie (see `/admin/ties`).
   - It uses the code workspace.
6. **Other screens:**
   - public registration page (the API exists)
   - posting announcements (teams can display them; there is no screen to post one yet)
   - results publication
   - a projector or spectator leaderboard view
7. **Deployment** (the owner's goal is a live event):
   - **Web:** Vercel. Add `vercel.json` rewrites so `/api/*` goes to the API host; this keeps cookies
     first-party.
   - **API and worker:** these are long-running processes with SSE and Postgres LISTEN, so **not
     Vercel functions**. Use Render, Railway or Fly.io. The owner has not chosen yet.
   - **Database:** Supabase Postgres.
     - `DATABASE_URL` is the transaction pooler on port 6543. Prepared statements are turned off
       automatically for this port.
     - `DATABASE_LISTEN_URL` is the session pooler on port 5432.
     - The free tier pauses after 7 days of inactivity.
   - **Judge:** a separate VM running real Judge0 (Ubuntu 22.04 with cgroup v1) or `tools/judge-runner`.
     Never put it on the app server. Always set an auth token.
   - Set `NODE_ENV=production`, a real `SESSION_SECRET`, and `JUDGE0_MODE=http`.
   - Create the admin with `npm run create-admin`. Never seed demo data in production.
8. **Remaining documents from the brief:**
   - ARCHITECTURE
   - API_REFERENCE
   - JUDGE0_SETUP
   - SECURITY
   - DEPLOYMENT
   - EVENT_DAY_CHECKLIST (the admin sidebar already links to it)
   - INCIDENT_RUNBOOK
9. **15-team simulation** under `tests/simulation`, with an accelerated clock. Report only real
   measured numbers.

---

## 4. Rules that must not be broken

- Never send hidden tests, reference solutions, answer keys or Judge0 credentials to participants.
- Never run participant code on the app server.
- No secrets in git. `.env` is gitignored, and `.env.example` holds placeholders only.
- The test clock and the mock judge must never be active in production. `server/src/lib/env.ts`
  enforces both.
- Never count a Judge0 or infrastructure error as a wrong answer.
- Ties stay ties unless the tie-break round decides them.
- Advancement after Round 3 is always confirmed by an admin; it is never automatic.
- No AI grading for Round 4.
- No destructive migrations. Migrations are forward-only.
  - `seed:demo --reset` drops the schema and refuses to run against non-local databases.
- Do not invent test or latency results.
- Do not deploy publicly, buy infrastructure or change live systems without the owner's approval.

---

## 5. How to run and check

See the [README](README.md) for the full guide. In short:

```bash
cp .env.example .env && docker compose up -d && npm install
npm run seed:demo -- --reset && npm run dev     # web :5173, API :8080
npm run typecheck && npm test && npm run test:e2e
```

- Demo password for every seeded account: `anvay-demo-2026`.
- Admin account: `admin`.
- Team logins: `anv001` … `anv015` (one per team).
- Supabase instead of Docker: see README → Using Supabase.

---

## 6. Where to find things

| Path | Contents |
| --- | --- |
| `server/migrations/` | SQL schema |
| `server/src/domain/` | Pure logic: scoring, timing, relay schedule, ranking, languages |
| `server/src/services/` | Database-backed business logic, one file per area |
| `server/src/routes/` | `public.ts`, `participant.ts`, `admin.ts`, `events.ts` (SSE) |
| `server/src/judge/` | Judge0 HTTP adapter and mock judge |
| `server/src/seed/` | Demo content (problems, quiz, teams) |
| `server/src/cli/` | `migrate`, `seed-demo`, `create-admin`, `backup` |
| `web/src/pages/` | Participant pages and `admin/` console |
| `web/src/styles/app.css` | All styling (design tokens for both themes) |
| `docs/` | `PROGRESS.md`, `DECISION_LOG.md` (why things are the way they are), `DESIGN_SYSTEM.md` |
