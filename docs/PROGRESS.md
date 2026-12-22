# Progress

## Checkpoint 2 — Round 1 live quiz (branch `rahul`, 2026-12-22)

Details, rules and file locations: [HANDOFF.md → Round 1 on branch `rahul`](../HANDOFF.md#round-1-on-branch-rahul-2026-12-20--22).

### Done and tested
- Round 1 as a live hosted quiz (Kahoot-style), with Excel question upload, Reset round, pause and resume.
- One leaderboard per round for teams; combined board and score editing (add, subtract, replace, undo) for admins.
- Excel team import, Edit team, late-verified teams join rounds that have not started, withdrawn teams leave the boards.
- Simpler admin screens with an explanation on every button.
- Fixes: login rate limit per username; "Reconnecting…" instead of the sign-in page; Supabase pooler hang; fair answer timing; screens no longer fall behind on a slow connection.

### Test results (2026-12-22)
- Local: 153 passed, 6 skipped, 0 failed (`python3` must exist for the 9 Python checks).
- Supabase test project: full 15-team browser game passed. 3 speed-point tests still fail there; cause not proven yet.
- Not tested: real devices on the college Wi-Fi, hosted deployment, Round 2 Playwright test after these changes.

### Next
- Host next to the database and measure; investigate the 3 tests; real-device test; real questions and teams.

## Checkpoint 1 — Round 2 (Bug Hunt) ready for review (2026-12-11)

### Done and tested

**Engine (server)**
- Postgres schema with forward-only, advisory-locked migrations.
- Own session auth: scrypt passwords, HMAC'd session tokens in an httpOnly cookie, CSRF header + Origin check, rate limits.
- Roles: admin, organiser, evaluator, participant. Participants can never call `/api/admin/*`.
- Round lifecycle: draft → scheduled → ready → live ⇄ paused → ended → evaluating → review → published, with optimistic version checks, preflight checks and an audit log entry for every change.
- Server-authoritative timer (pause freezes remaining time, per-team extra time, automatic end).
- Durable evaluation queue in Postgres (`FOR UPDATE SKIP LOCKED`), Judge0 tokens persisted before polling, restart-safe, bounded retries with backoff.
- Infrastructure failures are never wrong answers: they stay "evaluation delayed", count as pending, and can be requeued or scored manually (labelled manual, reason required).
- Idempotent submissions (same key = same submission, even under concurrent replays).
- Hidden tests never leave the server. Participants see only a pass count for them.
- Deterministic score recompute per (round, team) into `round_scores` plus an append-only `score_ledger`. "Verify scores" recomputes everything and reports mismatches.
- Leaderboard: competition ranking with honest ties (never broken by registration order), freeze, CSV export with formula-injection escaping.

**Round 2 UI**
- Participant: dashboard, workspace with problem tabs, statement and samples, resizable split, CodeMirror editor (Python, C++, C, Java), autosave to server with local fallback, Run (samples or custom input), Submit with confirmation, per-test results, submission history, focus mode, keyboard shortcuts, paused/ended/mock notices.
- Organiser: overview, rounds list, round control (lifecycle, extend time globally or per team, configuration with confirmation, problems, entered teams), problem page (statement, buggy starter, reference, all tests, reference validation through the judge), submissions with queue health, details drawer, requeue / invalidate / manual score, leaderboard (verify, freeze, CSV), teams (status, credential issuing shown once), competition settings.

### Test results (run 2026-12-11, local)
- `npx vitest run`: 4 files, **92 tests passed** — 45 unit (scoring, timing, relay schedule, ranking), 17 Round 2 integration, 30 reference-solution checks that compile and run every reference and buggy starter with real python3/gcc/g++/javac.
- `npx playwright test`: **1 end-to-end test passed** — full Round 2 flow through the browser (mock judge).
- Not yet tested: a real Judge0 instance. All Judge0 verdicts so far come from the mock judge or unit tests of the HTTP adapter's status mapping.

### Screenshots
- Curated screenshots: `docs/screenshots/`. `npm run test:e2e` writes fresh ones to `artifacts/screenshots/` (not committed).

### Not done yet (waiting for checkpoint feedback)
- Participant UI for Rounds 1, 3, 4, 5 and the tie-breaker. Backend services exist; no screens.
- Public registration page (the API exists; teams are created by the seed or organisers).
- Projector/spectator view, announcements UI, incidents UI, qualification UI, results publication UI.
- Real Judge0 setup and validation; Supabase project (needs the owner's account).
- Remaining docs from the brief (ARCHITECTURE, API_REFERENCE, JUDGE0_SETUP, SECURITY, DEPLOYMENT, EVENT_DAY_CHECKLIST, INCIDENT_RUNBOOK, …).
- 15-team load simulation.
