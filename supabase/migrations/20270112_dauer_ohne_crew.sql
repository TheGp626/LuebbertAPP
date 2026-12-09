-- Dauer aus Erfahrung, ohne Crew-Rechnung (Patryk 09.12.2026 "make it better"): a backtest on the live data (each past
-- entry guessed from the others) gave 4–6 h average error for work ÷ crew, worse than always saying 5 h (2.3 h): the plan
-- already sizes the crew to the job, so dividing by it counts that twice. The similar entries' own day length is off by
-- about 1.9 h. Now: hours = the logged average day of the best 3 similar past entries (same phase, overlap ≥ 0.15, which
-- fits as well as 0.3 and covers more), from/to = their lowest/highest. No crew, so "Team folgt" entries get one too.
-- Rollback: supabase/rollback/20270112_dauer_ohne_crew_rollback.sql. Check: supabase/tests/dauer_ohne_crew_check.sql.

drop function if exists public.plan_duration_estimate(uuid[]);

create function public.plan_duration_estimate(p_ids uuid[])
returns table(shift_id uuid, hours_from numeric, hours_to numeric, jobs integer)
language sql stable security definer set search_path = public as $$
  with today as (select (now() at time zone 'Europe/Berlin')::date as d),
  ids as (select x from unnest(coalesce(p_ids, '{}')) x where (select auth.uid()) is not null limit 200),
  ent as (
    select ps.id, substring(lower(coalesce(ps.wann, '')) from '(aufbau|abbau|umbau)') as phase from public.plan_shifts ps
  ),
  items as (
    select ps.id, split_part(regexp_replace(lower(m[2]), '\s+', ' ', 'g'), ' ', 1) as name, sum(m[1]::numeric) as qty
    from public.plan_shifts ps,
      lateral regexp_split_to_table(coalesce(ps.title, '') || E'\n' || coalesce(ps.details, ''), E'\n') l,
      lateral regexp_match(l, '^\s*(\d{1,5})\s+(\S.*?)\s*$') m
    where m is not null and m[1]::numeric > 0
    group by 1, 2
  ),
  -- logged net hours per internal non-driver person of a past entry; only people on one plan entry that day
  uh as (
    select ps.id, a.user_id,
      sum(greatest(0, extract(epoch from sh.end_time - sh.start_time) / 60
        + case when sh.end_time < sh.start_time then 1440 else 0 end - coalesce(sh.pause_mins, 0))) / 60.0 as h
    from public.plan_shifts ps
    join public.plan_assignments a on a.shift_id = ps.id and a.user_id is not null and a.role is distinct from 'Fahrer'
    join public.shifts sh on sh.user_id = a.user_id and sh.start_time is not null and sh.end_time is not null
    left join public.protocols p on p.id = sh.protocol_id
    where ps.date < (select d from today) and coalesce(sh.shift_date, p.date) = ps.date
      and not exists (select 1 from public.plan_assignments a2 join public.plan_shifts ps2 on ps2.id = a2.shift_id
                       where a2.user_id = a.user_id and ps2.date = ps.date and ps2.id <> ps.id)
    group by 1, 2
  ),
  past as (
    select e.id, e.phase, avg(uh.h) as day_h
    from ent e join uh on uh.id = e.id
    where e.phase is not null and uh.h between 0.5 and 16
    group by e.id, e.phase
  ),
  tot as (select id, sum(qty) as s from items group by 1),
  pairs as (
    select t.id as tid, p.day_h,
      (select coalesce(sum(least(a.qty, b.qty)), 0) from items a join items b on b.name = a.name where a.id = t.id and b.id = p.id) as inter,
      tt.s + tp.s as both_sum
    from ent t
    join ids on ids.x = t.id
    join tot tt on tt.id = t.id
    join past p on p.phase = t.phase and p.id <> t.id
    join tot tp on tp.id = p.id
  ),
  best as (
    select tid, day_h, row_number() over (partition by tid order by inter / (both_sum - inter) desc) as rk
    from pairs where both_sum > inter and inter / (both_sum - inter) >= 0.15
  )
  select tid, round(min(day_h) * 2) / 2, round(max(day_h) * 2) / 2, count(*)::int
  from best where rk <= 3
  group by tid;
$$;

revoke all on function public.plan_duration_estimate(uuid[]) from public, anon;
grant execute on function public.plan_duration_estimate(uuid[]) to authenticated, service_role;
