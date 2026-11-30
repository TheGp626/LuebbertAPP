-- Rollback of 20261220_ordner_push_recht: folder pushes fail again with 42501.
revoke update (notified_al_ids) on public.project_folders from service_role;
