-- Status „pausiert“ mit Rückkehrdatum (Jenni, Briefing 26.11.2026): app_users.paused_until. Until that day (inclusive) the
-- person stays active (Aufbewahrung, logins) but is no candidate: availability_people() leaves them out, so they are not
-- shown as „hat Zeit“ and cannot be asked (ask-shift); the app keeps them off „Lange kein Einsatz“.
-- Rollback: supabase/rollback/20261217_pausiert_rollback.sql. Check: supabase/tests/pausiert_check.sql.
alter table public.app_users add column if not exists paused_until date;

create or replace function public.availability_people()
returns table(id uuid, full_name text)
language sql stable security definer set search_path = public as $$
  select u.id, u.full_name from public.app_users u
  where (select public.sees_plan_interest())
    and u.is_active is not false and u.role <> 'Gast'
    and (u.paused_until is null or u.paused_until < (now() at time zone 'Europe/Berlin')::date)
    and (u.availability_enabled
         or coalesce((select s.value = 'true'::jsonb from public.app_settings s where s.key = 'availability_for_all'), false))
  order by u.full_name;
$$;
revoke all on function public.availability_people() from public, anon;
grant execute on function public.availability_people() to authenticated;
