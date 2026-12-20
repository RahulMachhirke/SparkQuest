# ANVAY — competition platform

**ANVAY** (अन्वय, "Ignite the impossible") is a team programming contest run by the Technospark Club,
Department of Information Technology, PCCOER Ravet. This repository is the platform that runs it.

It covers:

- registration and team verification
- one login per team, with printable credentials
- Round 1 rapid fire (timed multiple choice, speed and streak scoring)
- round control with a server-authoritative timer
- a Judge0 code-evaluation pipeline
- deterministic scoring and a live leaderboard

![Home](docs/screenshots/landing.png)

## Status

| Area | State |
| --- | --- |
| Core engine (auth, roles, timer, scoring ledger, audit log, live updates) | Done |
| Round 1 — Rapid Fire (live quiz hosted by the admin, questions from an Excel file) | Done, scored on the server |
| Round 4 — Reverse Logic (pen and paper; admin types each team's marks) | Done |
| Round 2 — Bug Hunt (code editor, run, submit, Judge0 verdicts) | Done, tested end to end on real compilers |
| Team management, CSV import and credential slips (one login per team) | Done |
| Admin console (rounds, submissions, leaderboard with audited adjustments, settings) | Done |
| Rounds 3, 4, 5 and the tie-break Algorithm Sprint | Server side done; participant UI in progress |

This branch merges two earlier lines of work: the `arya` platform (base, auth, Round 2, style) and
the `main` app (Round 1, leaderboard ideas). The `main` app is kept unchanged under
[`legacy/main-app`](legacy/README.md) for reference; nothing there is built or run.

**Picking up this work (human or AI)? Read [HANDOFF.md](HANDOFF.md) first.** It covers context, what is left, and rules that must not be broken.

Details: [docs/PROGRESS.md](docs/PROGRESS.md) · design decisions: [docs/DECISION_LOG.md](docs/DECISION_LOG.md) ·
UI system: [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md).

## Stack

- **Front end:** React 18, Vite, CodeMirror 6, light and dark themes.
- **API:** Node.js with Fastify, plus a separate evaluation worker.
- **Database:** PostgreSQL. Local Docker for development and tests, or a Supabase project
  (used as plain Postgres; see [Using Supabase](#using-supabase)).
- **Auth:** the API's own accounts (scrypt-hashed passwords, HTTP-only session cookie, roles
  admin and team). One sign-in serves both databases.
- **Code execution:** Judge0, or the bundled Judge0-compatible runner in [`tools/judge-runner`](tools/judge-runner/README.md).

## Run it locally

**Requirements:** Node.js 22 or newer (the current LTS works), Docker, git.

```bash
git clone -b arya https://github.com/RahulMachhirke/SparkQuest.git anvay
cd anvay
cp .env.example .env
```

Open `.env` and set `SESSION_SECRET` to any long random string. One way to generate one:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Start the database, install dependencies and load demo data:

```bash
docker compose up -d             # Postgres on localhost:54329 (ANVAY_PG_PORT in .env to change)
npm install
npm run seed:demo -- --reset     # schema, demo problems, 15 demo teams, staff accounts
```

Start everything:

```bash
npm run dev                      # API :8080 + evaluation worker + web :5173
```

Open **http://localhost:5173**.

`npm run seed:demo -- --reset` wipes the database and starts over. It refuses to run against
anything other than a local database.

On Windows, Docker may report that port 54329 is reserved ("access permissions" or "port is
already allocated"). Set `ANVAY_PG_PORT=55432` in `.env`, use the same port in `DATABASE_URL`, and run
`docker compose up -d` again.

### Using Supabase

Supabase is used as a hosted Postgres only. Sign-in, roles and every rule stay in this server, so
answer keys, hidden tests and Judge0 credentials never reach the browser. There is no Supabase Auth,
no row-level security to set up and no client key in the web app.

1. Create a project. In **Project → Connect**, copy the **Transaction pooler** string (port 6543)
   and the **Session pooler** string (port 5432), and put in your database password.
2. In `.env`:

   ```
   DATABASE_URL=postgres://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:6543/postgres
   DATABASE_LISTEN_URL=postgres://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres
   DATABASE_SSL=require
   ```

3. Start the app (`npm run dev`, or `npm start` in production). It creates the tables on first
   start, the same migrations as Docker. Then create the first admin with `npm run create-admin`.

Notes:

- Port 6543 does not support prepared statements; the server turns them off for it automatically.
- Live updates use LISTEN/NOTIFY, which needs the session pooler. Without `DATABASE_LISTEN_URL`
  the server logs a warning and screens fall back to polling.
- The demo seed works on Supabase without `--reset`. `--reset` drops every table and is refused on
  hosted databases unless `ANVAY_ALLOW_RESET=1` is also set; it restores Supabase's schema grants.
- Moving between Docker and Supabase is a normal Postgres dump and restore
  (`pg_dump --data-only` from one, `psql` into the other after the app has created the schema).
- The old `main` app talked to Supabase directly from the browser and kept its data in the browser,
  so its project holds no tables to import.

### Code execution: mock or real

By default `.env` has `JUDGE0_MODE=mock`. Verdicts are simulated: only the exact reference fix is
accepted. Every screen shows a banner while mock mode is on, and production refuses to start in it.

To run real code (Python, C, C++, Java) on your machine:

```bash
docker pull python:3.12-slim gcc:14 eclipse-temurin:21-jdk
RUNNER_TOKEN=local-runner-token npm run judge:local    # Judge0-compatible runner on :2358
```

Then change these lines in `.env` and restart `npm run dev`:

```
JUDGE0_MODE=http
JUDGE0_URL=http://localhost:2358
JUDGE0_AUTH_HEADER=X-Auth-Token
JUDGE0_AUTH_TOKEN=local-runner-token
```

The runner executes every test in a throwaway container with:

- no network and a read-only filesystem
- an unprivileged user
- hard memory and CPU limits

Real Judge0 works the same way: point `JUDGE0_URL` at it.

## Sample credentials (local demo only)

After `npm run seed:demo -- --reset`, every account below uses the password **`anvay-demo-2026`**.

| Role | Username | What you can do |
| --- | --- | --- |
| Admin | `admin` | Everything, including settings and audit |
| Team | `anv001` | Team ANV-001 (one login for the whole team) |
| Team | `anv002` … `anv015` | Pattern is `anv<team number>` (15 teams of 2–4 members) |

ANVAY is a team contest, so each team has **one** login. Members are recorded on the team for
the roster and certificates, but they do not sign in. Signing in on a new device signs the team
out everywhere else, so a team plays on one screen at a time.

These are demo accounts created by the seed script. Never use them on a live deployment.
For the real event, create the admin with `npm run create-admin`, and generate team passwords
from **Admin → Teams**.

## Try Round 1 (Rapid Fire)

1. Sign in as `admin`. Go to **Settings** and select **Confirm settings**.
2. Go to **Rounds → Rapid Fire**. Under **Questions**, select **Upload Excel file** (Kahoot template,
   `.xlsx`) and replace the demo questions. Then select **Save and confirm** and **Mark ready**.
3. In private windows, sign in as `anv001`, `anv002`, … and open **Rapid Fire → Wait here**.
4. Select **Start round**. Every team gets the same question at the same time. It closes when time
   runs out or every joined team has answered. One button then moves everyone on: answer →
   leaderboard → next question.
5. A correct answer scores 1000 points at once, falling evenly to 500 at the end of the timer.
   Wrong or missing answers score 0, and multi-select needs the exact set. There is no streak bonus.
   Scoring is on the server; the browser never gets the answer before the question closes.
6. After the last question select **Finish quiz**, then **Move to review** and **Publish results**.
7. To play a practice game again, select **Reset round**. It clears the round's answers and scores and
   keeps the questions and teams. Published results must be unpublished first.

### Leaderboards

- A team verified after **Mark ready** still joins any round that has not started. A team set to
  **Withdrawn** or **Rejected** is signed out and leaves the rounds and leaderboards; its scores are kept.
  **Edit** on the Teams page corrects the name, college and members.
- Teams see one round at a time, live, under **Leaderboard**. When the next round starts, its board
  takes over: scores start at 0 and teams keep last round's order until they score.
- **Admin → Leaderboard** has a table per round and a **Combined** table that only admins can open.
- **Edit score** in a round's table adds, subtracts or replaces points. A reason is required, every
  change is logged, and it can be undone.

## Try Round 2 (Bug Hunt)

1. Sign in as `admin`. Go to **Settings** and select **Confirm settings**.
2. Go to **Rounds → Bug Hunt**, then select **Save and confirm**, **Mark ready**, **Start round**.
3. In a private window, sign in as `anv001` and select **Enter round**.
4. Run the buggy starter code and submit it. Then fix the bug and submit again.
5. Watch the results arrive under **Submissions** and **Leaderboard** in the admin window.

## Round 4 (pen and paper)

Faculty mark the papers at the event. Open **Rounds → Reverse Logic**, type each team's total
(Enter moves to the next team), **Save**, then **Publish marks**. Unpublish to correct a mark.

## Rounds that aren't on the website

**Admin → Rounds** has **Switch off / Switch on** for rounds that haven't started. A switched-off
round disappears from team dashboards and the leaderboard; nothing is deleted. Rounds 3 (Blind
Coding) and 5 (Relay) start switched off until it's decided whether they run here.

## Giving teams their logins

Go to **Admin → Teams**:

- **Add team** adds one team. Optionally mark it verified and paid in the same step.
- **Import CSV** takes your registration sheet exported as CSV. Use the **Template** button for the
  column format. Each row shows whether it was created or why it failed.
- **Generate missing passwords** gives every selected team its login (`anv007` for ANV-007) and a
  password.

Passwords are shown **once**, as printable slips with cut lines and as a CSV download. Only hashes are
stored. **Reset passwords** issues new ones and signs the old sessions out.

## Screenshots

### Participant

| Sign in | Dashboard |
| --- | --- |
| ![Sign in](docs/screenshots/login.png) | ![Dashboard](docs/screenshots/dashboard.png) |

| Code workspace | Run against sample tests |
| --- | --- |
| ![Workspace](docs/screenshots/workspace.png) | ![Run result](docs/screenshots/workspace-run.png) |

| Accepted submission | Submission history |
| --- | --- |
| ![Accepted](docs/screenshots/workspace-accepted.png) | ![History](docs/screenshots/workspace-history.png) |

### Admin console

| Event overview | Round control |
| --- | --- |
| ![Overview](docs/screenshots/admin-overview.png) | ![Round control](docs/screenshots/admin-round-control.png) |

| Problem and reference validation | Submissions and review drawer |
| --- | --- |
| ![Problem](docs/screenshots/admin-problem.png) | ![Submissions](docs/screenshots/admin-submissions.png) |

| Leaderboard (verify, freeze, CSV) | Settings |
| --- | --- |
| ![Leaderboard](docs/screenshots/admin-leaderboard.png) | ![Settings](docs/screenshots/admin-settings.png) |

### Teams and credentials

| Teams | Add team |
| --- | --- |
| ![Teams](docs/screenshots/admin-teams.png) | ![Add team](docs/screenshots/admin-add-team.png) |

| CSV import | Printable credential slips |
| --- | --- |
| ![CSV import](docs/screenshots/admin-import-csv.png) | ![Slips](docs/screenshots/credential-slips.png) |

### Dark theme and mobile

| Dark workspace | Dark dashboard |
| --- | --- |
| ![Dark workspace](docs/screenshots/dark-workspace.png) | ![Dark dashboard](docs/screenshots/dark-dashboard.png) |

| Mobile dashboard | Mobile workspace |
| --- | --- |
| <img src="docs/screenshots/mobile-dashboard.png" width="300" alt="Mobile dashboard"> | <img src="docs/screenshots/mobile-workspace.png" width="300" alt="Mobile workspace"> |

## Tests

```bash
npm run typecheck        # TypeScript, server and web
npm test                 # unit + integration + reference-solution checks (needs the Postgres container)
npm run test:e2e         # Playwright browser flow; needs `npm run dev` running and a fresh seed
```

Install the browser for e2e once with `npx playwright install chromium`.

Tests wipe their database, `anvay_test` in the Docker container by default
(`docker compose exec postgres createdb -U anvay anvay_test` once). To run them against a throwaway
Supabase project instead, set `TEST_DATABASE_URL` to its session pooler string (port 5432),
`TEST_DATABASE_SSL=require` and `ANVAY_ALLOW_RESET=1`. Never point tests at the event's database.

## Project layout

```
server/src/       API, worker, domain logic, Judge0 adapters, CLI scripts
server/migrations SQL schema
web/src/          React app (participant pages, admin console)
tools/judge-runner Judge0-compatible sandboxed runner
tests/            unit, integration, simulation and e2e tests
docs/             progress, decisions, design system, screenshots
legacy/main-app/  the earlier `main` branch app, kept for reference (not built)
```

## Security notes

- Never commit `.env`. `.env.example` holds placeholders only.
- Hidden tests, reference solutions and Judge0 credentials never reach participants.
- Participant code never runs on the app server. It runs only through Judge0 or the runner, on a
  separate machine in production.
