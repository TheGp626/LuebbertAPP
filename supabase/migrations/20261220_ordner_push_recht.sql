-- notify-folder records which ALs were already pushed (project_folders.notified_al_ids). service_role only had
-- select/delete on project_folders (for cleanup-folders), so every folder push failed with 42501 since then
-- ("permission denied for table project_folders", seen 23.11.2026). Only that one column becomes writable.
grant update (notified_al_ids) on public.project_folders to service_role;
