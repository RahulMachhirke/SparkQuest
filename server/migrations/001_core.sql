-- ANVAY core schema. Additive only: never drop or rewrite data in later migrations.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Competition configuration (singleton row id = 1)
-- ---------------------------------------------------------------------------
create table competition (
  id               smallint primary key default 1 check (id = 1),
  name             text not null default 'ANVAY',
  config           jsonb not null default '{}'::jsonb,
  config_confirmed_at timestamptz,
  config_confirmed_by uuid,
  leaderboard_frozen_at timestamptz,
  leaderboard_snapshot  jsonb,
  final_results_published_at timestamptz,
  updated_at       timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Teams, users, sessions
-- ---------------------------------------------------------------------------
create table teams (
  id               uuid primary key default gen_random_uuid(),
  code             text not null unique,                       -- e.g. ANV-007
  name             text not null,
  college          text not null,
  is_host_college  boolean not null default false,
  contact_email    text not null,
  contact_phone    text not null,
  status           text not null default 'registered'
                   check (status in ('registered','verified','rejected','withdrawn')),
  fee_amount       integer not null,                            -- INR, snapshot at registration
  fee_paid         boolean not null default false,
  payment_ref      text,
  notes            text,
  qualification    text not null default 'pending'
                   check (qualification in ('pending','qualified','eliminated')),
  advanced         text not null default 'pending'               -- progression after Round 3 (alt. format)
                   check (advanced in ('pending','advanced','eliminated')),
  created_at       timestamptz not null default now(),
  verified_at      timestamptz,
  verified_by      uuid
);
create unique index teams_name_ci on teams (lower(name)) where status <> 'rejected';

create table users (
  id               uuid primary key default gen_random_uuid(),
  username         text not null unique,
  display_name     text not null,
  role             text not null check (role in ('admin','organiser','evaluator','participant')),
  team_id          uuid references teams(id) on delete restrict,
  member_index     smallint,                                    -- 1..4 within team
  is_leader        boolean not null default false,
  email            text,
  phone            text,
  year_of_study    text,
  password_hash    text,                                        -- null until credentials issued
  active           boolean not null default true,
  created_at       timestamptz not null default now(),
  constraint participant_has_team check ((role = 'participant') = (team_id is not null))
);
create unique index users_team_member on users (team_id, member_index) where team_id is not null;

create table sessions (
  id               uuid primary key default gen_random_uuid(),
  token_hash       text not null unique,
  user_id          uuid not null references users(id) on delete cascade,
  created_at       timestamptz not null default now(),
  expires_at       timestamptz not null,
  last_seen_at     timestamptz not null default now(),
  ip               text,
  user_agent       text,
  revoked_at       timestamptz
);
create index sessions_user on sessions (user_id) where revoked_at is null;

-- ---------------------------------------------------------------------------
-- Rounds and eligibility
-- ---------------------------------------------------------------------------
create table rounds (
  id               uuid primary key default gen_random_uuid(),
  key              text not null unique,           -- qualifier, r1 .. r5, tiebreak
  seq              smallint not null,
  title            text not null,
  kind             text not null check (kind in ('quiz','code','blind','manual','relay','sprint')),
  status           text not null default 'draft'
                   check (status in ('draft','scheduled','ready','live','paused','ended','evaluating','under_review','published')),
  config           jsonb not null default '{}'::jsonb,
  duration_sec     integer not null check (duration_sec > 0),
  scheduled_at     timestamptz,
  started_at       timestamptz,
  ends_at          timestamptz,                    -- set while live
  remaining_at_pause_sec integer,                  -- set while paused
  ended_at         timestamptz,
  published_at     timestamptz,
  enabled          boolean not null default true,
  version          integer not null default 1,     -- optimistic concurrency for control actions
  updated_at       timestamptz not null default now()
);

create table round_entries (
  round_id         uuid not null references rounds(id) on delete cascade,
  team_id          uuid not null references teams(id) on delete restrict,
  status           text not null default 'eligible'
                   check (status in ('eligible','started','submitted','finalised','disqualified')),
  extra_sec        integer not null default 0,     -- per-team extension (reconnection etc.)
  started_at       timestamptz,
  submitted_at     timestamptz,
  finalised_at     timestamptz,
  note             text,
  primary key (round_id, team_id)
);

-- ---------------------------------------------------------------------------
-- Quiz (Round 1 and qualifier)
-- ---------------------------------------------------------------------------
create table questions (
  id               uuid primary key default gen_random_uuid(),
  round_id         uuid not null references rounds(id) on delete cascade,
  seq              integer not null,
  type             text not null check (type in ('single','multiple')),
  category         text not null default 'General',
  prompt           text not null,
  code             text,
  code_language    text,
  options          jsonb not null,                 -- ["opt A", "opt B", ...]
  correct          jsonb not null,                 -- [index, ...]  NEVER sent to participants
  marks            numeric(8,2) not null default 4,
  negative_marks   numeric(8,2) not null default 0,
  explanation      text,
  active           boolean not null default true,
  created_at       timestamptz not null default now(),
  unique (round_id, seq)
);

create table quiz_answers (
  round_id         uuid not null references rounds(id) on delete cascade,
  team_id          uuid not null references teams(id) on delete restrict,
  question_id      uuid not null references questions(id) on delete cascade,
  selected         jsonb not null default '[]'::jsonb,
  marked_review    boolean not null default false,
  updated_at       timestamptz not null default now(),
  updated_by       uuid references users(id),
  primary key (round_id, team_id, question_id)
);

create table quiz_results (
  round_id         uuid not null references rounds(id) on delete cascade,
  team_id          uuid not null references teams(id) on delete restrict,
  score            numeric(10,2) not null,
  correct_count    integer not null,
  wrong_count      integer not null,
  unanswered_count integer not null,
  breakdown        jsonb not null,
  finalised_reason text not null check (finalised_reason in ('submitted','expired','organiser')),
  finalised_at     timestamptz not null default now(),
  primary key (round_id, team_id)
);

-- ---------------------------------------------------------------------------
-- Coding problems, versions, test cases
-- ---------------------------------------------------------------------------
create table problems (
  id               uuid primary key default gen_random_uuid(),
  round_id         uuid not null references rounds(id) on delete cascade,
  slug             text not null,
  title            text not null,
  seq              integer not null default 1,
  active           boolean not null default true,
  current_version_id uuid,
  created_at       timestamptz not null default now(),
  unique (round_id, slug)
);

create table problem_versions (
  id               uuid primary key default gen_random_uuid(),
  problem_id       uuid not null references problems(id) on delete cascade,
  version          integer not null,
  statement        text not null,
  input_spec       text not null default '',
  output_spec      text not null default '',
  constraints      text not null default '',
  starter_code     jsonb not null default '{}'::jsonb,   -- {language: source} (buggy code for Round 2)
  reference_solution jsonb not null default '{}'::jsonb, -- {language: source}  server-side only
  bug_notes        text,                                 -- organiser-only notes about planted bugs
  time_limit_ms    integer not null default 2000,
  memory_limit_kb  integer not null default 262144,
  compare_mode     text not null default 'trim_lines'
                   check (compare_mode in ('exact','trim_lines','tokens','float')),
  float_tolerance  double precision not null default 1e-6,
  max_score        numeric(10,2) not null default 100,
  scoring          text not null default 'weighted' check (scoring in ('weighted','all_or_nothing')),
  created_at       timestamptz not null default now(),
  created_by       uuid,
  unique (problem_id, version)
);
alter table problems add constraint problems_current_version_fk
  foreign key (current_version_id) references problem_versions(id) deferrable initially deferred;

create table test_cases (
  id               uuid primary key default gen_random_uuid(),
  problem_version_id uuid not null references problem_versions(id) on delete cascade,
  seq              integer not null,
  kind             text not null check (kind in ('sample','hidden','edge')),
  input            text not null,
  expected_output  text not null,
  weight           numeric(8,2) not null default 1 check (weight >= 0),
  explanation      text,
  unique (problem_version_id, seq)
);

-- ---------------------------------------------------------------------------
-- Submissions and durable evaluation queue
-- ---------------------------------------------------------------------------
create table submissions (
  id               uuid primary key default gen_random_uuid(),
  round_id         uuid not null references rounds(id) on delete restrict,
  problem_id       uuid not null references problems(id) on delete restrict,
  problem_version_id uuid not null references problem_versions(id) on delete restrict,
  team_id          uuid not null references teams(id) on delete restrict,
  user_id          uuid references users(id),
  kind             text not null check (kind in ('run','submit')),
  language         text not null,
  source           text not null,
  source_sha256    text not null,
  custom_input     text,
  idempotency_key  text not null,
  status           text not null default 'queued'
                   check (status in ('queued','running','completed','infra_error','cancelled','invalidated')),
  verdict          text check (verdict in ('accepted','partial','wrong_answer','compile_error','runtime_error',
                                            'time_limit','memory_limit','infra_error','manual')),
  score            numeric(10,2),
  passed_count     integer,
  total_count      integer,
  compile_output   text,
  submitted_at     timestamptz not null default now(),   -- server receipt time (deadline check)
  evaluated_at     timestamptz,
  invalidated_reason text,
  manual_override  boolean not null default false,
  unique (team_id, idempotency_key)
);
create index submissions_team_round on submissions (round_id, team_id, problem_id, submitted_at);
create index submissions_status on submissions (status) where status in ('queued','running','infra_error');

create table submission_tests (
  id               uuid primary key default gen_random_uuid(),
  submission_id    uuid not null references submissions(id) on delete cascade,
  test_case_id     uuid references test_cases(id),       -- null for custom input runs
  seq              integer not null,
  kind             text not null,                        -- sample | hidden | edge | custom
  weight           numeric(8,2) not null default 1,
  judge_token      text,
  judge_status_id  integer,
  verdict          text,
  passed           boolean,
  time_ms          integer,
  memory_kb        integer,
  stdout           text,     -- truncated; never returned for hidden/edge tests
  stderr           text,     -- truncated; never returned for hidden/edge tests
  unique (submission_id, seq)
);

create table eval_jobs (
  id               uuid primary key default gen_random_uuid(),
  submission_id    uuid not null unique references submissions(id) on delete cascade,
  status           text not null default 'pending'
                   check (status in ('pending','processing','done','failed','dead','cancelled')),
  priority         smallint not null default 5,          -- lower = sooner (runs before submits? configurable)
  attempts         integer not null default 0,
  max_attempts     integer not null default 6,
  run_after        timestamptz not null default now(),
  locked_at        timestamptz,
  locked_by        text,
  last_error       text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index eval_jobs_ready on eval_jobs (priority, run_after) where status in ('pending','processing');

create table code_drafts (
  round_id         uuid not null references rounds(id) on delete cascade,
  team_id          uuid not null references teams(id) on delete restrict,
  problem_id       uuid not null references problems(id) on delete cascade,
  language         text not null,
  source           text not null,
  updated_at       timestamptz not null default now(),
  updated_by       uuid references users(id),
  primary key (round_id, team_id, problem_id, language)
);

-- ---------------------------------------------------------------------------
-- Round 3 — Blind coding assignments
-- ---------------------------------------------------------------------------
create table blind_assignments (
  round_id         uuid not null references rounds(id) on delete cascade,
  team_id          uuid not null references teams(id) on delete restrict,
  participant_id   uuid references users(id),
  language         text not null,
  problem_id       uuid not null references problems(id),
  method           text not null check (method in ('physical','digital')),
  assigned_by      uuid references users(id),
  assigned_at      timestamptz not null default now(),
  primary key (round_id, team_id)
);

-- ---------------------------------------------------------------------------
-- Manual / rubric evaluation (Round 3 handwritten, Round 4, sprint manual)
-- ---------------------------------------------------------------------------
create table manual_evaluations (
  id               uuid primary key default gen_random_uuid(),
  round_id         uuid not null references rounds(id) on delete cascade,
  team_id          uuid not null references teams(id) on delete restrict,
  item_key         text not null default 'main',          -- e.g. listing id
  evaluator_id     uuid not null references users(id),
  scores           jsonb not null default '{}'::jsonb,    -- {criterion: points}
  total            numeric(10,2) not null default 0,
  comments         text,
  status           text not null default 'draft' check (status in ('draft','final')),
  revision         integer not null default 1,
  finalised_at     timestamptz,
  updated_at       timestamptz not null default now(),
  unique (round_id, team_id, item_key, evaluator_id)
);

create table manual_evaluation_history (
  id               uuid primary key default gen_random_uuid(),
  evaluation_id    uuid not null references manual_evaluations(id) on delete cascade,
  revision         integer not null,
  scores           jsonb not null,
  total            numeric(10,2) not null,
  status           text not null,
  reason           text,
  changed_by       uuid not null references users(id),
  changed_at       timestamptz not null default now()
);

create table evaluator_assignments (
  round_id         uuid not null references rounds(id) on delete cascade,
  team_id          uuid not null references teams(id) on delete restrict,
  evaluator_id     uuid not null references users(id),
  primary key (round_id, team_id, evaluator_id)
);

-- ---------------------------------------------------------------------------
-- Round 5 — Relay coding
-- ---------------------------------------------------------------------------
create table relay_sessions (
  round_id         uuid not null references rounds(id) on delete cascade,
  team_id          uuid not null references teams(id) on delete restrict,
  language         text not null,
  code             text not null default '',
  version          integer not null default 0,
  schedule         jsonb not null,                 -- [{slot, user_id}]
  manual_slot      integer,                        -- organiser-controlled hand-off override
  last_snapshot_slot integer,
  lease_user_id    uuid references users(id),
  lease_expires_at timestamptz,
  workstation_mode boolean not null default false,
  updated_at       timestamptz not null default now(),
  updated_by       uuid references users(id),
  primary key (round_id, team_id)
);

create table relay_revisions (
  id               uuid primary key default gen_random_uuid(),
  round_id         uuid not null,
  team_id          uuid not null,
  version          integer not null,
  code             text not null,
  user_id          uuid references users(id),
  reason           text not null check (reason in ('save','handoff','phase','final','restore')),
  phase            text,
  slot             integer,
  created_at       timestamptz not null default now(),
  foreign key (round_id, team_id) references relay_sessions(round_id, team_id) on delete cascade
);
create index relay_revisions_session on relay_revisions (round_id, team_id, created_at);

-- ---------------------------------------------------------------------------
-- Scores: materialised per-round component scores + append-only ledger
-- ---------------------------------------------------------------------------
create table round_scores (
  round_id         uuid not null references rounds(id) on delete cascade,
  team_id          uuid not null references teams(id) on delete restrict,
  component        text not null,                  -- 'quiz', problem slug, 'manual:main', ...
  points           numeric(10,2) not null,
  pending          boolean not null default false, -- evaluation still in flight
  source_kind      text not null,                  -- quiz_result | submission | manual | none
  source_id        text,
  detail           jsonb not null default '{}'::jsonb,
  computed_at      timestamptz not null default now(),
  primary key (round_id, team_id, component)
);

create table score_adjustments (
  id               uuid primary key default gen_random_uuid(),
  round_id         uuid not null references rounds(id) on delete restrict,
  team_id          uuid not null references teams(id) on delete restrict,
  points           numeric(10,2) not null,
  kind             text not null check (kind in ('correction','penalty','bonus','manual_evaluation')),
  reason           text not null check (length(reason) >= 5),
  created_by       uuid not null references users(id),
  created_at       timestamptz not null default now(),
  voided_at        timestamptz,
  voided_by        uuid references users(id),
  void_reason      text
);

create table score_ledger (
  id               bigint generated always as identity primary key,
  round_id         uuid not null,
  team_id          uuid not null,
  component        text not null,
  old_points       numeric(10,2),
  new_points       numeric(10,2) not null,
  cause            text not null,
  ref              text,
  actor_id         uuid,
  created_at       timestamptz not null default now()
);
create index score_ledger_team on score_ledger (team_id, created_at);

create table tie_resolutions (
  id               uuid primary key default gen_random_uuid(),
  ordered_team_ids jsonb not null,                 -- final order of a tied group
  method           text not null,
  note             text not null,
  created_by       uuid not null references users(id),
  created_at       timestamptz not null default now(),
  voided_at        timestamptz
);

-- ---------------------------------------------------------------------------
-- Communication & operations
-- ---------------------------------------------------------------------------
create table announcements (
  id               uuid primary key default gen_random_uuid(),
  body             text not null,
  severity         text not null default 'info' check (severity in ('info','warning','critical')),
  audience         text not null default 'all' check (audience in ('all','participants','staff')),
  pinned           boolean not null default false,
  created_by       uuid references users(id),
  created_at       timestamptz not null default now(),
  retracted_at     timestamptz
);

create table incidents (
  id               uuid primary key default gen_random_uuid(),
  title            text not null,
  details          text not null default '',
  severity         text not null default 'minor' check (severity in ('minor','major','critical')),
  round_id         uuid references rounds(id),
  team_id          uuid references teams(id),
  action_taken     text,
  created_by       uuid references users(id),
  created_at       timestamptz not null default now(),
  resolved_at      timestamptz,
  resolved_by      uuid references users(id)
);

create table audit_events (
  id               bigint generated always as identity primary key,
  actor_id         uuid,
  actor_role       text,
  action           text not null,
  target_type      text,
  target_id        text,
  data             jsonb not null default '{}'::jsonb,
  ip               text,
  created_at       timestamptz not null default now()
);
create index audit_events_created on audit_events (created_at desc);

create table worker_heartbeats (
  worker_id        text primary key,
  last_beat_at     timestamptz not null default now(),
  info             jsonb not null default '{}'::jsonb
);

insert into competition (id) values (1) on conflict do nothing;
