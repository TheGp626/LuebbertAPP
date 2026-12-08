-- Rollback of 20261217_pausiert: availability_people() as in 20261106_verfuegbarkeit, column dropped.
create or replace function public.availability_people()
returns table(id uuid, full_name text)
language sql stable security definer set search_path = public as $$
  select u.id, u.full_name from public.app_users u
  where (select public.sees_plan_interest())
    and u.is_active is not false and u.role <> 'Gast'
    and (u.availability_enabled
         or coalesce((select s.value = 'true'::jsonb from public.app_settings s where s.key = 'availability_for_all'), false))
  order by u.full_name;
$$;
revoke all on function public.availability_people() from public, anon;
grant execute on function public.availability_people() to authenticated;
alter table public.app_users drop column if exists paused_until;
