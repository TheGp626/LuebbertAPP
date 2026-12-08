-- Assertions for migration fahrertag. Run only inside a transaction that is rolled back (after the migration body).
do $$
declare v_drv uuid := gen_random_uuid(); v_dan uuid := gen_random_uuid(); v_pl uuid := gen_random_uuid(); s_id uuid; n int; ok boolean := false;
begin
  perform set_config('request.jwt.claims', '', true);
  insert into public.app_users (id, full_name, role, is_active, approves_drivers) values
    (v_drv, 'ZZ FT Fahrer', 'MA', true, false), (v_dan, 'ZZ FT Daniel', 'MA', true, true), (v_pl, 'ZZ FT PL', 'PL', true, false);
  -- driver starts the day (no end yet), then adds a stop and finishes: same day, own row
  perform set_config('request.jwt.claims', json_build_object('sub', v_drv, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.shifts (user_id, position_role, start_time, status, shift_date, stops, vehicle)
    values (v_drv, 'Fahrer Minijob', '07:00', 'offen', current_date, '[{"place": "Lager", "from": "07:00", "to": "07:30"}]', 'Sprinter')
    returning id into s_id;
  update public.shifts set stops = stops || '[{"place": "Estrel", "from": "08:10", "to": null}]'::jsonb, end_time = '15:00' where id = s_id;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'driver could not update own day'; end if;
  begin update public.shifts set stops = '[{"place": ""}]' where id = s_id; exception when check_violation then ok := true; end;
  if not ok then raise exception 'empty stop accepted'; end if;
  reset role;
  if not (select self_entered from public.shifts where id = s_id) then raise exception 'not marked self_entered'; end if;
  -- PL cannot approve a driver day; Daniel (MA, approves_drivers) can
  perform set_config('request.jwt.claims', json_build_object('sub', v_pl, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update public.shifts set approved_at = now() where id = s_id;
  reset role;
  if (select approved_at from public.shifts where id = s_id) is not null then raise exception 'PL approved a driver day'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_dan, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if (select count(*) from public.driver_days_pending(7) where id = s_id) <> 1 then raise exception 'pending list misses the day'; end if;
  if public.approve_driver_days(array[s_id]) <> 1 then raise exception 'Daniel could not approve'; end if;
  reset role;
  if (select approved_by from public.shifts where id = s_id) <> v_dan then raise exception 'approved_by not stamped'; end if;
  -- approved: the driver can no longer change it
  perform set_config('request.jwt.claims', json_build_object('sub', v_drv, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update public.shifts set end_time = '18:00' where id = s_id;
  get diagnostics n = row_count;
  reset role;
  if n <> 0 then raise exception 'driver changed an approved day'; end if;
  raise notice 'fahrertag_check: ok';
end $$;
