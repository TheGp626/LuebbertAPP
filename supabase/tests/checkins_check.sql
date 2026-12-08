-- Check of 20261231_checkins.sql (run after the migration; read-only).
do $$
declare u uuid; d date;
begin
  if has_table_privilege('anon', 'public.checkins', 'select') then raise exception 'anon may read checkins'; end if;
  if exists (select 1 from pg_namespace where nspname = 'cron') then -- nested: cron.job must not be planned without pg_cron
    if not exists (select 1 from cron.job where jobname = 'checkins-cleanup') then raise exception 'cleanup cron missing'; end if;
  end if;
  select s.user_id, p.date into u, d from public.shifts s join public.protocols p on p.id = s.protocol_id where s.user_id is not null limit 1;
  if u is not null and public.checkin_open(u, d) then raise exception 'checkin still open after the protocol was sent'; end if;
  if public.checkin_open(gen_random_uuid(), current_date) is not true then raise exception 'no protocol must leave it open'; end if;
  raise notice 'OK';
end $$;
