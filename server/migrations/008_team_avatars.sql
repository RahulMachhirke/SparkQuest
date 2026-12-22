-- Team logos chosen from a built-in set ("icon:colour"), and when a team opened the quiz lobby.
alter table teams add column if not exists avatar text;
alter table round_entries add column if not exists lobby_at timestamptz;
