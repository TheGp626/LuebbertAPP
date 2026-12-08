-- Rollback of 20261215_material_bilder_alle_lesen: reading limited to the roles again.
drop policy rls_material_pictures_select on public.material_pictures;
create policy rls_material_pictures_select on public.material_pictures for select to authenticated
  using ((select public.app_role()) in ('MA', 'AL', 'PL', 'Buchhaltung', 'Admin'));
