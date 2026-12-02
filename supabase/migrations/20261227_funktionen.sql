-- Mehrere Funktionen pro Person (Briefing: „Kacper ist AL und Fahrer“): app_users.functions = what someone can do,
-- any of Hand, Senior Hand, AL, Fahrer, Sprinter. The app role (rights) stays one. Used for filters, who may apply for
-- which open slot, and the default function in the Protokoll.
-- can_drive („Kann Fahrer“) and sprinter_experience stay and are kept equal to the Fahrer / Sprinter entries in both
-- directions, so every rule that reads them (Wochenplan, ask-shift, the live app editing „Kann Fahrer“) keeps working.
-- fits_plan_slot: an AL slot also fits someone with the function AL.
-- Rollback: supabase/rollback/20261227_funktionen_rollback.sql. Check: supabase/tests/funktionen_check.sql.

alter table public.app_users add column if not exists functions text[] not null default '{}';
alter table public.app_users drop constraint if exists app_users_functions_valid;
alter table public.app_users add constraint app_users_functions_valid
  check (functions <@ array['Hand', 'Senior Hand', 'AL', 'Fahrer', 'Sprinter']::text[]);

create or replace function public.app_users_functions_sync() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.functions is distinct from old.functions then
    new.can_drive := 'Fahrer' = any(new.functions);
    new.sprinter_experience := 'Sprinter' = any(new.functions);
  else
    if new.can_drive is distinct from old.can_drive then
      new.functions := case when new.can_drive then array_append(array_remove(new.functions, 'Fahrer'), 'Fahrer') else array_remove(new.functions, 'Fahrer') end;
    end if;
    if new.sprinter_experience is distinct from old.sprinter_experience then
      new.functions := case when new.sprinter_experience then array_append(array_remove(new.functions, 'Sprinter'), 'Sprinter') else array_remove(new.functions, 'Sprinter') end;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.app_users_functions_sync() from public, anon, authenticated;

-- Start values from what is known (before the trigger, so the old flags are read, not overwritten)
update public.app_users set functions = array_remove(array[
    case when role in ('MA', 'AL') then 'Hand' end,
    case when role = 'AL' then 'AL' end,
    case when can_drive then 'Fahrer' end,
    case when sprinter_experience then 'Sprinter' end]::text[], null)
  where functions = '{}';

drop trigger if exists app_users_functions_sync on public.app_users;
create trigger app_users_functions_sync before insert or update of functions, can_drive, sprinter_experience on public.app_users
  for each row execute function public.app_users_functions_sync();

create or replace function public.fits_plan_slot(p_week uuid, p_key text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.plan_shifts s, jsonb_array_elements(coalesce(s.open_slots, '[]'::jsonb)) o
     where s.week_id = p_week and s.key = p_key
       and case coalesce(o->>'role', 'MA')
             when 'AL' then (select public.app_role()) in ('AL', 'PL', 'Admin')
                            or exists (select 1 from public.app_users where id = (select auth.uid()) and 'AL' = any(functions))
             when 'Fahrer' then exists (select 1 from public.app_users where id = (select auth.uid()) and can_drive)
             else true
           end);
$$;
