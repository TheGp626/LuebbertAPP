-- Check of 20270108_gast_ohne_saetze.sql (run after it is applied). Always rolls back: the last line raises.
do $$
declare gast uuid; ma uuid; n_all int;
begin
  select id into gast from public.app_users where role = 'Gast' and is_active is not false order by id limit 1;
  select id into ma from public.app_users where role = 'MA' and is_active is not false order by id limit 1;
  select count(*) into n_all from public.app_settings;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', gast, 'role', 'authenticated')::text, true);
  if exists (select 1 from public.app_settings where key in ('personnel_rates', 'agency_rates', 'department_emails')) then raise exception 'Gast reads rates'; end if;
  if not exists (select 1 from public.app_settings where key = 'evening_push_hour') then raise exception 'Gast lost the plain settings'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', ma, 'role', 'authenticated')::text, true);
  if (select count(*) from public.app_settings) <> n_all then raise exception 'MA must still read every setting'; end if;
  raise exception 'ALL CHECKS PASSED (rolled back)';
end $$;
