-- Material-Bilder: the links are readable by everyone who is logged in (guests included), like products and product_images.
-- Writing stays with MA, AL, PL and Admin. Rollback: supabase/rollback/20261215_material_bilder_alle_lesen_rollback.sql.
drop policy rls_material_pictures_select on public.material_pictures;
create policy rls_material_pictures_select on public.material_pictures for select to authenticated using (true);
