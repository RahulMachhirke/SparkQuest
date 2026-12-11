# Decision log

| # | Date | Decision | Why |
| --- | --- | --- | --- |
| 1 | 2026-12-11 | Supabase is used only as managed Postgres. Auth, sessions and authorisation live in our own server. | Hidden tests, answers and Judge0 credentials must never reach the browser. A client-talks-to-Supabase design (as in the earlier SparkQuest repo) exposes them. One server enforcing every rule is simpler to audit. |
| 2 | 2026-12-11 | The earlier SparkQuest repo is not reused. | It ran entirely in the browser with answers and passcodes in the bundle and a hard-coded key. Only the idea of fun team names was kept. |
| 3 | 2026-12-11 | Evaluation queue lives in Postgres (`eval_jobs`, `SKIP LOCKED`), not Redis. | Supabase free tier gives Postgres only. One store means queue and scores commit together; restarts lose nothing. |
| 4 | 2026-12-11 | Judge0 infrastructure errors are a separate status, never a wrong answer. | A judge outage must not cost a team points. These stay pending until requeued or manually scored. |
| 5 | 2026-12-11 | Scores are recomputed from submissions, never incremented. | Resubmitting an accepted solution cannot add points, and "Verify scores" can prove stored totals. |
| 6 | 2026-12-11 | Ties are shown as ties. No ordering by registration time or database order. | Fairness. Podium ties are resolved by organisers (Algorithm Sprint or a recorded decision). |
| 7 | 2026-12-11 | Mock judge exists for development and is loudly labelled; production refuses it. | Lets the whole flow be tested without Judge0, without ever being mistaken for real verdicts. |
| 8 | 2026-12-11 | Design direction C ("workbench") chosen over A (dark) and B (editorial red). | See DESIGN_SYSTEM.md. |
| 9 | 2026-12-11 | Wrong-submission penalty defaults to 0 and "best submission counts". | The proposal does not specify either. Organisers can change both before confirming the round. |
| 10 | 2026-12-12 | `main` and `arya` merged on branch `merged` with `arya` as the base. `main`'s files kept under `legacy/main-app/`. | `arya` has a server that scores and enforces rules; `main` ran in the browser (localStorage + Supabase broadcast), where answers and scores can be changed by any participant. |
| 11 | 2026-12-12 | One auth system: the server's own accounts and session cookie. Supabase Auth is not used. | Works the same on Docker Postgres and Supabase, keeps roles and secrets on the server, and is already covered by tests. |
| 12 | 2026-12-12 | One login per team (`anv007`); a new sign-in signs the team out elsewhere. | ANVAY is a team contest. Per-member logins added nothing but shared-password confusion and split sessions. |
| 13 | 2026-12-12 | Round 1 keeps `main`'s rapid-fire rules (half points for correct, up to half again for speed, streak bonus), scored on the server, on a 10-point scale per question. | Same feel as `main`; scores stay in proportion with Round 2 instead of 1000-point questions dwarfing it. |
| 14 | 2026-12-12 | Two roles only: admin and team. Organisers became admins; evaluators were switched off (not promoted). | One admin runs the event; faculty mark Round 4 on paper and the admin types the marks. |
| 15 | 2026-12-12 | Removed: qualifier round, question/problem editing in the console, incidents log. Rounds 3 and 5 switched off until decided. | Questions come from a file prepared before the event; the console only shows them. Less to learn and to break on the day. |
