-- Rollback of 20261222_personalteam: policies and attendance_alerts as in 20261210/20261212, flag removed.
create or replace function public.attendance_alerts(p_days integer default 14)
returns table (id uuid, protocol_id uuid, status text, name text, user_id uuid, date date, job_no text, project text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select a.id, a.protocol_id, a.status, coalesce(u.full_name, a.temp_worker_name), a.user_id, p.date, p.job_no, pr.name, a.created_at
    from public.protocol_attendance a
    join public.protocols p on p.id = a.protocol_id
    left join public.projects pr on pr.id = p.project_id
    left join public.app_users u on u.id = a.user_id
   where (public.sees_plan_interest() or (select public.app_role()) = 'PL')
     and a.status in ('abgesagt', 'krank', 'nicht_erschienen')
     and a.created_at > now() - make_interval(days => least(greatest(coalesce(p_days, 14), 1), 90))
   order by p.date desc, a.created_at desc
   limit 100;
$$;
drop policy if exists rls_protocol_attendance_select on public.protocol_attendance;
create policy rls_protocol_attendance_select on public.protocol_attendance for select to authenticated
  using ((select public.app_role()) in ('AL', 'PL', 'Buchhaltung', 'Admin'));
drop policy if exists rls_staff_ratings_select on public.staff_ratings;
create policy rls_staff_ratings_select on public.staff_ratings for select to authenticated
  using (rated_by = (select auth.uid()) or (select public.sees_plan_interest()) or (select public.app_role()) = 'PL');
drop trigger if exists app_users_personalteam_admin_only on public.app_users;
drop function if exists public.personalteam_admin_only();
drop function if exists public.is_personalteam();
alter table public.app_users drop column if exists personalteam;
