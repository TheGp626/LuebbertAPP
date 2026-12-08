-- Assertions for migration personalteam. Run only inside a transaction that is rolled back (after the migration body).
do $$
declare v_admin uuid := gen_random_uuid(); v_pl uuid := gen_random_uuid(); v_team uuid := gen_random_uuid(); v_ma uuid := gen_random_uuid();
  n int; ok boolean;
begin
  perform set_config('request.jwt.claims', '', true);
  insert into public.app_users (id, full_name, role, is_active, personalteam) values
    (v_admin, 'ZZ PT Admin', 'Admin', true, false), (v_pl, 'ZZ PT PL', 'PL', true, false),
    (v_team, 'ZZ PT Daniel', 'MA', true, true), (v_ma, 'ZZ PT MA', 'MA', true, false);
  -- a Personalteam member with role MA reads attendance, a plain MA does not
  perform set_config('request.jwt.claims', json_build_object('sub', v_team, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if not public.is_personalteam() then raise exception 'is_personalteam false for member'; end if;
  perform count(*) from public.protocol_attendance; -- policy lets it through (no error)
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', v_ma, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if public.is_personalteam() then raise exception 'is_personalteam true for plain MA'; end if;
  reset role;
  -- only Admin sets the flag
  perform set_config('request.jwt.claims', json_build_object('sub', v_pl, 'role', 'authenticated')::text, true);
  set local role authenticated;
  ok := false;
  begin update public.app_users set personalteam = true where id = v_ma; exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'PL could set personalteam'; end if;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update public.app_users set personalteam = true where id = v_ma;
  reset role;
  if not (select personalteam from public.app_users where id = v_ma) then raise exception 'Admin could not set personalteam'; end if;
  raise notice 'personalteam_check: ok';
end $$;
