-- Assertions for migration abhaken_alle_ausser_gast. Run only inside a transaction that is rolled back (after the migration body).
do $$
declare v_ma uuid := gen_random_uuid(); v_bh uuid := gen_random_uuid(); v_gast uuid := gen_random_uuid(); ok boolean;
begin
  perform set_config('request.jwt.claims', '', true);
  insert into public.app_users (id, full_name, role, is_active) values
    (v_ma, 'ZZ AAG MA', 'MA', true), (v_bh, 'ZZ AAG BH', 'Buchhaltung', true), (v_gast, 'ZZ AAG Gast', 'Gast', true);

  -- MA planned nowhere: ticks a Bestätigung list and reads it back; a Wochenplan list stays closed
  perform set_config('request.jwt.claims', json_build_object('sub', v_ma, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.order_checks (list_key, phase, item_key, qty, plan_date, plan_keys) values ('job:98-0002.01', 'aufbau', 'x', 1, current_date, '{}');
  if (select count(*) from public.order_checks where list_key = 'job:98-0002.01') <> 1 then raise exception 'MA cannot read the tick'; end if;
  if public.order_check_event('98-0002.01') is null then raise exception 'MA may not load the Bestätigung'; end if;
  ok := false; begin insert into public.order_checks (list_key, phase, item_key, qty, plan_date, plan_keys) values ('plan:zz', 'aufbau', 'x', 1, current_date, '{}');
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'MA ticked a foreign Wochenplan list'; end if;
  reset role;

  -- Buchhaltung reads, never writes
  perform set_config('request.jwt.claims', json_build_object('sub', v_bh, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if (select count(*) from public.order_checks where list_key = 'job:98-0002.01') <> 1 then raise exception 'Buchhaltung cannot read'; end if;
  ok := false; begin insert into public.order_checks (list_key, phase, item_key, qty, plan_date, plan_keys) values ('job:98-0002.01', 'aufbau', 'y', 1, current_date, '{}');
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'Buchhaltung ticked'; end if;
  reset role;

  -- Gast: nothing
  perform set_config('request.jwt.claims', json_build_object('sub', v_gast, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if (select count(*) from public.order_checks where list_key = 'job:98-0002.01') <> 0 then raise exception 'Gast reads ticks'; end if;
  ok := false; begin perform public.order_check_event('98-0002.01'); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'Gast loads the Bestätigung'; end if;
  reset role;
  perform set_config('request.jwt.claims', '', true);
end $$;
