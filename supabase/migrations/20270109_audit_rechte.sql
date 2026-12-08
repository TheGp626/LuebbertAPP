-- Rights gaps found in the second audit round of 08.12.2026.
-- 1. apply_app_settings(changes, actor) is security definer and its EXECUTE was never revoked: Postgres grants a new
--    function to PUBLIC, so the public anon key and every logged-in role (Gast too) could call it directly, past the Admin
--    check of save_app_settings / set_app_settings, change any setting (mail test mode, department addresses, rates) and
--    read every setting (it returns the whole table, also the keys 20270108 hides from Gast). Only those two wrappers call
--    it, as its owner, so they keep working.
-- 2. shifts_self_entry_guard: since 20261229 a person may update their own open manual shift. A shift that was not
--    "nachgetragen" (entered by the office for them, or older than 20261209) stayed unmarked when they changed it, so it
--    could be booked without a Freigabe. Now a non-office change of the own manual shift marks it nachgetragen, and pause
--    and Funktion count as a change like date and times (both change the pay).
-- 3. plans_week / personalteam / approves_drivers are Admin-only on UPDATE, but PL/Buchhaltung could set them on a new
--    account (INSERT) and then pick its first PIN themselves (an MA account needs no admin password).
-- Rollback: supabase/rollback/20270109_audit_rechte_rollback.sql. Check: supabase/tests/audit_rechte_check.sql.

-- 1.
revoke execute on function public.apply_app_settings(jsonb, uuid) from public, anon, authenticated;

-- 2.
do $$
declare def text := pg_get_functiondef('public.shifts_self_entry_guard()'::regprocedure);
declare nd text;
begin
  if position('new.pause_mins is distinct from old.pause_mins' in def) > 0 then return; end if;
  nd := replace(def, 'or new.start_time is distinct from old.start_time or new.end_time is distinct from old.end_time;',
    'or new.start_time is distinct from old.start_time or new.end_time is distinct from old.end_time
           or new.pause_mins is distinct from old.pause_mins or new.position_role is distinct from old.position_role;');
  if nd = def then raise exception 'shifts_self_entry_guard: moved anchor not found'; end if;
  def := nd;
  nd := replace(def, 'new.self_entered := old.self_entered and new.protocol_id is null;',
    'new.self_entered := (old.self_entered or (not office and moved and new.user_id = auth.uid())) and new.protocol_id is null;');
  if nd = def then raise exception 'shifts_self_entry_guard: marker anchor not found'; end if;
  execute nd;
end $$;

-- 3. (same body as 20261228, plus the Admin check)
create or replace function public.app_users_planung_insert() returns trigger
language plpgsql set search_path = public as $$
declare
  claims jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
begin
  new.plans_week := coalesce(new.plans_week, false) or coalesce(new.plan_interest_viewer, false) or coalesce(new.personalteam, false);
  new.plan_interest_viewer := new.plans_week;
  new.personalteam := new.plans_week;
  if (new.plans_week or coalesce(new.approves_drivers, false))
     and auth.uid() is not null and claims ->> 'role' is distinct from 'service_role'
     and public.app_role() is distinct from 'Admin' then
    raise exception '„Personalteam“ und „Gibt Fahrertage frei“ kann nur ein Admin vergeben' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
