-- A shift already planned in the future counts as activity (audit 08.12.2026): before, a Minijobber planned for next week
-- but without an Einsatz for 2 months was set inactive and dropped off the login list a week before working.
-- Same change in the Büro list (js/mitarbeiter.js mitLastActivity).
-- Rollback: supabase/rollback/20270102_abmeldung_plan_zukunft_rollback.sql. Check: supabase/tests/abmeldung_plan_zukunft_check.sql.

create or replace function public.inactivity_watch(p_today date default current_date)
returns table (user_id uuid, name text, last date, since date, due date, stage text)
language sql stable security definer set search_path = public as $$
  with cfg as (
    select coalesce((select (value #>> '{}')::int from public.app_settings where key = 'inactive_months'), 2) as months
  ), act as (
    select sh.user_id, max(coalesce(sh.shift_date, p.date, sh.created_at::date)) as d
      from public.shifts sh left join public.protocols p on p.id = sh.protocol_id
     where sh.user_id is not null and coalesce(sh.shift_date, p.date, sh.created_at::date) <= p_today
     group by sh.user_id
    union all
    select a.user_id, max(ps.date) from public.plan_assignments a join public.plan_shifts ps on ps.id = a.shift_id
     where a.user_id is not null group by a.user_id
  ), last as (select act.user_id, max(act.d) as d from act group by act.user_id),
  w as (
    select u.id, u.full_name, l.d as last, coalesce(l.d, u.created_at::date) as since
      from public.app_users u left join last l on l.user_id = u.id
     where u.is_active is not false and u.role is distinct from 'Gast'
       and coalesce(u.employment_type, case when u.is_fest then 'Fest' else 'Minijob' end) not in ('Fest', 'Praktikum')
       and not (u.keep_until is not null and u.keep_until >= p_today)
       and not (u.paused_until is not null and u.paused_until >= p_today)
  )
  select w.id, w.full_name, w.last, w.since, (w.since + make_interval(months => cfg.months))::date,
    case when (w.since + make_interval(months => cfg.months))::date <= p_today then 'faellig'
         when (w.since + make_interval(months => cfg.months))::date <= p_today + 7 then 'bald' else 'gelb' end
    from w cross join cfg
   where w.since is not null and w.since <= p_today - 28
   order by w.since, w.full_name;
$$;
