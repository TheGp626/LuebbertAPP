-- „Personaler“ and „Personalteam“ are one switch (Patryk 02.12.2026): whoever plans the week also gets the staff alerts.
-- The three columns stay (plans_week, plan_interest_viewer are read by many policies and by the live app) and are kept
-- equal by the existing guard trigger; any of them changing sets the other two. Only Admin (or the service role) may change
-- them, as before. Data, run once per project after this (not part of the migration):
--   live:    only the Personalteam of the briefing keeps it →
--            update public.app_users set personalteam = full_name in ('Jennifer Wolf', 'Kacper Tomen', 'Daniel Rex');
--   testing: planners keep it → update public.app_users set personalteam = plans_week where personalteam is distinct from plans_week;
-- Rollback: supabase/rollback/20261228_personalteam_eins_rollback.sql.

create or replace function public.app_users_plans_week_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  claims jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
begin
  if new.personalteam is distinct from old.personalteam then
    new.plan_interest_viewer := new.personalteam; new.plans_week := new.personalteam;
  elsif new.plan_interest_viewer is distinct from old.plan_interest_viewer then
    new.plans_week := new.plan_interest_viewer; new.personalteam := new.plan_interest_viewer;
  elsif new.plans_week is distinct from old.plans_week then
    new.plan_interest_viewer := new.plans_week; new.personalteam := new.plans_week;
  end if;
  if new.plans_week is not distinct from old.plans_week and new.personalteam is not distinct from old.personalteam then return new; end if;
  if auth.uid() is null or claims ->> 'role' = 'service_role' or public.app_role() = 'Admin' then return new; end if;
  raise exception '„Personalteam“ kann nur ein Admin ändern' using errcode = 'insufficient_privilege';
end $$;

create or replace function public.app_users_planung_insert() returns trigger
language plpgsql set search_path = public as $$
begin
  new.plans_week := coalesce(new.plans_week, false) or coalesce(new.plan_interest_viewer, false) or coalesce(new.personalteam, false);
  new.plan_interest_viewer := new.plans_week;
  new.personalteam := new.plans_week;
  return new;
end $$;
