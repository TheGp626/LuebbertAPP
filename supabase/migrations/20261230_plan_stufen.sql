-- Stufe und „Neu“ im Besetzungsplaner (Jenni, 03.12.2026): the board colours each person by Stufe and marks new people.
-- plan_badges(p_ids) gives, for the people asked about, only pay_levels (Stufe history, no money) and how many shifts they
-- have had. Same readers as minors_among: who plans the week, AL/PL/Buchhaltung/Admin.
-- Rollback: supabase/rollback/20261230_plan_stufen_rollback.sql. Check: supabase/tests/plan_stufen_check.sql.

create or replace function public.plan_badges(p_ids uuid[])
returns table(user_id uuid, pay_levels jsonb, shifts integer) language sql stable security definer set search_path = public as $$
  select u.id, u.pay_levels, (select count(*)::int from public.shifts s where s.user_id = u.id)
    from public.app_users u
   where u.id = any (coalesce(p_ids, '{}'))
     and ((select public.sees_plan_interest()) or (select public.app_role()) in ('AL', 'PL', 'Buchhaltung', 'Admin'));
$$;

revoke all on function public.plan_badges(uuid[]) from public, anon;
grant execute on function public.plan_badges(uuid[]) to authenticated, service_role;
