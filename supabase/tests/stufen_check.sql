-- Assertions for migration stufen. Run only inside a transaction that is rolled back (after the migration body).
do $$
declare v_admin uuid := gen_random_uuid(); v_ma uuid := gen_random_uuid(); r record; ok boolean := false;
begin
  perform set_config('request.jwt.claims', '', true);
  insert into public.app_users (id, full_name, role, is_active, employment_type, role_rates, pay_levels) values
    (v_admin, 'ZZ ST Admin', 'Admin', true, 'Fest', '[]', '[]'),
    (v_ma, 'ZZ ST Max', 'MA', true, 'Minijob', '[]', '[{"from": "2027-01-01", "level": "Hand"}]');
  insert into public.app_user_private (user_id, hourly_rate_conni, income_limit) values (v_ma, 21, 1000);
  insert into public.shifts (user_id, position_role, start_time, end_time, pause_mins, status, shift_date) values
    (v_ma, 'MA Minijob', '08:00', '16:00', 0, 'offen', date '2026-12-15'),  -- 2026: general Lohn 21 € → 168 €
    (v_ma, 'MA Minijob', '08:00', '16:00', 0, 'offen', date '2027-01-05'),  -- 2027, Hand: 17 € → 136 €
    (v_ma, 'AL Minijob', '08:00', '16:00', 0, 'offen', date '2027-01-06');  -- 2027 as AL: 25 € → 200 €
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  set local role authenticated;
  -- 168 + 136 + 200 = 504 € of 1000 € → 50 %
  select * into r from public.income_shares_day(array[v_ma], date '2026-12-01', date '2027-01-31', date '2026-01-01', 0);
  if r.pct <> 50 then raise exception 'level rates wrong: %', row_to_json(r); end if;
  reset role;
  begin
    update public.app_users set pay_levels = '[{"from": "2027-01-15", "level": "Hand"}]' where id = v_ma;
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'a level change not on the 1st was accepted'; end if;
  raise notice 'stufen_check: ok';
end $$;
