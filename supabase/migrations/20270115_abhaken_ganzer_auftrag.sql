-- Material abhaken: die ganze Auftragsbestätigung als eine Liste (Patryk, 11.12.2026).
-- 1. order_event_days(p_job): first and last day (Aufbau/Abbau starts) over all jobs of the Bestätigung that holds p_job.
-- 2. order_check_event(p_job): every job of that Bestätigung with its phase starts and positions (quantity + name only).
--    order_check_group stays as it is for phones still on the old app.
-- 3. order_check_mine: an MA may see and tick every job list of a Bestätigung while its event runs
--    (first day − 1 … last day + 1) when planned on any Wochenplan shift in that time. No venue check.
-- Rollback: supabase/rollback/20270115_abhaken_ganzer_auftrag_rollback.sql. Check: supabase/tests/abhaken_ganzer_auftrag_check.sql.

-- The stored file that holds p_job: an Auftragsbestätigung before a Lieferschein, the newest first (as order_check_items)
create or replace function public.order_event_days(p_job text) returns table(first_day date, last_day date)
language sql stable security definer set search_path = public as $$
  with src as (
    select op.result from public.order_parsed op
      join public.folder_files f on f.id = op.file_id
      cross join lateral jsonb_array_elements(case when jsonb_typeof(op.result -> 'jobs') = 'array' then op.result -> 'jobs' else '[]'::jsonb end) j
     where p_job ~ '^[0-9]{2}-[0-9]{4}\.[0-9]{2}$' and j ->> 'jobNo' = p_job
     order by coalesce(op.result ->> 'kind', '') = 'lieferschein', f.created_at desc, op.parsed_at desc
     limit 1
  ), days as (
    select public.iso_day(j -> ph ->> 'start') as d
      from src cross join lateral jsonb_array_elements(case when jsonb_typeof(src.result -> 'jobs') = 'array' then src.result -> 'jobs' else '[]'::jsonb end) j
      cross join (values ('setup'), ('teardown')) x(ph)
     where split_part(j ->> 'jobNo', '.', 1) = split_part(p_job, '.', 1)
  )
  select min(d), max(d) from days having min(d) is not null
$$;
revoke execute on function public.order_event_days(text) from public, anon;
grant execute on function public.order_event_days(text) to authenticated, service_role;

create or replace function public.order_check_mine(p_list text, p_keys text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.plan_assignments pa join public.plan_shifts ps on ps.id = pa.shift_id
    where pa.user_id = (select auth.uid())
      and ps.date between current_date - 1 and current_date + 1
      and (ps.key = any(coalesce(p_keys, '{}'))
           or (p_list like 'job:%' and exists (select 1 from public.order_plan_links l
                where l.job_no = substr(p_list, 5) and l.plan_key = ps.key and l.plan_date = ps.date))))
  or (p_list like 'job:%' and exists (
    select 1 from public.order_event_days(substr(p_list, 5)) d
     where current_date between d.first_day - 1 and d.last_day + 1
       and exists (select 1 from public.plan_assignments pa join public.plan_shifts ps on ps.id = pa.shift_id
                    where pa.user_id = (select auth.uid()) and ps.date between d.first_day - 1 and d.last_day + 1)))
$$;

create or replace function public.order_check_event(p_job text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb; role text := public.app_role(); fid uuid;
begin
  if p_job is null or p_job !~ '^[0-9]{2}-[0-9]{4}\.[0-9]{2}$' then return null; end if;
  if not (role in ('AL', 'PL', 'Buchhaltung', 'Admin') or (role = 'MA' and public.order_check_mine('job:' || p_job, '{}'))) then
    raise exception 'not_allowed' using errcode = 'insufficient_privilege';
  end if;
  select op.file_id into fid
    from public.order_parsed op
    join public.folder_files f on f.id = op.file_id
    cross join lateral jsonb_array_elements(case when jsonb_typeof(op.result -> 'jobs') = 'array' then op.result -> 'jobs' else '[]'::jsonb end) j
   where j ->> 'jobNo' = p_job
   order by coalesce(op.result ->> 'kind', '') = 'lieferschein', f.created_at desc, op.parsed_at desc
   limit 1;
  if fid is null then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'jobNo', j ->> 'jobNo',
      'name', coalesce(j ->> 'name', ''),
      'setupStart', coalesce(j -> 'setup' ->> 'start', ''),
      'teardownStart', coalesce(j -> 'teardown' ->> 'start', ''),
      'materials', coalesce((select jsonb_agg(jsonb_build_object('group', coalesce(g ->> 'group', ''),
          'items', coalesce((select jsonb_agg(jsonb_build_object('qty', it -> 'qty', 'name', it ->> 'name'))
                             from jsonb_array_elements(case when jsonb_typeof(g -> 'items') = 'array' then g -> 'items' else '[]'::jsonb end) it), '[]'::jsonb)))
        from jsonb_array_elements(case when jsonb_typeof(j -> 'materials') = 'array' then j -> 'materials' else '[]'::jsonb end) g), '[]'::jsonb))
      order by j ->> 'jobNo'), '[]'::jsonb)
    into r
    from public.order_parsed op
    cross join lateral jsonb_array_elements(case when jsonb_typeof(op.result -> 'jobs') = 'array' then op.result -> 'jobs' else '[]'::jsonb end) j
   where op.file_id = fid and split_part(j ->> 'jobNo', '.', 1) = split_part(p_job, '.', 1);
  return r;
end $$;
revoke execute on function public.order_check_event(text) from public, anon;
grant execute on function public.order_check_event(text) to authenticated, service_role;
