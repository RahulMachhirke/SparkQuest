-- Round 1 as a hosted live quiz: every team sees the same question at the same time and the
-- admin moves the room on. One row per round holds where the game is. Answers and results
-- stay in quiz_answers / quiz_results.
create table quiz_live (
  round_id       uuid primary key references rounds(id) on delete cascade,
  phase          text not null check (phase in ('question','reveal','leaderboard','finished')),
  question_index integer not null default 0,
  question_id    uuid references questions(id) on delete cascade,
  opens_at       timestamptz not null,          -- answers are accepted from here
  closes_at      timestamptz not null,
  paused_left    interval,                      -- question time left when the round was paused
  step           integer not null default 1,    -- +1 on every change; host clicks name the step they act on
  updated_at     timestamptz not null default now()
);

-- Round 1 switches to the live format unless it has already been played.
update rounds set
  config = config || '{"mode":"live","confirmed":false}'::jsonb
    || case when config->>'briefing' like 'One question at a time, each with its own timer.%'
         then '{"briefing":"Everyone answers the same question at the same time. Faster correct answers earn more points. Some questions have more than one correct option."}'::jsonb
         else '{}'::jsonb end,
  version = version + 1
where key = 'r1' and config->>'mode' = 'rapid' and status in ('draft','scheduled','ready');
