-- Fahrertag (Patryk 02.12.2026 for Briefing B4): drivers enter their own day with stops, same day and while driving.
-- 1. shifts.stops: [{ place, from: 'HH:MM'|null, to: 'HH:MM'|null }] (max 30), shifts.vehicle (vehicle type), both optional.
-- 2. Own open, not yet approved manual shifts may be edited by their person (before: only office roles could update).
-- 3. app_users.approves_drivers („Gibt Fahrertage frei“, only Admin sets it): only they approve self-entered Fahrer shifts
--    (Admin and PL keep approving every other nachgetragene shift). They approve with approve_driver_days() and see the
--    open days with driver_days_pending(); both check the flag (Daniel is MA and cannot read other people's shifts).
-- Rollback: supabase/rollback/20261229_fahrertag_rollback.sql. Check: supabase/tests/fahrertag_check.sql.

create or replace function public.valid_stops(v jsonb) returns boolean
language sql immutable as $$
  select v is null or (jsonb_typeof(v) = 'array' and jsonb_array_length(v) <= 30 and not exists (
    select 1 from jsonb_array_elements(v) e
     where jsonb_typeof(e) <> 'object' or char_length(coalesce(e ->> 'place', '')) not between 1 and 80
        or coalesce(e ->> 'from', '') !~ '^(\d{2}:\d{2})?$' or coalesce(e ->> 'to', '') !~ '^(\d{2}:\d{2})?$'));
$$;
alter table public.shifts
  add column if not exists stops jsonb,
  add column if not exists vehicle text;
alter table public.shifts drop constraint if exists shifts_stops_valid;
alter table public.shifts add constraint shifts_stops_valid check (public.valid_stops(stops));
alter table public.shifts drop constraint if exists shifts_vehicle_len;
alter table public.shifts add constraint shifts_vehicle_len check (vehicle is null or char_length(vehicle) between 1 and 40);

alter table public.app_users add column if not exists approves_drivers boolean not null default false;
-- the Admin-only check of personalteam also covers approves_drivers
create or replace function public.personalteam_admin_only() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.personalteam is distinct from old.personalteam or new.approves_drivers is distinct from old.approves_drivers)
     and (select auth.uid()) is not null and (select public.app_role()) is distinct from 'Admin' then
    raise exception 'forbidden: personalteam' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
drop trigger if exists app_users_personalteam_admin_only on public.app_users;
create trigger app_users_personalteam_admin_only before update of personalteam, approves_drivers on public.app_users
  for each row execute function public.personalteam_admin_only();

drop policy if exists rls_shifts_update_own_open on public.shifts;
create policy rls_shifts_update_own_open on public.shifts for update to authenticated
  using (user_id = (select auth.uid()) and protocol_id is null and status = 'offen' and approved_at is null)
  with check (user_id = (select auth.uid()) and protocol_id is null and status = 'offen');

do $$
declare def text := pg_get_functiondef('public.shifts_self_entry_guard()'::regprocedure);
declare nd text;
begin
  if position('approves_drivers' in def) > 0 then return; end if;
  nd := replace(def, 'if r not in (''Admin'', ''PL'') then',
    'if not (case when split_part(coalesce(new.position_role, ''''), '' '', 1) = ''Fahrer'' and new.self_entered
                   then exists (select 1 from public.app_users where id = auth.uid() and approves_drivers and is_active is not false)
                   else r in (''Admin'', ''PL'') end) then');
  if nd = def then raise exception 'shifts_self_entry_guard: approval anchor not found'; end if;
  execute nd;
end $$;

create or replace function public.approves_drivers() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.app_users where id = (select auth.uid()) and approves_drivers and is_active is not false);
$$;
revoke all on function public.approves_drivers() from public, anon;
grant execute on function public.approves_drivers() to authenticated;

create or replace function public.driver_days_pending(p_days integer default 31)
returns table (id uuid, user_id uuid, name text, shift_date date, start_time time, end_time time, pause_mins integer, stops jsonb, vehicle text)
language sql stable security definer set search_path = public as $$
  select s.id, s.user_id, u.full_name, s.shift_date, s.start_time, s.end_time, s.pause_mins, s.stops, s.vehicle
    from public.shifts s join public.app_users u on u.id = s.user_id
   where (select public.approves_drivers()) and s.self_entered and s.approved_at is null and s.protocol_id is null
     and split_part(s.position_role, ' ', 1) = 'Fahrer'
     and s.shift_date >= current_date - least(greatest(coalesce(p_days, 31), 1), 120)
   order by s.shift_date desc, u.full_name limit 200;
$$;
revoke all on function public.driver_days_pending(integer) from public, anon;
grant execute on function public.driver_days_pending(integer) to authenticated;

-- Only finished days (with an end time) can be approved
create or replace function public.approve_driver_days(p_ids uuid[]) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not (select public.approves_drivers()) then raise exception 'forbidden' using errcode = 'insufficient_privilege'; end if;
  update public.shifts set approved_at = now()
   where id = any (coalesce(p_ids, '{}')) and self_entered and approved_at is null and protocol_id is null
     and split_part(position_role, ' ', 1) = 'Fahrer' and end_time is not null;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.approve_driver_days(uuid[]) from public, anon;
grant execute on function public.approve_driver_days(uuid[]) to authenticated;
