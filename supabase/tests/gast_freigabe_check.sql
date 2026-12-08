-- Check of 20270107_gast_freigabe.sql (run after it is applied). Always rolls back: the last line raises.
do $$
declare gast uuid; ma uuid; v_folder uuid; v_plan uuid; v_ab uuid; n_all int; n_ma int;
begin
  select id into gast from public.app_users where role = 'Gast' and is_active is not false order by id limit 1;
  select id into ma from public.app_users where role = 'MA' and is_active is not false order by id limit 1;
  select id into v_folder from public.project_folders order by created_at desc limit 1;
  if gast is null or ma is null or v_folder is null then raise exception 'need one active Gast, one MA and a folder'; end if;
  insert into public.folder_files (folder_id, name, file_url, file_type, for_guests) values
    (v_folder, 'Setup Foyer.pdf', 'https://x/storage/v1/object/public/project-files/' || v_folder || '/1_a_Setup_Foyer.pdf', 'application/pdf', true)
    returning id into v_plan;
  -- a released-by-nobody "AB" that the old name rule let through
  insert into public.folder_files (folder_id, name, file_url, file_type) values
    (v_folder, 'AB_26-0447.pdf', 'https://x/storage/v1/object/public/project-files/' || v_folder || '/2_b_AB_26-0447.pdf', 'application/pdf')
    returning id into v_ab;
  insert into storage.objects (bucket_id, name) values ('project-files', v_folder || '/1_a_Setup_Foyer.pdf'), ('project-files', v_folder || '/2_b_AB_26-0447.pdf');
  select count(*) into n_all from public.folder_files;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', gast, 'role', 'authenticated')::text, true);
  if exists (select 1 from public.folder_files where not for_guests) then raise exception 'Gast sees a file not released'; end if;
  if not exists (select 1 from public.folder_files where id = v_plan) then raise exception 'Gast misses the released plan'; end if;
  if exists (select 1 from storage.objects where name = v_folder || '/2_b_AB_26-0447.pdf') then raise exception 'Gast can download the AB'; end if;
  if not exists (select 1 from storage.objects where name = v_folder || '/1_a_Setup_Foyer.pdf') then raise exception 'Gast cannot download the plan'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', ma, 'role', 'authenticated')::text, true);
  select count(*) into n_ma from public.folder_files;
  if n_ma <> n_all then raise exception 'MA must still see all % files, sees %', n_all, n_ma; end if;
  raise exception 'ALL CHECKS PASSED (rolled back)';
end $$;
