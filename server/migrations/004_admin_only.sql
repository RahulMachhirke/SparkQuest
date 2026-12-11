-- Two kinds of account from now on: admin (runs the event) and participant (one login per team).
-- Organisers become admins. Evaluators are switched off and signed out rather than promoted, so
-- nobody gains rights they did not have; Round 4 marks are typed in by an admin.
update users set role = 'admin' where role = 'organiser';
update sessions set revoked_at = now()
  where revoked_at is null and user_id in (select id from users where role = 'evaluator');
update users set role = 'admin', active = false where role = 'evaluator';

alter table users drop constraint if exists users_role_check;
alter table users add constraint users_role_check check (role in ('admin', 'participant'));
