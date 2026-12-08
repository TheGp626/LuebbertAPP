-- Assertions for migration auto_abmeldung. Run only inside a transaction that is rolled back (after the migration body).
do $$
declare v_old uuid := gen_random_uuid(); v_gelb uuid := gen_random_uuid(); v_new uuid := gen_random_uuid(); v_fest uuid := gen_random_uuid();
  v_keep uuid := gen_random_uuid(); r record; n int;
begin
  insert into public.app_users (id, full_name, role, is_active, employment_type, created_at, keep_until) values
    (v_old, 'ZZ AA Robin', 'MA', true, 'Minijob', now() - interval '100 days', null),     -- never worked → fällig
    (v_gelb, 'ZZ AA Victor', 'MA', true, 'Minijob', now() - interval '300 days', null),   -- shift 35 days ago → gelb
    (v_new, 'ZZ AA Neu', 'MA', true, 'Minijob', now() - interval '10 days', null),        -- too new → not listed
    (v_fest, 'ZZ AA Fest', 'MA', true, 'Fest', now() - interval '300 days', null),        -- Fest → never
    (v_keep, 'ZZ AA Behalten', 'MA', true, 'Minijob', now() - interval '300 days', current_date + 5); -- „Behalten“
  insert into public.shifts (user_id, position_role, start_time, end_time, pause_mins, status, shift_date)
    values (v_gelb, 'MA Minijob', '08:00', '12:00', 0, 'eingetragen', current_date - 35);
  select * into r from public.inactivity_watch(current_date) where user_id = v_old;
  if r.stage is distinct from 'faellig' then raise exception 'Robin not faellig: %', row_to_json(r); end if;
  select * into r from public.inactivity_watch(current_date) where user_id = v_gelb;
  if r.stage is distinct from 'gelb' or r.last <> current_date - 35 then raise exception 'Victor not gelb: %', row_to_json(r); end if;
  select count(*) into n from public.inactivity_watch(current_date) where user_id in (v_new, v_fest, v_keep);
  if n <> 0 then raise exception 'new/Fest/kept listed: %', n; end if;
  -- only the due one is set inactive, even when both are asked for
  select count(*) into n from public.deregister_inactive(array[v_old, v_gelb], current_date);
  if n <> 1 or (select is_active from public.app_users where id = v_old) or not (select is_active from public.app_users where id = v_gelb) then
    raise exception 'deregister_inactive wrong (%)', n; end if;
  if (select value from public.app_settings where key = 'auto_deregister_enabled') <> 'false'::jsonb then raise exception 'switch not off'; end if;
  raise notice 'auto_abmeldung_check: ok';
end $$;
