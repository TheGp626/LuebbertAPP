-- „Ich bin da / Ich gehe“ (Jenni, 03.12.2026): a crew member taps on Heute when arriving and leaving; the AL's protocol
-- fills empty start/end times of that person from it (rounded to 15 min). One row per person and plan day.
-- Only until the protocol is out: once a sent protocol of that day has a shift of the person, no more taps.
-- The protocol keeps the times, so rows go away after 14 days (cron 'checkins-cleanup').
-- Rollback: supabase/rollback/20261231_checkins_rollback.sql. Check: supabase/tests/checkins_check.sql.

create table if not exists public.checkins (
  user_id uuid not null references public.app_users(id) on delete cascade,
  day date not null,
  came_at timestamptz,
  left_at timestamptz,
  primary key (user_id, day)
);
alter table public.checkins enable row level security;
grant select, insert, update on public.checkins to authenticated;

-- true while no sent protocol of that day holds a shift of the person
create or replace function public.checkin_open(p_user uuid, p_day date)
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.shifts s join public.protocols p on p.id = s.protocol_id
                      where s.user_id = p_user and p.date = p_day);
$$;
revoke all on function public.checkin_open(uuid, date) from public, anon;
grant execute on function public.checkin_open(uuid, date) to authenticated, service_role;

drop policy if exists rls_checkins_select on public.checkins;
create policy rls_checkins_select on public.checkins for select to authenticated
  using (user_id = (select auth.uid()) or (select public.app_role()) in ('AL', 'PL', 'Admin'));
drop policy if exists rls_checkins_insert on public.checkins;
create policy rls_checkins_insert on public.checkins for insert to authenticated
  with check (user_id = (select auth.uid()) and public.checkin_open(user_id, day));
drop policy if exists rls_checkins_update on public.checkins;
create policy rls_checkins_update on public.checkins for update to authenticated
  using (user_id = (select auth.uid()) and public.checkin_open(user_id, day))
  with check (user_id = (select auth.uid()) and public.checkin_open(user_id, day));

-- The testing database has no pg_cron: there the job is skipped
do $do$ begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule('checkins-cleanup', '20 0 * * *',
      $$delete from public.checkins where day < (now() at time zone 'Europe/Berlin')::date - 14$$);
  end if;
end $do$;
