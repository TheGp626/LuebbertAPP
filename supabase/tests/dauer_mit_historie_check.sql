-- Assertions for migration dauer_mit_historie (plan_history must exist). Run only inside a transaction that is rolled back (after the migration body).
-- Item names start with "Zz…" so real plan entries never count as similar.
do $$
declare v_u1 uuid := gen_random_uuid(); v_u2 uuid := gen_random_uuid(); v_u3 uuid := gen_random_uuid();
declare v_week uuid; v_a uuid; v_b uuid; v_t uuid; v_x uuid; v_y uuid; r record; n int;
begin
  perform set_config('request.jwt.claims', '', true);
  insert into public.app_users (id, full_name, role, is_active) values
    (v_u1, 'ZZ DE Eins', 'MA', true), (v_u2, 'ZZ DE Zwei', 'MA', true), (v_u3, 'ZZ DE Fahrer', 'MA', true);
  insert into public.plan_weeks (year, kw, week_start, week_end) values (2098, 7, '2098-02-10', '2098-02-16') returning id into v_week;
  -- past Aufbau: 2 internal people (8 h, 6 h → 7 h day); the Zenjob logs nothing, the driver's 2 h do not count
  insert into public.plan_shifts (week_id, date, key, title, details, wann) values
    (v_week, current_date - 3, 'zz|a', '100 Zzstuhl Glenda', '10 Zzbar weiß', 'Aufbau: 9 Uhr') returning id into v_a;
  insert into public.plan_assignments (shift_id, name, user_id, role) values
    (v_a, 'ZZ DE Eins', v_u1, 'MA'), (v_a, 'ZZ DE Zwei', v_u2, 'MA'), (v_a, 'ZZ Zenjob', null, 'Zenjob'), (v_a, 'ZZ DE Fahrer', v_u3, 'Fahrer');
  -- past Abbau with the same material: other phase, must not count
  insert into public.plan_shifts (week_id, date, key, title, details, wann) values
    (v_week, current_date - 5, 'zz|b', '100 Zzstuhl Glenda', '10 Zzbar weiß', 'Abbau: 9 Uhr') returning id into v_b;
  insert into public.plan_assignments (shift_id, name, user_id, role) values (v_b, 'ZZ DE Eins', v_u1, 'MA');
  insert into public.shifts (user_id, position_role, start_time, end_time, pause_mins, status, shift_date) values
    (v_u1, 'MA Minijob', '08:00', '16:30', 30, 'offen', current_date - 3),
    (v_u2, 'MA Minijob', '09:00', '15:00', 0, 'offen', current_date - 3),
    (v_u3, 'MA Minijob', '07:00', '09:00', 0, 'offen', current_date - 3),
    (v_u1, 'MA Minijob', '09:00', '10:00', 0, 'offen', current_date - 5);
  -- upcoming Aufbau, similar material by kind (Noah vs Glenda, schwarz vs weiß): the past day was 8 h and 6 h → 7 h
  insert into public.plan_shifts (week_id, date, key, title, details, wann, open_slots) values
    (v_week, current_date + 3, 'zz|t', 'Saal', E'120 Zzstuhl Noah\n10 Zzbar schwarz', 'Aufbau: 8 Uhr',
     '[{"role": "MA", "count": 2}, {"role": "Fahrer", "count": 1}]') returning id into v_t;
  insert into public.plan_assignments (shift_id, name, user_id, role) values (v_t, 'ZZ DE Eins', v_u1, 'MA');
  -- upcoming Aufbau with nothing similar
  insert into public.plan_shifts (week_id, date, key, title, details, wann) values
    (v_week, current_date + 3, 'zz|x', 'Garten', '5 Zzsonnenschirm', 'Aufbau: 8 Uhr') returning id into v_x;
  -- upcoming Aufbau with similar material and nobody assigned yet ("Team folgt"): gets an estimate too
  insert into public.plan_shifts (week_id, date, key, title, details, wann, notes) values
    (v_week, current_date + 4, 'zz|y', 'Foyer', '90 Zzstuhl Lilly', 'Aufbau: 7 Uhr', 'Team folgt') returning id into v_y;

  -- an old plan (plan_history) with similar material, u2 worked 5 h that day → counts like a plan entry: (7 + 5) → 5–7 h
  insert into public.plan_history (date, venue, phase, items, user_ids) values
    (current_date - 7, 'zz', 'aufbau', '{"zzstuhl": 110}', array[v_u2]);
  insert into public.shifts (user_id, position_role, start_time, end_time, pause_mins, status, shift_date) values
    (v_u2, 'MA Minijob', '10:00', '15:00', 0, 'offen', current_date - 7);

  -- not logged in: nothing
  select count(*) into n from public.plan_duration_estimate(array[v_t]);
  if n <> 0 then raise exception 'anonymous call got rows'; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', v_u1, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select * into r from public.plan_duration_estimate(array[v_t, v_x]) where shift_id = v_t;
  if r is null or r.hours_from <> 5 or r.hours_to <> 7 or r.jobs <> 2 then raise exception 'estimate wrong: %', row_to_json(r); end if;
  select * into r from public.plan_duration_estimate(array[v_y]);
  if r is null or r.hours_from <> 5 or r.jobs <> 2 then raise exception 'entry without crew wrong: %', row_to_json(r); end if;
  select count(*) into n from public.plan_duration_estimate(array[v_x]);
  if n <> 0 then raise exception 'entry without similar material got an estimate'; end if;
  reset role;
end $$;
