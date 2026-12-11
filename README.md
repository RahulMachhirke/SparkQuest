# ANVAY — competition platform

**ANVAY** (अन्वय, "Ignite the impossible") is a team programming contest run by the Technospark Club,
Department of Information Technology, PCCOER Ravet. This repository is the platform that runs it.

It covers:

- registration and team verification
- printable team credentials
- round control with a server-authoritative timer
- a Judge0 code-evaluation pipeline
- deterministic scoring and a live leaderboard

![Home](docs/screenshots/landing.png)

## Status

| Area | State |
| --- | --- |
| Core engine (auth, roles, timer, scoring ledger, audit log, live updates) | Done |
| Round 2 — Bug Hunt (code editor, run, submit, Judge0 verdicts) | Done, tested end to end on real compilers |
| Team management, CSV import and credential slips | Done |
| Organiser console (rounds, submissions, leaderboard, settings) | Done |
| Rounds 1, 3, 4, 5 and the tie-break Algorithm Sprint | Server side done; participant UI in progress |

**Picking up this work (human or AI)? Read [HANDOFF.md](HANDOFF.md) first.** It covers context, what is left, and rules that must not be broken.

Details: [docs/PROGRESS.md](docs/PROGRESS.md) · design decisions: [docs/DECISION_LOG.md](docs/DECISION_LOG.md) ·
UI system: [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md).

## Stack

- **Front end:** React 18, Vite, CodeMirror 6, light and dark themes.
- **API:** Node.js with Fastify, plus a separate evaluation worker.
- **Database:** PostgreSQL. Local Docker for development; Supabase works in production.
- **Code execution:** Judge0, or the bundled Judge0-compatible runner in [`tools/judge-runner`](tools/judge-runner/README.md).

## Run it locally

**Requirements:** Node.js 22 or newer, Docker, git.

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
docker compose up -d             # Postgres on localhost:54329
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
| Organiser | `organiser` | Run rounds, manage teams, verify scores |
| Evaluator | `evaluator` | Read-only console, manual scoring |
| Participant | `anv001-1` | Team ANV-001, member 1 |
| Participant | `anv001-2` … `anv015-4` | Pattern is `anv<team>-<member>` (15 teams, 2–4 members each) |

These are demo accounts created by the seed script. Never use them on a live deployment.
For the real event, create the admin with `npm run create-admin`, and generate team passwords
from **Admin → Teams**.

## Try a full round (Round 2 — Bug Hunt)

1. Sign in as `organiser`. Go to **Settings** and select **Confirm settings**.
2. Go to **Rounds → Bug Hunt**, then select **Save and confirm**, **Mark ready**, **Start round**.
3. In a private window, sign in as `anv001-1` and select **Enter round**.
4. Run the buggy starter code and submit it. Then fix the bug and submit again.
5. Watch the results arrive under **Submissions** and **Leaderboard** in the organiser window.

## Giving teams their logins

Go to **Admin → Teams**:

- **Add team** adds one team. Optionally mark it verified and paid in the same step.
- **Import CSV** takes your registration sheet exported as CSV. Use the **Template** button for the
  column format. Each row shows whether it was created or why it failed.
- **Generate credentials** gives every member their own username and password.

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

### Organiser console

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

## Project layout

```
server/src/       API, worker, domain logic, Judge0 adapters, CLI scripts
server/migrations SQL schema
web/src/          React app (participant pages, organiser console)
tools/judge-runner Judge0-compatible sandboxed runner
tests/            unit, integration, simulation and e2e tests
docs/             progress, decisions, design system, screenshots
```

## Security notes

- Never commit `.env`. `.env.example` holds placeholders only.
- Hidden tests, reference solutions and Judge0 credentials never reach participants.
- Participant code never runs on the app server. It runs only through Judge0 or the runner, on a
  separate machine in production.
