-- Rollback of 20261219_push_ruhezeit: pushes are sent at once again (pushTo falls back when the table is missing).
drop table if exists public.push_queue;
