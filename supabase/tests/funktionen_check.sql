-- Assertions for migration funktionen. Run only inside a transaction that is rolled back (after the migration body).
do $$
declare v uuid := gen_random_uuid(); f text[];
begin
  insert into public.app_users (id, full_name, role, is_active, functions) values (v, 'ZZ FN Kacper', 'AL', true, array['AL', 'Fahrer']);
  if not (select can_drive from public.app_users where id = v) then raise exception 'Fahrer did not set can_drive'; end if;
  update public.app_users set can_drive = false where id = v;            -- old app switches „Kann Fahrer“ off
  select functions into f from public.app_users where id = v;
  if 'Fahrer' = any(f) or not ('AL' = any(f)) then raise exception 'can_drive off did not remove Fahrer: %', f; end if;
  update public.app_users set functions = array['AL', 'Sprinter'] where id = v;
  if not (select sprinter_experience from public.app_users where id = v) then raise exception 'Sprinter did not set sprinter_experience'; end if;
  begin
    update public.app_users set functions = array['Koch'] where id = v;
    raise exception 'unknown function accepted';
  exception when check_violation then null; end;
  raise notice 'funktionen_check: ok';
end $$;
