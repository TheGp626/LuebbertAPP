-- Rollback of 20261224_auto_abmeldung
drop function if exists public.deregister_inactive(uuid[], date);
drop function if exists public.inactivity_watch(date);
drop table if exists public.inactivity_notices;
do $$
declare def text := pg_get_functiondef('public.apply_app_settings(jsonb,uuid)'::regprocedure);
begin
  execute replace(def, '''department_mail_test_mode'', ''auto_deregister_enabled'') then', '''department_mail_test_mode'') then');
end $$;
delete from public.app_settings where key = 'auto_deregister_enabled';
