# legacy/

`main-app/` is the original browser-only SparkQuest/ANVAY app from the `main` branch
(Round 1 Rapid Fire, live leaderboard, admin console), kept here for reference after the
`main` and `arya` branches were merged.

It is not built, tested or deployed. Its features now live in the server-backed app at the
repository root:

| main-app | merged app |
| --- | --- |
| `src/Round1/*` (Kahoot-style quiz) | `web/src/pages/QuizPage.tsx`, scored by `server/src/services/quiz.ts` |
| `src/Admin/QuestionBank.tsx` | `web/src/pages/admin/QuestionBank.tsx` |
| `src/Leaderboard/LiveLeaderboard.tsx` | `web/src/pages/LeaderboardPage.tsx` |
| `src/Lobby/WaitingArena.tsx` | Round 1 waiting screen in `QuizPage.tsx` |
| `src/lib/store.ts` (localStorage + Supabase broadcast) | Postgres (Docker locally, Supabase in production) |
