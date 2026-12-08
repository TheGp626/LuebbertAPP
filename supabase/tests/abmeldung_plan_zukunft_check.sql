-- Assertions for migration abmeldung_plan_zukunft. Run only inside a transaction that is rolled back (after the migration body).
do $$
declare v_u uuid := gen_random_uuid(); v_week uuid; v_s uuid; n int;
begin
  insert into public.app_users (id, full_name, role, is_active, employment_type, created_at)
    values (v_u, 'ZZ AA Geplant', 'MA', true, 'Minijob', now() - interval '300 days');
  -- never worked, but planned in 7 days → not on the watch list at all
  insert into public.plan_weeks (year, kw, week_start, week_end) values (2099, 3, '2099-01-12', '2099-01-18') returning id into v_week;
  insert into public.plan_shifts (week_id, date, key) values (v_week, current_date + 7, 'zz|zukunft') returning id into v_s;
  insert into public.plan_assignments (shift_id, name, user_id) values (v_s, 'ZZ AA Geplant', v_u);
  select count(*) into n from public.inactivity_watch(current_date) where user_id = v_u;
  if n <> 0 then raise exception 'future plan did not count as activity'; end if;
  raise notice 'abmeldung_plan_zukunft_check: ok';
end $$;
