-- Rollback of 20261214_material_bilder: the links are gone, the Produkte catalog stays untouched.
drop table if exists public.material_pictures;
