-- Gaps found in the third audit round of 08.12.2026.
-- 1. Role Admin: only PL was limited (app_users_pl_guard). Buchhaltung may edit app_users, so it could set its own role
--    to Admin, or make any account Admin (e.g. a new MA account whose first PIN it picked itself, no admin password needed
--    for MA). Now only an Admin gives or takes the role Admin; everything else Buchhaltung does with accounts stays.
-- 2. protocols_first_mail: send-protocol-mail claims the send by setting mailed_at, which set first_mailed_at; a failed
--    first send puts mailed_at back to null but first_mailed_at stayed, so every later edit marked the never-sent protocol
--    "nach Versand geändert". mailed_at back to null now clears first_mailed_at and changed_after_mail_at too.
-- 3. order_slots() / planner_order_phases(): a date like 2026-13-45 in one parsed Bestätigung passes the ISO regex, and
--    its ::date cast failed the whole RPC (no open shifts for anybody). The day shift now uses iso_day(), which gives
--    null for an invalid date; that phase keeps the end time as parsed.
-- 4. app_users_functions_sync: on INSERT the flags were taken from functions only, so an (old) app inserting
--    can_drive / sprinter_experience = true with functions empty lost them. On INSERT a set flag now adds its function.
-- Rollback: supabase/rollback/20270110_audit_runde_3_rollback.sql. Check: supabase/tests/audit_runde_3_check.sql.

-- 1.
create or replace function public.app_users_admin_role_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  claims jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
begin
  if auth.uid() is null or claims ->> 'role' = 'service_role' or public.app_role() = 'Admin' then return new; end if;
  if (tg_op = 'INSERT' and new.role = 'Admin')
     or (tg_op = 'UPDATE' and new.role is distinct from old.role and 'Admin' in (new.role, old.role)) then
    raise exception 'Die Rolle Admin kann nur ein Admin vergeben oder entziehen' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
revoke execute on function public.app_users_admin_role_guard() from public, anon, authenticated;
drop trigger if exists app_users_admin_role_guard on public.app_users;
create trigger app_users_admin_role_guard before insert or update of role on public.app_users
  for each row execute function public.app_users_admin_role_guard();

-- 2.
create or replace function public.protocols_first_mail() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.mailed_at is null then
    -- a released send claim (failed first mail): never mailed
    new.first_mailed_at := null;
    new.changed_after_mail_at := null;
    return new;
  end if;
  if old.first_mailed_at is null then new.first_mailed_at := new.mailed_at; end if;
  if old.first_mailed_at is not null then new.first_mailed_at := old.first_mailed_at; end if;
  return new;
end $$;

-- 3.
create or replace function public.iso_day(t text) returns date
language plpgsql immutable set search_path = public as $$
begin
  return left(t, 10)::date;
exception when others then
  return null;
end $$;

do $$
declare f text; def text; nd text;
begin
  foreach f in array array['public.order_slots()', 'public.planner_order_phases()'] loop
    def := pg_get_functiondef(f::regprocedure);
    if position('public.iso_day(' in def) > 0 then continue; end if;
    nd := replace(def, 'to_char(left(r.en0, 10)::date + (r.d - left(r.st0, 10)::date), ''YYYY-MM-DD'') || substr(r.en0, 11)',
      'coalesce(to_char(public.iso_day(r.en0) + (r.d - public.iso_day(r.st0)), ''YYYY-MM-DD'') || substr(r.en0, 11), r.en0)');
    if nd = def then raise exception '%: date cast anchor not found', f; end if;
    execute nd;
  end loop;
end $$;

-- 4.
create or replace function public.app_users_functions_sync() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if coalesce(new.can_drive, false) then new.functions := array_append(array_remove(new.functions, 'Fahrer'), 'Fahrer'); end if;
    if coalesce(new.sprinter_experience, false) then new.functions := array_append(array_remove(new.functions, 'Sprinter'), 'Sprinter'); end if;
  end if;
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
