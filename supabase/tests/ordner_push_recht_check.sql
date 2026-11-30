-- Assertions for migration ordner_push_recht (read-only).
do $$
begin
  if not has_column_privilege('service_role', 'public.project_folders', 'notified_al_ids', 'UPDATE') then
    raise exception 'service_role cannot update project_folders.notified_al_ids';
  end if;
  if has_column_privilege('service_role', 'public.project_folders', 'name', 'UPDATE') then
    raise exception 'service_role may update more than notified_al_ids';
  end if;
end $$;
