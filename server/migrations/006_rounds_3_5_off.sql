-- Rounds 3 (Blind Coding) and 5 (Relay) may not run on the website. Switched off until decided:
-- they disappear from team dashboards and the leaderboard. Admin → Rounds switches them back on.
update rounds set enabled = false where key in ('r3', 'r5') and status = 'draft';
