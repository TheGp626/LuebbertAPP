-- Personalteam (Briefing 26.11.2026: Jenni, Kacper, Daniel): gets every staff alert (No-Show, krank, Absage < 24 h) and
-- sees attendance and internal ratings, whatever their app role (Daniel is MA). Separate from „Personaler“
-- (plan_interest_viewer / plans_week), which also plans the week and is on for several PLs.
-- Only Admin sets the flag (checked here, the app shows the switch to Admin only); the service role may as well.
-- Rollback: supabase/rollback/20261222_personalteam_rollback.sql. Check: supabase/tests/personalteam_check.sql.

alter table public.app_users add column if not exists personalteam boolean not null default false;

create or replace function public.is_personalteam() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.app_users where id = (select auth.uid()) and is_active is not false and personalteam);
$$;
revoke all on function public.is_personalteam() from public, anon;
grant execute on function public.is_personalteam() to authenticated;

create or replace function public.personalteam_admin_only() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.personalteam is distinct from old.personalteam and (select auth.uid()) is not null
     and (select public.app_role()) is distinct from 'Admin' then
    raise exception 'forbidden: personalteam' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
revoke all on function public.personalteam_admin_only() from public, anon, authenticated;
drop trigger if exists app_users_personalteam_admin_only on public.app_users;
create trigger app_users_personalteam_admin_only before update of personalteam on public.app_users
  for each row execute function public.personalteam_admin_only();

-- Attendance: AL/PL/Buchhaltung/Admin as before, plus the Personalteam
drop policy if exists rls_protocol_attendance_select on public.protocol_attendance;
create policy rls_protocol_attendance_select on public.protocol_attendance for select to authenticated
  using ((select public.app_role()) in ('AL', 'PL', 'Buchhaltung', 'Admin') or (select public.is_personalteam()));

-- Internal ratings: as before, plus the Personalteam
drop policy if exists rls_staff_ratings_select on public.staff_ratings;
create policy rls_staff_ratings_select on public.staff_ratings for select to authenticated
  using (rated_by = (select auth.uid()) or (select public.sees_plan_interest()) or (select public.app_role()) = 'PL'
         or (select public.is_personalteam()));

-- The „Abwesend“ box on Heute: as before, plus the Personalteam
create or replace function public.attendance_alerts(p_days integer default 14)
returns table (id uuid, protocol_id uuid, status text, name text, user_id uuid, date date, job_no text, project text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select a.id, a.protocol_id, a.status, coalesce(u.full_name, a.temp_worker_name), a.user_id, p.date, p.job_no, pr.name, a.created_at
    from public.protocol_attendance a
    join public.protocols p on p.id = a.protocol_id
    left join public.projects pr on pr.id = p.project_id
    left join public.app_users u on u.id = a.user_id
   where (public.sees_plan_interest() or (select public.app_role()) = 'PL' or public.is_personalteam())
     and a.status in ('abgesagt', 'krank', 'nicht_erschienen')
     and a.created_at > now() - make_interval(days => least(greatest(coalesce(p_days, 14), 1), 90))
   order by p.date desc, a.created_at desc
   limit 100;
$$;
revoke all on function public.attendance_alerts(integer) from public, anon;
grant execute on function public.attendance_alerts(integer) to authenticated;
