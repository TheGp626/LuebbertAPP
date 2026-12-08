-- Gast sees only files a PL/Admin released for guests (audit 08.12.2026). Gast logs in without a PIN and the app address
-- is public; before, a file was hidden from Gast only when its name said Auftragsbestätigung/Angebot/Rechnung…, so
-- "AB_26-0447.pdf", "Lieferschein.pdf" or "Quote.pdf" were open to anyone. Now a tick per file (folder_files.for_guests,
-- in the file's "…" menu) decides; new uploads start hidden. Existing plans (PDF/picture, not internal by name, the
-- rule of the Pläne list) stay visible, so nothing guests use today disappears.
-- Same rule for the list (folder_files) and the download (storage project-files: the object must belong to a released row).
-- Rollback: supabase/rollback/20270107_gast_freigabe_rollback.sql. Check: supabase/tests/gast_freigabe_check.sql.

alter table public.folder_files add column if not exists for_guests boolean not null default false;

update public.folder_files set for_guests = true
 where name !~* '(auftrags?best|angebot|rechnung|kalkulation|kostenvoranschlag|lieferschein)'
   and (coalesce(file_type, '') ~* '(pdf|image)' or name ~* '\.(pdf|jpe?g|png|gif|webp|heic)$');

drop policy if exists rls_folder_files_select on public.folder_files;
create policy rls_folder_files_select on public.folder_files for select to authenticated
  using ((select public.app_role()) <> 'Gast' or for_guests);

drop policy if exists rls_objects_select on storage.objects;
create policy rls_objects_select on storage.objects for select to authenticated
  using (bucket_id = any (array['project-files', 'product-images', 'product-pdfs', 'product-videos'])
    and (bucket_id <> 'project-files' or (select public.app_role()) <> 'Gast'
      or exists (select 1 from public.folder_files f
                  where f.for_guests and f.folder_id::text = split_part(objects.name, '/', 1)
                    and right(f.file_url, length(objects.name) + 15) = '/project-files/' || objects.name)));
