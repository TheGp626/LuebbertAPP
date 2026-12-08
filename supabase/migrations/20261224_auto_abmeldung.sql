-- Automatische Abmeldung (Briefing 26.11.2026, Patryk's proposal agreed by Jenni 27.11.): from 4 weeks without an Einsatz
-- a message to the person and the Personalteam, one week before the Abmeldung a Vorwarnung, after inactive_months (2)
-- the person is set inactive and the Personalteam is told. Same rule as the Büro list (js/mitarbeiter.js mitIdleWatch).
-- 1. Setting auto_deregister_enabled (default false = nothing is sent or changed; the list in Büro works either way).
-- 2. inactivity_watch(p_today): who is 4 weeks+ without an Einsatz, with due day and stage (service role only).
-- 3. deregister_inactive(p_ids, p_today): sets inactive only those of p_ids that are still due (service role only).
-- 4. inactivity_notices: what was already sent, once per person, stage and episode (since = last activity).
-- Rollback: supabase/rollback/20261224_auto_abmeldung_rollback.sql. Check: supabase/tests/auto_abmeldung_check.sql.

insert into public.app_settings (key, value) values ('auto_deregister_enabled', 'false'::jsonb) on conflict (key) do nothing;

do $$
declare def text := pg_get_functiondef('public.apply_app_settings(jsonb,uuid)'::regprocedure);
declare nd text;
begin
  if position('auto_deregister_enabled' in def) > 0 then return; end if;
  nd := replace(def, '''department_mail_test_mode'') then', '''department_mail_test_mode'', ''auto_deregister_enabled'') then');
  if nd = def then raise exception 'apply_app_settings: boolean list anchor not found'; end if;
  execute nd;
end $$;

create table if not exists public.inactivity_notices (
  user_id uuid not null references public.app_users(id) on delete cascade,
  stage text not null check (stage in ('gelb', 'bald', 'abgemeldet')),
  since date not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, stage, since)
);
alter table public.inactivity_notices enable row level security;
revoke all on public.inactivity_notices from public, anon, authenticated;
grant all on public.inactivity_notices to service_role;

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
     where a.user_id is not null and ps.date <= p_today group by a.user_id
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
revoke all on function public.inactivity_watch(date) from public, anon, authenticated;
grant execute on function public.inactivity_watch(date) to service_role;

create or replace function public.deregister_inactive(p_ids uuid[], p_today date default current_date)
returns setof uuid
language sql security definer set search_path = public as $$
  update public.app_users u set is_active = false
   where u.id = any (coalesce(p_ids, '{}'))
     and u.id in (select w.user_id from public.inactivity_watch(p_today) w where w.stage = 'faellig')
  returning u.id;
$$;
revoke all on function public.deregister_inactive(uuid[], date) from public, anon, authenticated;
grant execute on function public.deregister_inactive(uuid[], date) to service_role;
