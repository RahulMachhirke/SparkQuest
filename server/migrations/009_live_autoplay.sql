-- Auto-play for the hosted quiz: the game moves on by itself a few seconds after each answer and leaderboard.
alter table rounds add column if not exists live_autoplay boolean not null default false;
-- When the current phase began on the game clock, so auto-play knows when to move on.
alter table quiz_live add column if not exists phase_at timestamptz;
