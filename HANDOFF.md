# HANDOFF — read this first

This file is for the next engineer or AI agent working on ANVAY. It records:

- what has been built
- why it was built that way
- what is left to do
- the rules that must not be broken

Branch: `main`, the only long-lived branch. Last updated: 2026-12-24. The older branches `arya`, `merged`
and `rahul` named below were combined into it and deleted; their commits are in its history.

**New here? Start with [Round 1: Rapid Fire](#round-1-rapid-fire-rahul-2026-12-20--24).** It is the latest work.
The sections after it describe the earlier work by Arya and are kept for context.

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
| `r1` | Rapid Fire | Live hosted quiz, like Kahoot | Automatic: up to 1000 points per question for a fast right answer |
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

### Round 1: Rapid Fire (Rahul, 2026-12-20 – 24)

Work by Rahul, with Claude Code. Scope agreed with the event team: **finish and test Round 1 only**;
the other rounds wait. Commits `76f1402` … `96e3a72`, merged into `main` on 2026-12-24 together with
Prabodh's judge and bug-fix commits (no conflicts); the `rahul` branch was then deleted.

Round 1 is a live hosted quiz like Kahoot: every team answers the same question at the same time on
its phone or laptop, and a projector shows the game to the room.

**Running it on the day**

1. Upload the real questions on the Round 1 page. The question file is never put in git, because
   it holds the answers; it only needs to be on the laptop that uploads it.
2. Laptop on HDMI, **Windows + P → Extend** (not Duplicate), and turn on **Do not disturb**.
3. On the admin Round 1 page click **Projector screen**, drag the new window to the projector, click
   **Click to turn on sound**, press **F** for full screen. The admin page stays on the laptop.
4. Teams scan the QR code or type the address shown on the projector, sign in and tap
   **Rapid Fire → Wait here**. They appear on the projector as they join.
5. **Mark ready**, **Start round**, then host with the one Next button (or turn on **Auto-play**).

**What a team sees**

1. Sign in with the team login → dashboard → **Rapid Fire → Wait here**. Teams can pick a logo on
   the dashboard (36 icons × 8 colours; no uploads).
2. The quiz starts by itself when the admin starts it. Every team is on the same question.
3. Each question shows for 4 s (`LEAD_MS`), then four coloured answer tiles and a shared timer open.
4. One tap locks the answer. For "choose all that apply" questions, tick the options and press
   **Submit answer**; only the exact set is correct.
5. After the question closes: right or wrong, points, position, then the top 5.
6. At the end: final position, the full Round 1 leaderboard (confetti for the top 3) and
   **Your answers**, a list of every question with the team's answer and points.

Refreshing keeps the same question and timer. Pausing freezes every timer. Teams never see the
answer before the question closes, or the combined leaderboard. A team the host removes sees
"The host removed your team from this round".

**What the projector shows** (`/screen/r1`, admin only)

- Lobby: round name, website address with a QR code, "X of 15 teams ready" and the teams' logos as
  they join.
- Question with a big countdown and "X of Y answered"; the answer with counts per option; the top 10
  with up and down arrows; a podium at the end.
- Sounds made in the browser, no music files: lobby music, countdown beats (faster in the last 5 s),
  a gong and fanfare at the answer, a whoosh for the leaderboard, a drumroll and cheer at the podium.
  Browsers need one click first (**Click to turn on sound**); there is a mute button.
- No buttons once the mouse stops; the mouse pointer is hidden too. It follows the host by itself.
- When the leaderboard is frozen or hidden, it shows "The leaderboard is frozen/hidden" instead of
  the top 10 and the podium.
- The answer review is **not** shown on the projector.

**What the admin does**

| Task | Where |
| --- | --- |
| Upload questions | **Rounds → Rapid Fire → Upload Excel file.** The Kahoot `.xlsx` template. Every row is checked (lengths, 5–240 s, answer numbers, repeats, Excel turning cells into dates) and nothing changes until the file has no errors. A new file replaces all questions. |
| Projector | **Projector screen** opens it in a new window. A small silent **preview** of it sits in the corner of the Round 1 page, with **Hide / Show preview**. |
| Lobby | The **Lobby** panel lists the teams, with **Remove** and **Add back**. Removing takes a team out of this round only; nothing is deleted. |
| Run the quiz | **Mark ready**, **Start round**, then one button moves everyone on: Close question → Show leaderboard → Next question → Finish quiz. A question also closes by itself when time runs out or every team has answered. Pause, Resume and End round now work as before. |
| Auto-play | Switch next to Next, off by default. When on, the answer and the top 10 each stay up 5 s, then the game moves on by itself, to the final standings after the last question. Pause stops it; Next still works. |
| After the quiz | **Answer review**: each question with its answer, how many got it right (the hardest is marked) and every team's answer and time. **Download results**: an Excel file with Standings, Answers and Questions sheets. |
| Practise | **Reset round** clears all answers and scores of Round 1; questions and teams stay. Published results must be unpublished first. |
| Scores | **Leaderboard** has a tab per round. **Edit score** adds, subtracts or replaces points with a reason; every change is logged and can be undone. **Combined** (all rounds) is for admins only. |
| Teams | **Import Excel** (`.xlsx` or CSV, every row checked first), **Add team**, **Edit** (name, college, members, logo), status, fee, passwords. |

Sample files for both uploads are in `samples/`: `ANVAY Questions Sample.xlsx` (the Kahoot template with
6 example questions) and `ANVAY Teams Template.xlsx` (with a **How to fill** tab).

The admin screens were simplified: every button explains itself while the cursor is on it
(`web/src/components/Tips.tsx`), and rarely used panels fold away. No feature was removed.

**Rules decided with the event team**

- Live quiz scoring: a correct answer earns 1000 × (1 − time used ÷ time limit ÷ 2), so 1000 to
  500; full 1000 under 0.5 s. Wrong or no answer: 0. **No streak bonus, no negative marks, no double
  points.**
- Equal scores share a place.
- Teams see **one leaderboard per round**. When the next round starts, its board replaces the old
  one; everyone starts at 0, listed in the previous round's order until they score.
- The combined board is for admins only. Winners are decided by the admins after each round.
- Questions will change several times before the event. The real file stays out of git.
- Teams cannot upload images; logos come only from the built-in set.
- The old self-paced Round 1 (`mode: rapid`) still works and can be chosen in the round settings.

**Team changes**

- A team verified after **Mark ready** still joins any round that has not started.
- **Withdrawn** or **Rejected**: signed out, and gone from rounds and leaderboards, even mid-quiz.
  Scores are kept; setting the team back to **Verified** brings them back.
- **Removed from the lobby** (round entry marked disqualified): out of this round and its
  leaderboard only. **Add back** returns it.

**Fixes found while testing**

- Login rate limit was keyed per network (a whole lab shares one), so the 13th login in a minute
  failed with a 500. Now per username, with a proper 429.
- If the server cannot be reached while a page loads, the page shows **Reconnecting…** and
  retries, instead of the sign-in page.
- **Supabase transaction pooler (port 6543) hung** whenever several queries went down one
  connection. Fixed with `max_pipeline: 1` for that port (`server/src/lib/db.ts`).
- **Answer time is taken when the request arrives** (`req.receivedAt`), before any database work.
  Before, 15 teams answering together were stamped up to about 1 s apart (up to 32 points).
- **Screens send one request at a time** (`useResource` in `web/src/lib/live.ts`). Before, on a
  slow connection, refetches piled up and the host screen stayed on the old question.
- Prabodh (2026-12-23): an answer and a host click at the same moment no longer deadlock; standings
  are hidden from team and host screens while the leaderboard is frozen or hidden.

**How it works inside**

- Phases: question → reveal → leaderboard → … → finished, in `quiz_live`. A `step` counter makes a
  double click move once. Live updates go out as SSE topics (`quiz`, `round`, `leaderboard`, `staff`,
  `team:<id>`) and screens fetch again when one arrives.
- The worker ticks every second: it closes questions whose time is up and runs Auto-play
  (`AUTO_REVEAL_MS`, `AUTO_BOARD_MS`; `rounds.live_autoplay`, `quiz_live.phase_at`).
- Logos are stored as `"icon:colour"` and checked by `isAvatar` on the server.
- The QR code is drawn in the browser (`qrcode` package); nothing is sent to an outside service.
- The Excel results file is written by `server/src/lib/xlsx.ts`, with no extra package.
- The projector preview is the projector page in a frame (`/screen/:key?preview`: silent, no
  buttons). The security headers allow frames from the same site only (`frame-ancestors 'self'`,
  `X-Frame-Options: SAMEORIGIN`).
- Migrations: `007_live_quiz.sql`, `008_team_avatars.sql` (logos, lobby), `009_live_autoplay.sql`.

**Where the code is**

| Part | Files |
| --- | --- |
| Live quiz | `server/src/services/live-quiz.ts` (also `liveReview`, `setAutoplay`), `domain/scoring.ts` (`livePoints`, `markLive`) |
| Excel files | `server/src/services/question-file.ts` (questions, and sheet reading for team import); `server/src/lib/xlsx.ts` (results download) |
| Per-round leaderboard | `server/src/services/round-board.ts`; combined board and `setScore` in `services/scores.ts` |
| Team changes | `services/teams.ts` (`replaceMembers`), `enterReadyRounds` in `services/rounds.ts` |
| Logos | `server/src/domain/avatars.ts`, `web/src/lib/avatars.tsx` |
| Projector | `web/src/pages/ProjectorPage.tsx`, `web/src/lib/stage-sound.ts`; data from `GET /api/admin/rounds/:key/screen` |
| Admin screens | `pages/admin/LiveHost.tsx` (Next, Auto-play), `LiveExtras.tsx` (Lobby, Answer review, results, preview), `RoundControl.tsx`, `QuizAdmin.tsx`, `AdminLeaderboard.tsx`, `Teams.tsx` |
| Team screens | `web/src/pages/LiveQuizPage.tsx`, `components/LiveQuiz.tsx` |
| Tests | `tests/integration/live-quiz`, `live-timing`, `question-file`, `round-board`, `team-changes`, `projector`, `autoplay`; `tests/unit/xlsx` |

**Test results**

- 2026-12-24, after merging `main`, local Postgres: **175 passed, 17 skipped** (judge tests that need
  Docker), 0 failed; typecheck and build clean. On Windows the 9 Python checks need a `python3`
  command; Windows installs Python as `python`, so they fail without one.
- The two speed-point tests can fail when the laptop is very busy; run on their own, they pass.
- Chrome checks (admin, 1920×1080 projector, up to 3 phones): lobby with QR code and logos, answer
  hidden during the question, reveal, top 10, podium, remove and add back, answer review, Excel
  download (read back and correct), Auto-play moving on with no clicks (top 10 after 3.9 s, next
  question after 9.8 s), preview and Hide. 0 unexpected errors. Sound was switched on but could not
  be heard by the check.
- Supabase (Singapore), with the server on a laptop in India (about 55 ms per database trip):
  - The full suite before the fixes: 147 passed, 3 failed. After the fixes, the 3 files with
    those tests: 21 passed, 3 failed. All 3 check speed points. They probably fail because the
    test clock runs in real time and each slow database call adds to the measured time, but this
    is **not yet proven**.
  - Measured directly: 15 teams answering at once are now stamped 1–2 ms apart (0 points).
  - Full 15-team game in 15 Chrome windows (half phone-sized): all 4 questions opened on every
    screen together, all 15 final screens were identical, admin score edits reached the teams'
    leaderboard by themselves, 0 errors.
  - Slow only because of the distance: finishing the quiz took about 37 s, and screens took about
    2 s to update. Running the server next to the database should help; **not yet measured**.
- 2026-12-22: a full game on a real phone and a laptop over home Wi-Fi worked; the projector and
  logos were tested by Rahul.
- Not tested yet: the college Wi-Fi, many phones at once, a hosted deployment, Auto-play and the
  newest features on Supabase, and the Round 2 Playwright test after these changes.

**Next for Round 1:** a look inspired by the event theme "Alice in Borderland" (inspired only: no
show logo, lettering, art, screenshots or music), shown as a mock-up first; then the real questions
and teams, and a test on the college Wi-Fi.

### Earlier work (Arya, up to 2026-12-12)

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
- `main`'s original files were removed on 2026-12-23. They are in the git history at commit `517547a`.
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

1. **Round 1: finish for the event** (see above).
   - Host the API next to the database (Singapore) and measure again.
   - Find out why 3 speed-point tests fail on Supabase (see the test results).
   - Play a full game on real phones and laptops over the college Wi-Fi.
   - Upload the real questions and import the real teams.
   - Open question: Round 1 scores (up to 1000 per question) are far larger than other rounds'
     in the combined board. Decide whether to scale them.
   - Optional: a projector screen for the hosted quiz.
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
- Supabase instead of Docker: see README → Using Supabase. Put both links in `.env` (never in
  git or chat). Tests wipe their database: use a separate, empty Supabase project, never the
  event's.
- Windows: there is no Docker on some laptops. Any local Postgres works; set `DATABASE_URL` and
  `TEST_DATABASE_URL` to it.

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
