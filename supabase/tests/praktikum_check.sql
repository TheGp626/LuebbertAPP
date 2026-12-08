-- Assertions for migration praktikum. Run only inside a transaction that is rolled back (after the migration body).
do $$
declare v uuid := gen_random_uuid(); ok boolean := false;
begin
  insert into public.app_users (id, full_name, role, is_active, employment_type) values (v, 'ZZ Praktikum', 'MA', true, 'Praktikum');
  begin update public.app_users set employment_type = 'Ehrenamt' where id = v; exception when check_violation then ok := true; end;
  if not ok then raise exception 'unknown employment type accepted'; end if;
end $$;
