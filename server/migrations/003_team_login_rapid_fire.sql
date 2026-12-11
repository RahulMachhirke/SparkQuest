-- Merge of the `main` and `arya` branches.
--
-- 1. One login per team. Each team gets a single participant account (team_login = true,
--    username = team code without the dash, e.g. anv001). Member rows stay as the roster
--    (names, contacts, relay order) and no longer sign in.
-- 2. Rapid Fire (Round 1) as built on `main`: one question at a time, a timer per question,
--    speed-weighted points and streak bonuses, scored on the server.

alter table users add column team_login boolean not null default false;
create unique index users_one_team_login on users (team_id) where team_login;

insert into users (username, display_name, role, team_id, member_index, team_login)
select lower(replace(t.code, '-', '')), t.name, 'participant', t.id, null, true
from teams t
where not exists (select 1 from users u where u.team_id = t.id and u.team_login)
on conflict (username) do nothing;

alter table questions add column time_limit_sec integer not null default 20
  check (time_limit_sec between 5 and 600);

alter table quiz_answers
  add column served_at   timestamptz,          -- rapid mode: when the question was first shown
  add column answered_at timestamptz,          -- rapid mode: when the answer was locked in time
  add column locked      boolean not null default false,
  add column paused_elapsed_ms integer;        -- rapid mode: question time used when the round was paused

alter table quiz_results
  add column time_taken_ms bigint,
  add column max_streak    integer;

-- Existing databases: Round 1 switches to the rapid-fire format unless a mode was already chosen.
update rounds set config = config || '{"mode":"rapid"}'::jsonb
where key = 'r1' and not (config ? 'mode');
