-- Back to the name rule of 20261130_gast_ohne_interne_dokumente.
drop policy if exists rls_folder_files_select on public.folder_files;
create policy rls_folder_files_select on public.folder_files for select to authenticated
  using ((select public.app_role()) <> 'Gast' or not public.is_internal_doc(name));

drop policy if exists rls_objects_select on storage.objects;
create policy rls_objects_select on storage.objects for select to authenticated
  using (bucket_id = any (array['project-files', 'product-images', 'product-pdfs', 'product-videos'])
    and (bucket_id <> 'project-files' or (select public.app_role()) <> 'Gast' or not public.is_internal_doc(name)));

alter table public.folder_files drop column if exists for_guests;
