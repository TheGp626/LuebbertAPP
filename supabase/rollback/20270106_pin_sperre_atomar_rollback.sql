drop function if exists public.pin_attempt_failed(uuid, int, int);
drop function if exists public.pin_attempt_begin(uuid, int, int, int);
drop function if exists public.pin_lock_now(uuid, int);
drop table if exists public.pin_fail_log;
alter table public.pin_lockouts drop column if exists lock_count;
