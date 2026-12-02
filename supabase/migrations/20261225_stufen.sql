-- Stufen (Vergütungsordnung 24.11.2026, gilt ab 01.01.2027): app_users.pay_levels = [{ from: 'YYYY-MM-01', level, probation_until? }],
-- level in Schüler / Hand / Senior Hand / AL, a change always on the first of a month (checked here). Written like the other
-- profile fields (PL, Buchhaltung, Admin). income_shares_day (Verdienst-Balken of the new app) uses the level for shifts
-- from 2027 when the person has no own rate for the function; income_shares (live app) is not changed.
-- Rollback: supabase/rollback/20261225_stufen_rollback.sql.

create or replace function public.valid_pay_levels(v jsonb) returns boolean
language sql immutable as $$
  select jsonb_typeof(v) = 'array' and not exists (
    select 1 from jsonb_array_elements(v) e
     where jsonb_typeof(e) <> 'object'
        or coalesce(e ->> 'level', '') not in ('Schüler', 'Hand', 'Senior Hand', 'AL')
        or coalesce(e ->> 'from', '') !~ '^\d{4}-(0[1-9]|1[0-2])-01$'
        or (e ? 'probation_until' and coalesce(e ->> 'probation_until', '') !~ '^\d{4}-\d{2}-\d{2}$'));
$$;
alter table public.app_users add column if not exists pay_levels jsonb not null default '[]'::jsonb;
alter table public.app_users drop constraint if exists app_users_pay_levels_valid;
alter table public.app_users add constraint app_users_pay_levels_valid check (public.valid_pay_levels(pay_levels));

create or replace function public.income_shares_day(p_ids uuid[], p_from date, p_to date, p_year_from date, p_past_months integer)
returns table (user_id uuid, pct integer, hours numeric, ahead integer, has_limit boolean, has_rate boolean)
language sql stable security definer set search_path = public as $$
  with cfg as (
    select (select (value #>> '{}')::numeric from public.app_settings where key = 'income_limit_minijob') as mini,
           (select (value #>> '{}')::numeric from public.app_settings where key = 'income_limit_midijob') as midi,
           coalesce((select (value #>> '{}')::int from public.app_settings where key = 'min_hours_max_gap'), 60) as gap
  ), u as (
    select a.id, a.role_rates, a.pay_levels, coalesce(a.employment_type, case when a.is_fest then 'Fest' else 'Minijob' end) as typ,
      nullif(pr.hourly_rate_conni, 0) as base,
      coalesce(nullif(pr.income_limit, 0),
        case coalesce(a.employment_type, case when a.is_fest then 'Fest' else 'Minijob' end)
          when 'Minijob' then cfg.mini when 'Midijob' then cfg.midi end) as lim
    from public.app_users a cross join cfg left join public.app_user_private pr on pr.user_id = a.id
    where a.id = any (coalesce(p_ids, '{}'))
  ), s0 as (
    select sh.id, sh.user_id, coalesce(sh.shift_date, p.date, sh.created_at::date) as d,
      (extract(epoch from sh.start_time) / 60)::int as a,
      (extract(epoch from sh.end_time) / 60)::int + case when sh.end_time < sh.start_time then 1440 else 0 end as b,
      coalesce(sh.pause_mins, 0) as pause,
      coalesce((
        select (r ->> 'rate_conni')::numeric
          from jsonb_array_elements(case when jsonb_typeof(u.role_rates) = 'array' then u.role_rates else '[]'::jsonb end) r
         where jsonb_typeof(r -> 'rate_conni') = 'number' and (r ->> 'rate_conni')::numeric > 0
           and split_part(r ->> 'role', ' ', 1) = split_part(sh.position_role, ' ', 1)
         order by (r ->> 'role' = sh.position_role) desc,
           ((split_part(r ->> 'role', ' ', 2) = 'frei' and split_part(sh.position_role, ' ', 2) in ('Minijob', 'Midijob', 'Rechnung'))
             or (split_part(r ->> 'role', ' ', 2) = 'fest' and split_part(sh.position_role, ' ', 2) = 'Fest')) desc
         limit 1),
        -- from 01.01.2027 the level (pay_levels, newest from ≤ day) replaces the general Lohn; same rule as js/formulas.js levelPayRate
        (select case when split_part(sh.position_role, ' ', 1) = 'AL' then r.al
                     when split_part(sh.position_role, ' ', 1) = 'MA' then case lv.level when 'AL' then r.senior when 'Senior Hand' then r.senior
                       when 'Hand' then r.hand when 'Schüler' then r.schueler end end
           from (select e ->> 'level' as level from jsonb_array_elements(case when jsonb_typeof(u.pay_levels) = 'array' then u.pay_levels else '[]'::jsonb end) e
                  where (e ->> 'from') <= coalesce(sh.shift_date, p.date, sh.created_at::date)::text
                    and e ->> 'level' in ('Schüler', 'Hand', 'Senior Hand', 'AL')
                  order by e ->> 'from' desc limit 1) lv
           cross join lateral (select * from (values
             (case when coalesce(nullif(split_part(sh.position_role, ' ', 2), ''), u.typ) = 'Rechnung' then 35 else 25 end,
              case when coalesce(nullif(split_part(sh.position_role, ' ', 2), ''), u.typ) = 'Rechnung' then 25 else 20 end,
              case when coalesce(nullif(split_part(sh.position_role, ' ', 2), ''), u.typ) = 'Rechnung' then 20 else 17 end,
              case when coalesce(nullif(split_part(sh.position_role, ' ', 2), ''), u.typ) = 'Rechnung' then 20 else 15 end)) v(al, senior, hand, schueler)) r
          where coalesce(sh.shift_date, p.date, sh.created_at::date) >= date '2027-01-01'
            and coalesce(nullif(split_part(sh.position_role, ' ', 2), ''), u.typ) not in ('Fest', 'Praktikum', 'fest')),
        u.base) as rate
    from public.shifts sh join u on u.id = sh.user_id left join public.protocols p on p.id = sh.protocol_id
    where sh.start_time is not null and sh.end_time is not null and sh.start_time <> sh.end_time
  ), s1 as (
    -- 3 h day logic (js/formulas.js dayPaidMins): a break up to min_hours_max_gap keeps two shifts of a day one Einsatz
    select s0.*, greatest(0, b - a - pause) as net,
      case when max(b) over w is null or a - max(b) over w > (select gap from cfg) then 1 else 0 end as is_new
    from s0
    window w as (partition by user_id, d order by a, id rows between unbounded preceding and 1 preceding)
  ), s2 as (
    select s1.*, sum(is_new) over (partition by user_id, d order by a, id) as blk from s1
  ), s as (
    -- the filled-up time goes to the Einsatz's first shift, at that shift's rate
    select s2.user_id, s2.d, s2.rate,
      s2.net + case when s2.is_new = 1 and bs.mins > 0 then greatest(0, 180 - bs.mins) else 0 end as mins
    from s2 join (select user_id, d, blk, sum(net) as mins from s2 group by user_id, d, blk) bs
      on bs.user_id = s2.user_id and bs.d = s2.d and bs.blk = s2.blk
  ), t as (
    select u.id, u.lim,
      bool_or(s.rate is not null) or u.base is not null
        or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(u.role_rates) = 'array' then u.role_rates else '[]'::jsonb end) r
                    where jsonb_typeof(r -> 'rate_conni') = 'number' and (r ->> 'rate_conni')::numeric > 0) as rated,
      coalesce(sum(s.mins) filter (where s.d between p_from and p_to), 0) as cur_mins,
      coalesce(sum(s.mins / 60.0 * coalesce(s.rate, 0)) filter (where s.d between p_from and p_to), 0) as cur_pay,
      coalesce(sum(s.mins / 60.0 * coalesce(s.rate, 0)) filter (where s.d >= p_year_from and s.d < p_from), 0) as past_pay
    from u left join s on s.user_id = u.id group by u.id, u.lim, u.base, u.role_rates, u.pay_levels, u.typ
  )
  select t.id,
    case when not t.rated or not t.lim > 0 then null else round(t.cur_pay / t.lim * 100)::int end,
    round(t.cur_mins / 60.0, 1),
    case when not t.rated or not t.lim > 0 then 0
      else greatest(0, floor((t.past_pay - t.lim * greatest(p_past_months, 0)) / t.lim))::int end,
    t.lim > 0, t.rated
  from t
  where (select public.sees_plan_interest());
$$;
revoke all on function public.income_shares_day(uuid[], date, date, date, integer) from public, anon;
grant execute on function public.income_shares_day(uuid[], date, date, date, integer) to authenticated;
