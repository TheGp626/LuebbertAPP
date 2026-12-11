-- Rollback of 20270116_abhaken_alle_ausser_gast: back to the event window of 20270115.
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

