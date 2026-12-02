-- Rollback of 20261229_fahrertag (the guard keeps the approves_drivers branch harmlessly until 20261209 is re-run;
-- re-run supabase/migrations/20261209_nachgetragen_sperre.sql's guard function to restore it exactly)
drop function if exists public.approve_driver_days(uuid[]);
drop function if exists public.driver_days_pending(integer);
drop policy if exists rls_shifts_update_own_open on public.shifts;
create or replace function public.personalteam_admin_only() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.personalteam is distinct from old.personalteam and (select auth.uid()) is not null
     and (select public.app_role()) is distinct from 'Admin' then
    raise exception 'forbidden: personalteam' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
drop trigger if exists app_users_personalteam_admin_only on public.app_users;
create trigger app_users_personalteam_admin_only before update of personalteam on public.app_users
  for each row execute function public.personalteam_admin_only();
alter table public.app_users drop column if exists approves_drivers cascade;
drop function if exists public.approves_drivers();
alter table public.shifts drop constraint if exists shifts_stops_valid, drop constraint if exists shifts_vehicle_len;
alter table public.shifts drop column if exists stops, drop column if exists vehicle;
drop function if exists public.valid_stops(jsonb);
