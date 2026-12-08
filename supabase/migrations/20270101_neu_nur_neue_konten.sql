-- „Neu“ only for new accounts (Wunsch 03.12.2026): plan_badges also returns app_users.created_at, so old accounts with
-- few shifts in the app (they worked before it) are no longer marked new. Rule in js/planen.js pnBadgeOf.
-- Rollback: supabase/rollback/20270101_neu_nur_neue_konten_rollback.sql (back to 20261230_plan_stufen).
-- Check: supabase/tests/plan_stufen_check.sql.

drop function if exists public.plan_badges(uuid[]); -- the returned columns change
create function public.plan_badges(p_ids uuid[])
returns table(user_id uuid, pay_levels jsonb, shifts integer, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select u.id,
         coalesce((select jsonb_agg(e - 'probation_until') from jsonb_array_elements(
           case when jsonb_typeof(u.pay_levels) = 'array' then u.pay_levels else '[]'::jsonb end) e), '[]'::jsonb),
         (select count(*)::int from public.shifts s where s.user_id = u.id),
         u.created_at
    from public.app_users u
   where u.id = any (coalesce(p_ids, '{}')) and (select auth.uid()) is not null;
$$;
revoke all on function public.plan_badges(uuid[]) from public, anon;
grant execute on function public.plan_badges(uuid[]) to authenticated, service_role;
