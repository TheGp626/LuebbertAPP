-- Assertions for migration abhaken_ganzer_auftrag. Run only inside a transaction that is rolled back (after the migration body).
do $$
declare v_ma uuid := gen_random_uuid(); v_week uuid := gen_random_uuid(); v_shift uuid := gen_random_uuid();
  v_folder uuid := gen_random_uuid(); v_file uuid := gen_random_uuid(); r jsonb; d record;
begin
  perform set_config('request.jwt.claims', '', true);
  insert into public.app_users (id, full_name, role, is_active) values (v_ma, 'ZZ AGA MA', 'MA', true);
  insert into public.plan_weeks (id, year, kw, week_start, week_end) values (v_week, 2099, 52, current_date - 20, current_date + 3);
  insert into public.plan_shifts (id, week_id, date, key, title) values (v_shift, v_week, current_date - 1, 'zz|aga', 'ZZ anderer Job');
  insert into public.plan_assignments (shift_id, user_id, name) values (v_shift, v_ma, 'ZZ AGA MA');
  insert into public.project_folders (id, name) values (v_folder, 'ZZ AGA Ordner');
  insert into public.folder_files (id, folder_id, name, file_url) values (v_file, v_folder, 'Auftragsbestätigung zz.pdf', 'x');
  insert into public.order_parsed (file_id, parser_version, result) values (v_file, 8, jsonb_build_object('project', '98-0001', 'jobs', jsonb_build_array(
    jsonb_build_object('jobNo', '98-0001.01', 'name', 'SA // Saal', 'setup', jsonb_build_object('start', to_char(current_date, 'YYYY-MM-DD') || 'T13:00'),
      'materials', jsonb_build_array(jsonb_build_object('group', 'G', 'items', jsonb_build_array(jsonb_build_object('qty', 14, 'name', 'Buffet', 'price', 9))))),
    jsonb_build_object('jobNo', '98-0001.02', 'name', 'SA // CH II', 'setup', jsonb_build_object('start', to_char(current_date - 2, 'YYYY-MM-DD') || 'T18:00'),
      'teardown', jsonb_build_object('start', to_char(current_date + 1, 'YYYY-MM-DD') || 'T02:00'), 'materials', '[]'::jsonb))));

  select * into d from public.order_event_days('98-0001.02');
  if d.first_day <> current_date - 2 or d.last_day <> current_date + 1 then raise exception 'event days wrong: % %', d.first_day, d.last_day; end if;
  if exists (select 1 from public.order_event_days('98-0009.01')) then raise exception 'unknown job has event days'; end if;

  -- MA planned on another shift during the event: sees the whole Bestätigung and may tick every job of it
  perform set_config('request.jwt.claims', json_build_object('sub', v_ma, 'role', 'authenticated')::text, true);
  set local role authenticated;
  r := public.order_check_event('98-0001.01');
  if jsonb_array_length(r) <> 2 or r -> 1 ->> 'setupStart' not like '%T18:00' or r -> 0 -> 'materials' -> 0 -> 'items' -> 0 ->> 'name' <> 'Buffet' then raise exception 'event wrong: %', r; end if;
  if r::text like '%price%' then raise exception 'event leaks prices: %', r; end if;
  if public.order_check_event('nonsense') is not null then raise exception 'invalid job not null'; end if;
  if not public.order_check_mine('job:98-0001.02', '{}') then raise exception 'MA in the event may not tick'; end if;
  insert into public.order_checks (list_key, phase, item_key, qty, plan_date, plan_keys) values ('job:98-0001.02', 'aufbau', 'x', 1, current_date, '{}');
  if (select count(*) from public.order_checks where list_key = 'job:98-0001.02') <> 1 then raise exception 'MA cannot read own event tick'; end if;
  if public.order_check_mine('plan:zz', '{}') then raise exception 'plan list widened'; end if;
  reset role;

  -- planned only long before the event: nothing
  update public.plan_shifts set date = current_date - 10 where id = v_shift;
  perform set_config('request.jwt.claims', json_build_object('sub', v_ma, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if public.order_check_mine('job:98-0001.02', '{}') then raise exception 'MA outside the event may tick'; end if;
  reset role;

  -- event long over: nothing, even when planned during it
  update public.plan_shifts set date = current_date - 15 where id = v_shift;
  update public.order_parsed set result = jsonb_set(jsonb_set(result, '{jobs,0,setup,start}', to_jsonb(to_char(current_date - 15, 'YYYY-MM-DD') || 'T13:00')),
    '{jobs,1}', '{"jobNo": "98-0001.02", "name": "x"}') where file_id = v_file;
  perform set_config('request.jwt.claims', json_build_object('sub', v_ma, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if public.order_check_mine('job:98-0001.01', '{}') then raise exception 'MA may tick after the event'; end if;
  reset role;
  perform set_config('request.jwt.claims', '', true);
end $$;
