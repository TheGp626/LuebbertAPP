-- Rollback of 20261231_checkins
do $do$ begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'checkins-cleanup';
  end if;
end $do$;
drop table if exists public.checkins;
drop function if exists public.checkin_open(uuid, date);
