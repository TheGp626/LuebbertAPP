-- Assertions for migration pausiert. Run only inside a transaction that is rolled back (after the migration body).
do $$
declare v_admin uuid := gen_random_uuid(); v_p uuid := gen_random_uuid(); v_back uuid := gen_random_uuid(); n int;
begin
  insert into public.app_users (id, full_name, role, is_active, availability_enabled) values
    (v_admin, 'ZZ Admin', 'Admin', true, true),
    (v_p, 'ZZ Pausiert', 'MA', true, true),
    (v_back, 'ZZ Zurueck', 'MA', true, true);
  update public.app_users set paused_until = current_date + 30 where id = v_p;
  update public.app_users set paused_until = current_date - 1 where id = v_back;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  select count(*) into n from public.availability_people() a where a.id = v_p;
  if n <> 0 then raise exception 'paused person still offered'; end if;
  select count(*) into n from public.availability_people() a where a.id = v_back;
  if n <> 1 then raise exception 'person back from pause missing'; end if;
end $$;
