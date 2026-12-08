-- PIN lockout without holes (audit 08.12.2026). Before: the lock was read first and a failure counted only after the
-- sign-in, so 200 parallel requests got 200 guesses; and the counter went back to 0 with every 15-min lock, so one
-- account allowed 480 guesses a day, spread over all names about 72,000.
-- Now pin-login / pin-change call pin_attempt_begin BEFORE checking a PIN: it counts the try under a row lock and refuses
-- once 5 tries are used up. A wrong PIN calls pin_attempt_failed, which locks after the 5th. Each further lock of the
-- same account lasts twice as long (15, 30, 60 min … up to 24 h) until a correct PIN (row deleted). Over the whole app,
-- more than 50 wrong PINs in one hour make every PIN login wait 10 min (guessing spread over all names).
-- Gast (no PIN) is not affected. The old pin_register_failure stays for functions not yet redeployed.
-- Rollback: supabase/rollback/20270106_pin_sperre_atomar_rollback.sql. Check: supabase/tests/pin_sperre_atomar_check.sql.

alter table public.pin_lockouts add column if not exists lock_count int not null default 0;

create table if not exists public.pin_fail_log (at timestamptz not null default now());
create index if not exists pin_fail_log_at on public.pin_fail_log (at);
alter table public.pin_fail_log enable row level security;
revoke all on public.pin_fail_log from public, anon, authenticated;

-- Locks r's account now; each lock twice as long as the one before, at most 24 h
create or replace function public.pin_lock_now(p_user_id uuid, p_lock_min int)
returns public.pin_lockouts
language sql security definer set search_path = public as $$
  update public.pin_lockouts set failed_count = 0, lock_count = lock_count + 1,
    locked_until = now() + make_interval(mins => least(p_lock_min * power(2, least(lock_count, 10))::int, 1440))
   where user_id = p_user_id returning *;
$$;

create or replace function public.pin_attempt_begin(p_user_id uuid, p_max int, p_lock_min int, p_global_max int default 50)
returns public.pin_lockouts
language plpgsql security definer set search_path = public as $$
declare r public.pin_lockouts;
begin
  insert into public.pin_lockouts (user_id) values (p_user_id) on conflict (user_id) do nothing;
  select * into r from public.pin_lockouts where user_id = p_user_id for update;
  if r.locked_until > now() then return r; end if;
  if (select count(*) from public.pin_fail_log where at > now() - interval '1 hour') >= p_global_max then
    r.locked_until := now() + interval '10 minutes'; -- not stored: nobody's own lock grows from this
    return r;
  end if;
  if r.failed_count >= p_max then return public.pin_lock_now(p_user_id, p_lock_min); end if; -- tries used up (e.g. sign-ins that errored)
  update public.pin_lockouts set failed_count = failed_count + 1, locked_until = null where user_id = p_user_id returning * into r;
  return r;
end $$;

create or replace function public.pin_attempt_failed(p_user_id uuid, p_max int, p_lock_min int)
returns public.pin_lockouts
language plpgsql security definer set search_path = public as $$
declare r public.pin_lockouts;
begin
  insert into public.pin_fail_log default values;
  delete from public.pin_fail_log where at < now() - interval '1 day';
  select * into r from public.pin_lockouts where user_id = p_user_id for update;
  if not found or r.locked_until > now() or r.failed_count < p_max then return r; end if;
  return public.pin_lock_now(p_user_id, p_lock_min);
end $$;

revoke all on function public.pin_lock_now(uuid, int) from public, anon, authenticated;
revoke all on function public.pin_attempt_begin(uuid, int, int, int) from public, anon, authenticated;
revoke all on function public.pin_attempt_failed(uuid, int, int) from public, anon, authenticated;
grant execute on function public.pin_attempt_begin(uuid, int, int, int) to service_role;
grant execute on function public.pin_attempt_failed(uuid, int, int) to service_role;
