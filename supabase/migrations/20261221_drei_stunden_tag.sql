-- 3-Stunden-Tageslogik (Briefing 26.11.2026): the 3 h minimum once per Einsatz of a working day, not per shift.
-- 1. Setting min_hours_max_gap (minutes, 0–600, default 60): a break between two shifts of a day up to this keeps them one
--    Einsatz; a longer break starts a new Einsatz with its own minimum. Admin → Einstellungen → Abrechnung.
-- 2. income_shares_day: income_shares (Verdienst-Balken) counted like the app (js/formulas.js dayPaidMins), filled-up time
--    on the first shift; a shift with start = end counts nothing. A new name, so the live app (root of main), which still
--    calls income_shares with 3 h per shift, keeps its numbers until it gets the new code; the new app falls back to
--    income_shares while this migration is missing.
-- Rollback: supabase/rollback/20261221_drei_stunden_tag_rollback.sql. Check: supabase/tests/drei_stunden_tag_check.sql.

insert into public.app_settings (key, value) values ('min_hours_max_gap', '60'::jsonb) on conflict (key) do nothing;

do $$
declare def text := pg_get_functiondef('public.apply_app_settings(jsonb,uuid)'::regprocedure);
declare nd text;
begin
  if position('min_hours_max_gap' in def) > 0 then return; end if;
  nd := replace(def, 'elsif k = ''department_routes'' then',
    'elsif k = ''min_hours_max_gap'' then
      if jsonb_typeof(v) <> ''number'' then raise exception ''invalid_setting: %'', k; end if;
      n := v::text::numeric;
      if n <> trunc(n) or n < 0 or n > 600 then raise exception ''invalid_setting: %'', k; end if;
    elsif k = ''department_routes'' then');
  if nd = def then raise exception 'apply_app_settings: department_routes anchor not found'; end if;
  execute nd;
end $$;

create or replace function public.income_shares_day(p_ids uuid[], p_from date, p_to date, p_year_from date, p_past_months integer)
returns table (user_id uuid, pct integer, hours numeric, ahead integer, has_limit boolean, has_rate boolean)
language sql stable security definer set search_path = public as $$
  with cfg as (
    select (select (value #>> '{}')::numeric from public.app_settings where key = 'income_limit_minijob') as mini,
           (select (value #>> '{}')::numeric from public.app_settings where key = 'income_limit_midijob') as midi,
           coalesce((select (value #>> '{}')::int from public.app_settings where key = 'min_hours_max_gap'), 60) as gap
  ), u as (
    select a.id, a.role_rates, nullif(pr.hourly_rate_conni, 0) as base,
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
         limit 1), u.base) as rate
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
    from u left join s on s.user_id = u.id group by u.id, u.lim, u.base, u.role_rates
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
