-- Assertions for migration drei_stunden_tag. Run only inside a transaction that is rolled back (after the migration body).
do $$
declare v_admin uuid := gen_random_uuid(); v_ma uuid := gen_random_uuid(); r record;
begin
  perform set_config('request.jwt.claims', '', true);
  if (select value from public.app_settings where key = 'min_hours_max_gap') is null then raise exception 'setting row missing'; end if;
  insert into public.app_users (id, full_name, role, is_active, employment_type, role_rates) values
    (v_admin, 'ZZ DT Admin', 'Admin', true, 'Fest', '[]'),
    (v_ma, 'ZZ DT Max Muster', 'MA', true, 'Minijob', '[{"role": "MA Minijob", "rate_conni": 10}]');
  insert into public.app_user_private (user_id, hourly_rate_conni, income_limit) values (v_ma, null, 1000);
  insert into public.shifts (user_id, position_role, start_time, end_time, pause_mins, status, shift_date) values
    -- day 1: 8–10 and 10:45–12:15 (45 min break) → one Einsatz, 3.5 h
    (v_ma, 'MA Minijob', '08:00', '10:00', 0, 'offen', current_date),
    (v_ma, 'MA Minijob', '10:45', '12:15', 0, 'offen', current_date),
    -- day 2: 8–9 and 12–13 (3 h break) → two Einsätze, 3 h + 3 h
    (v_ma, 'MA Minijob', '08:00', '09:00', 0, 'offen', current_date - 1),
    (v_ma, 'MA Minijob', '12:00', '13:00', 0, 'offen', current_date - 1),
    -- day 3: 8–9 and 9:30–10:00 → one Einsatz under 3 h → 3 h (filled-up 1.5 h on the first shift)
    (v_ma, 'MA Minijob', '08:00', '09:00', 0, 'offen', current_date - 2),
    (v_ma, 'MA Minijob', '09:30', '10:00', 0, 'offen', current_date - 2),
    -- start = end: counts nothing
    (v_ma, 'MA Minijob', '08:00', '08:00', 0, 'offen', current_date - 3);
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  set local role authenticated;
  -- 3.5 + 6 + 3 = 12.5 h × 10 € = 125 € of 1000 € → 13 %
  select * into r from public.income_shares_day(array[v_ma], current_date - 5, current_date + 1, current_date - 60, 1);
  if r.hours <> 12.5 or r.pct <> 13 then raise exception 'day logic wrong: %', row_to_json(r); end if;
  -- the old function (live app) is unchanged: 3 h per shift (6 + 6 + 6) and the start = end shift counts 3 h too → 21 h
  select * into r from public.income_shares(array[v_ma], current_date - 5, current_date + 1, current_date - 60, 1);
  if r.hours <> 21.0 then raise exception 'income_shares changed: %', row_to_json(r); end if;
  reset role;
  -- the setting is checked by the server
  begin
    perform public.apply_app_settings('{"min_hours_max_gap": 2.5}'::jsonb, v_admin);
    raise exception 'fractional gap accepted';
  exception when others then
    if sqlerrm not like 'invalid_setting%' then raise; end if;
  end;
  perform public.apply_app_settings('{"min_hours_max_gap": 90}'::jsonb, v_admin);
  raise notice 'drei_stunden_tag_check: ok';
end $$;
