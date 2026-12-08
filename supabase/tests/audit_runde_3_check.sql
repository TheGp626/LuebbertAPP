-- Assertions for migration audit_runde_3. Run only inside a transaction that is rolled back (after the migration body).
do $$
declare v_bh uuid := gen_random_uuid(); v_ma uuid := gen_random_uuid(); v_new uuid := gen_random_uuid(); ok boolean; p_id uuid;
begin
  -- 1. Buchhaltung neither makes itself nor anyone else Admin; other role changes still work
  perform set_config('request.jwt.claims', '', true);
  insert into public.app_users (id, full_name, role, is_active) values (v_bh, 'ZZ R3 BH', 'Buchhaltung', true), (v_ma, 'ZZ R3 MA', 'MA', true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_bh, 'role', 'authenticated')::text, true);
  set local role authenticated;
  ok := false;
  begin update public.app_users set role = 'Admin' where id = v_bh; exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'Buchhaltung made itself Admin'; end if;
  ok := false;
  begin update public.app_users set role = 'Admin' where id = v_ma; exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'Buchhaltung made someone Admin'; end if;
  ok := false;
  begin insert into public.app_users (id, full_name, role, is_active) values (v_new, 'ZZ R3 Neu', 'Admin', true);
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'Buchhaltung created an Admin'; end if;
  update public.app_users set role = 'AL' where id = v_ma;
  reset role;
  if (select role from public.app_users where id = v_ma) <> 'AL' then raise exception 'Buchhaltung role change blocked'; end if;

  -- 4. an insert with can_drive and no functions keeps the driver
  perform set_config('request.jwt.claims', '', true);
  insert into public.app_users (id, full_name, role, is_active, can_drive) values (v_new, 'ZZ R3 Fahrer', 'MA', true, true);
  if not (select can_drive and 'Fahrer' = any(functions) from public.app_users where id = v_new) then
    raise exception 'can_drive lost on insert';
  end if;

  -- 2. a released first send claim leaves the protocol unsent
  select id into p_id from public.protocols where mailed_at is null limit 1;
  if p_id is not null then
    update public.protocols set mailed_at = now() where id = p_id;
    update public.protocols set mailed_at = null where id = p_id;
    if (select first_mailed_at is not null or changed_after_mail_at is not null from public.protocols where id = p_id) then
      raise exception 'first_mailed_at kept after a released claim';
    end if;
  end if;

  -- 3. an invalid date no longer breaks the slot RPCs
  if public.iso_day('2026-13-45') is not null or public.iso_day('2026-02-03T08:00') <> date '2026-02-03' then
    raise exception 'iso_day wrong';
  end if;
  if position('public.iso_day(' in pg_get_functiondef('public.order_slots()'::regprocedure)) = 0
     or position('public.iso_day(' in pg_get_functiondef('public.planner_order_phases()'::regprocedure)) = 0 then
    raise exception 'slot RPCs still cast';
  end if;
  raise notice 'audit_runde_3_check: ok';
end $$;
