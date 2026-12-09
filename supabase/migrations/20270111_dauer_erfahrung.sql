-- Dauer aus Erfahrung (Patryk 09.12.2026): a worker sees in the Wochenplan roughly how long an upcoming entry takes,
-- from past entries with a similar material list. plan_duration_estimate(p_ids) gives every logged-in person, for the
-- plan entries asked about, only numbers (crew, hours from/to, how many past entries): no names, no shifts.
-- How: a past entry's work = average logged hours of its internal non-driver people × its crew (agency people work as
-- long as the rest; drivers deliver and leave, so they count neither way). Crew = assignments without Fahrer + open
-- slots without Fahrer. Similar = same phase (Aufbau/Abbau/Umbau from "Wann") and material overlap ≥ 0.3, items compared
-- by kind (first word: "Stuhl Glenda" = "Stuhl Noah"), overlap = Σ smaller qty / Σ larger qty. Best 3, hours = work ÷ crew
-- of the entry asked about, rounded to half hours. Only people on one plan entry that day count (else their hours are
-- ambiguous); a person's day outside 0.5–16 h is left out.
-- Rollback: supabase/rollback/20270111_dauer_erfahrung_rollback.sql. Check: supabase/tests/dauer_erfahrung_check.sql.

create or replace function public.plan_duration_estimate(p_ids uuid[])
returns table(shift_id uuid, crew integer, hours_from numeric, hours_to numeric, jobs integer)
language sql stable security definer set search_path = public as $$
  with today as (select (now() at time zone 'Europe/Berlin')::date as d),
  ids as (select x from unnest(coalesce(p_ids, '{}')) x where (select auth.uid()) is not null limit 200),
  ent as (
    select ps.id, ps.date, substring(lower(coalesce(ps.wann, '')) from '(aufbau|abbau|umbau)') as phase,
      (select count(*) from public.plan_assignments a where a.shift_id = ps.id and a.role is distinct from 'Fahrer')
      + coalesce((select sum(case when jsonb_typeof(o -> 'count') = 'number' then (o ->> 'count')::int else 1 end)
           from jsonb_array_elements(case when jsonb_typeof(ps.open_slots) = 'array' then ps.open_slots else '[]'::jsonb end) o
          where jsonb_typeof(o) = 'object' and o ->> 'role' is distinct from 'Fahrer'), 0) as crew
    from public.plan_shifts ps
  ),
  items as (
    select ps.id, split_part(regexp_replace(lower(m[2]), '\s+', ' ', 'g'), ' ', 1) as name, sum(m[1]::numeric) as qty
    from public.plan_shifts ps,
      lateral regexp_split_to_table(coalesce(ps.title, '') || E'\n' || coalesce(ps.details, ''), E'\n') l,
      lateral regexp_match(l, '^\s*(\d{1,5})\s+(\S.*?)\s*$') m
    where m is not null and m[1]::numeric > 0
    group by 1, 2
  ),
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
    select e.id, e.phase, avg(uh.h) * e.crew as work
    from ent e join uh on uh.id = e.id
    where e.phase is not null and e.crew > 0 and uh.h between 0.5 and 16
    group by e.id, e.phase, e.crew
  ),
  tot as (select id, sum(qty) as s from items group by 1),
  pairs as (
    select t.id as tid, p.work,
      (select coalesce(sum(least(a.qty, b.qty)), 0) from items a join items b on b.name = a.name where a.id = t.id and b.id = p.id) as inter,
      tt.s + tp.s as both_sum
    from ent t
    join ids on ids.x = t.id
    join tot tt on tt.id = t.id
    join past p on p.phase = t.phase and p.id <> t.id
    join tot tp on tp.id = p.id
    where t.crew > 0
  ),
  best as (
    select tid, work, row_number() over (partition by tid order by inter / (both_sum - inter) desc) as rk
    from pairs where both_sum > inter and inter / (both_sum - inter) >= 0.3
  )
  select b.tid, e.crew::int, round(min(b.work) / e.crew * 2) / 2, round(max(b.work) / e.crew * 2) / 2, count(*)::int
  from best b join ent e on e.id = b.tid
  where b.rk <= 3
  group by b.tid, e.crew;
$$;

revoke all on function public.plan_duration_estimate(uuid[]) from public, anon;
grant execute on function public.plan_duration_estimate(uuid[]) to authenticated, service_role;
