-- Rollback of 20261228_personalteam_eins: guard and insert trigger as in 20261204 (personalteam separate again; data stays)
create or replace function public.app_users_plans_week_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  claims jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
begin
  if new.plan_interest_viewer is distinct from old.plan_interest_viewer then new.plans_week := new.plan_interest_viewer;
  elsif new.plans_week is distinct from old.plans_week then new.plan_interest_viewer := new.plans_week;
  end if;
  if new.plans_week is not distinct from old.plans_week then return new; end if;
  if auth.uid() is null or claims ->> 'role' = 'service_role' or public.app_role() = 'Admin' then return new; end if;
  raise exception '„Planung“ kann nur ein Admin ändern' using errcode = 'insufficient_privilege';
end $$;
create or replace function public.app_users_planung_insert() returns trigger
language plpgsql set search_path = public as $$
begin
  new.plans_week := coalesce(new.plans_week, false) or coalesce(new.plan_interest_viewer, false);
  new.plan_interest_viewer := new.plans_week;
  return new;
end $$;
