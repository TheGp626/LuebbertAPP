-- Rollback of 20270110_audit_runde_3. Opens the four gaps again: only if one of the fixes breaks something.

-- 1.
drop trigger if exists app_users_admin_role_guard on public.app_users;
drop function if exists public.app_users_admin_role_guard();

-- 2. as in 20261211
create or replace function public.protocols_first_mail() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.mailed_at is not null and old.first_mailed_at is null then new.first_mailed_at := new.mailed_at; end if;
  if old.first_mailed_at is not null then new.first_mailed_at := old.first_mailed_at; end if;
  return new;
end $$;

-- 3. the cast as in 20261109 / 20261205, then the helper
do $$
declare f text; def text; nd text;
begin
  foreach f in array array['public.order_slots()', 'public.planner_order_phases()'] loop
    def := pg_get_functiondef(f::regprocedure);
    nd := replace(def, 'coalesce(to_char(public.iso_day(r.en0) + (r.d - public.iso_day(r.st0)), ''YYYY-MM-DD'') || substr(r.en0, 11), r.en0)',
      'to_char(left(r.en0, 10)::date + (r.d - left(r.st0, 10)::date), ''YYYY-MM-DD'') || substr(r.en0, 11)');
    if nd <> def then execute nd; end if;
  end loop;
end $$;
drop function if exists public.iso_day(text);

-- 4. as in 20261227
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
