-- Dauer mit alten Wochenplänen (Patryk 09.12.2026): plan_duration_estimate also learns from public.plan_history (KW 17–40,
-- before the Wochenplan feature). Backtest on the live data with 112 past entries (73 of them old plans): the best 5 similar
-- entries miss by about 2.2 h (2.05 h on Wochenplan entries, "always the phase median" 2.3 h); the best 3 got worse with
-- more data (2.6 h), so now 5. Same rules otherwise (same phase, overlap ≥ 0.15, one plan entry per person and day).
-- Rollback: supabase/rollback/20270114_dauer_mit_historie_rollback.sql. Check: supabase/tests/dauer_mit_historie_check.sql.

create or replace function public.plan_duration_estimate(p_ids uuid[])
returns table(shift_id uuid, hours_from numeric, hours_to numeric, jobs integer)
language sql stable security definer set search_path = public as $$
  with today as (select (now() at time zone 'Europe/Berlin')::date as d),
  ids as (select x from unnest(coalesce(p_ids, '{}')) x where (select auth.uid()) is not null limit 200),
  ent as (
    select ps.id, ps.date, substring(lower(coalesce(ps.wann, '')) from '(aufbau|abbau|umbau)') as phase from public.plan_shifts ps
    union all select h.id, h.date, h.phase from public.plan_history h
  ),
  items as (
    select ps.id, split_part(regexp_replace(lower(m[2]), '\s+', ' ', 'g'), ' ', 1) as name, sum(m[1]::numeric) as qty
    from public.plan_shifts ps,
      lateral regexp_split_to_table(coalesce(ps.title, '') || E'\n' || coalesce(ps.details, ''), E'\n') l,
      lateral regexp_match(l, '^\s*(\d{1,5})\s+(\S.*?)\s*$') m
    where m is not null and m[1]::numeric > 0
    group by 1, 2
    union all
    select h.id, e.key, e.value::numeric from public.plan_history h, jsonb_each_text(h.items) e
    where e.value ~ '^\d+(\.\d+)?$' and e.value::numeric > 0
  ),
  -- internal non-driver people per entry (plan_history only holds those)
  crew as (
    select a.shift_id as id, a.user_id from public.plan_assignments a where a.user_id is not null and a.role is distinct from 'Fahrer'
    union all select h.id, u from public.plan_history h, unnest(h.user_ids) u
  ),
  cd as (select e.id, e.date, c.user_id from ent e join crew c on c.id = e.id where e.date < (select d from today)),
  -- logged net hours per person of a past entry; only people on one entry that day
  uh as (
    select cd.id, cd.user_id,
      sum(greatest(0, extract(epoch from sh.end_time - sh.start_time) / 60
        + case when sh.end_time < sh.start_time then 1440 else 0 end - coalesce(sh.pause_mins, 0))) / 60.0 as h
    from cd
    join public.shifts sh on sh.user_id = cd.user_id and sh.start_time is not null and sh.end_time is not null
    left join public.protocols p on p.id = sh.protocol_id
    where coalesce(sh.shift_date, p.date) = cd.date
      and not exists (select 1 from cd c2 where c2.user_id = cd.user_id and c2.date = cd.date and c2.id <> cd.id)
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
  from best where rk <= 5
  group by tid;
$$;

revoke all on function public.plan_duration_estimate(uuid[]) from public, anon;
grant execute on function public.plan_duration_estimate(uuid[]) to authenticated, service_role;
