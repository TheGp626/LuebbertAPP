-- Rollback of 20270109_audit_rechte. Opens the three gaps again: only if one of the fixes breaks something.

-- 1. back to the Postgres default (EXECUTE for PUBLIC)
grant execute on function public.apply_app_settings(jsonb, uuid) to public;

-- 2. guard as after 20261229
do $$
declare def text := pg_get_functiondef('public.shifts_self_entry_guard()'::regprocedure);
declare nd text;
begin
  nd := replace(def, 'or new.start_time is distinct from old.start_time or new.end_time is distinct from old.end_time
           or new.pause_mins is distinct from old.pause_mins or new.position_role is distinct from old.position_role;',
    'or new.start_time is distinct from old.start_time or new.end_time is distinct from old.end_time;');
  nd := replace(nd, 'new.self_entered := (old.self_entered or (not office and moved and new.user_id = auth.uid())) and new.protocol_id is null;',
    'new.self_entered := old.self_entered and new.protocol_id is null;');
  if nd = def then raise exception 'shifts_self_entry_guard: nothing to roll back'; end if;
  execute nd;
end $$;

-- 3. insert trigger as in 20261228
create or replace function public.app_users_planung_insert() returns trigger
language plpgsql set search_path = public as $$
begin
  new.plans_week := coalesce(new.plans_week, false) or coalesce(new.plan_interest_viewer, false) or coalesce(new.personalteam, false);
  new.plan_interest_viewer := new.plans_week;
  new.personalteam := new.plans_week;
  return new;
end $$;
