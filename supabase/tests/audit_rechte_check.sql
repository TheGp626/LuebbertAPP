-- Assertions for migration audit_rechte. Run only inside a transaction that is rolled back (after the migration body).
do $$
declare adm uuid; v_ma uuid := gen_random_uuid(); v_pl uuid := gen_random_uuid(); s_id uuid; ok boolean; open_fns text;
begin
  -- 1. the settings RPC is reachable only through the Admin wrappers
  if has_function_privilege('anon', 'public.apply_app_settings(jsonb, uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.apply_app_settings(jsonb, uuid)', 'execute') then
    raise exception 'apply_app_settings still callable by anon/authenticated';
  end if;
  select string_agg(p.oid::regprocedure::text, ', ') into open_fns
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosecdef and has_function_privilege('anon', p.oid, 'execute')
     and p.proname not in ('login_names', 'log_error', 'report_problem');
  if open_fns is not null then raise warning 'security definer functions open to anon, check each: %', open_fns; end if;

  select id into adm from public.app_users where role = 'Admin' and is_active is not false order by id limit 1;
  if adm is null then raise exception 'need one active Admin'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.save_app_settings('{}'::jsonb);  -- the wrapper still works
  ok := false;
  begin perform public.apply_app_settings('{}'::jsonb, adm); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'authenticated reached apply_app_settings'; end if;
  reset role;

  -- 2. the person changing an office-entered manual shift (here only the pause) makes it nachgetragen
  perform set_config('request.jwt.claims', '', true);
  insert into public.app_users (id, full_name, role, is_active) values (v_ma, 'ZZ AR MA', 'MA', true), (v_pl, 'ZZ AR PL', 'PL', true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_pl, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.shifts (user_id, position_role, start_time, end_time, pause_mins, status, shift_date)
    values (v_ma, 'MA Minijob', '08:00', '16:00', 30, 'offen', current_date - 1) returning id into s_id;
  reset role;
  if (select self_entered from public.shifts where id = s_id) then raise exception 'office shift marked nachgetragen'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_ma, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update public.shifts set pause_mins = 0 where id = s_id;
  reset role;
  if not (select self_entered from public.shifts where id = s_id) then raise exception 'own change of an office shift not marked'; end if;

  -- 3. a PL adds people, but not with an Admin-only switch
  perform set_config('request.jwt.claims', json_build_object('sub', v_pl, 'role', 'authenticated')::text, true);
  set local role authenticated;
  ok := false;
  begin
    insert into public.app_users (id, full_name, role, is_active, plans_week) values (gen_random_uuid(), 'ZZ AR Neu', 'MA', true, true);
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'PL set Planung on a new account'; end if;
  ok := false;
  begin
    insert into public.app_users (id, full_name, role, is_active, approves_drivers) values (gen_random_uuid(), 'ZZ AR Neu', 'MA', true, true);
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'PL set approves_drivers on a new account'; end if;
  insert into public.app_users (id, full_name, role, is_active) values (gen_random_uuid(), 'ZZ AR Neu', 'MA', true);
  reset role;
  raise notice 'audit_rechte_check: ok';
end $$;
