-- Rollback of 20261227_funktionen: fits_plan_slot as in 20261105, trigger and column removed (can_drive / sprinter_experience stay)
create or replace function public.fits_plan_slot(p_week uuid, p_key text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.plan_shifts s, jsonb_array_elements(coalesce(s.open_slots, '[]'::jsonb)) o
     where s.week_id = p_week and s.key = p_key
       and case coalesce(o->>'role', 'MA')
             when 'AL' then (select public.app_role()) in ('AL', 'PL', 'Admin')
             when 'Fahrer' then exists (select 1 from public.app_users where id = (select auth.uid()) and can_drive)
             else true
           end);
$$;
drop trigger if exists app_users_functions_sync on public.app_users;
drop function if exists public.app_users_functions_sync();
alter table public.app_users drop constraint if exists app_users_functions_valid;
alter table public.app_users drop column if exists functions;
