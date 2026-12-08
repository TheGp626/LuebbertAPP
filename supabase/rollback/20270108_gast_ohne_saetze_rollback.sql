drop policy if exists rls_app_settings_select on public.app_settings;
create policy rls_app_settings_select on public.app_settings for select to authenticated using (true);

create or replace function public.plan_badges(p_ids uuid[])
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
