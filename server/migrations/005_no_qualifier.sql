-- The qualifier quiz is not part of ANVAY. Its round goes, with its questions, entries and scores
-- (cascade). If anything was ever submitted, adjusted or logged against it, it is only disabled.
delete from rounds r where r.key = 'qualifier'
  and not exists (select 1 from submissions s where s.round_id = r.id)
  and not exists (select 1 from score_adjustments a where a.round_id = r.id)
  and not exists (select 1 from incidents i where i.round_id = r.id);
update rounds set enabled = false where key = 'qualifier';

update competition set config = jsonb_set(config, '{qualification,method}', '"none"')
  where config #>> '{qualification,method}' = 'qualifier_quiz';
