-- Rollback of 20270101_neu_nur_neue_konten: back to the function of 20261230_plan_stufen
drop function if exists public.plan_badges(uuid[]);
create or replace function public.plan_badges(p_ids uuid[])
returns table(user_id uuid, pay_levels jsonb, shifts integer) language sql stable security definer set search_path = public as $$
  select u.id,
         coalesce((select jsonb_agg(e - 'probation_until') from jsonb_array_elements(
           case when jsonb_typeof(u.pay_levels) = 'array' then u.pay_levels else '[]'::jsonb end) e), '[]'::jsonb),
         (select count(*)::int from public.shifts s where s.user_id = u.id)
    from public.app_users u
   where u.id = any (coalesce(p_ids, '{}')) and (select auth.uid()) is not null;
$$;

revoke all on function public.plan_badges(uuid[]) from public, anon;
grant execute on function public.plan_badges(uuid[]) to authenticated, service_role;
