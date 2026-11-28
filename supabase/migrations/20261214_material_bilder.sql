-- Material abhaken: pictures next to the items (Daniel's wish, 27.11.). The people who tick link an item name to a product of the
-- Produkte catalog once; everyone then sees that product's picture on every list with the same item name.
--   item_name_norm  the item name lower-cased, trimmed, inner whitespace collapsed (js/material.js mcNormName does the same)
-- Rollback: supabase/rollback/20261214_material_bilder_rollback.sql. Check: supabase/tests/material_bilder_check.sql.

create table public.material_pictures (
  item_name_norm text primary key check (char_length(item_name_norm) between 1 and 300 and item_name_norm = lower(btrim(regexp_replace(item_name_norm, '\s+', ' ', 'g')))),
  product_id uuid not null references public.products(id) on delete cascade,
  linked_by uuid references public.app_users(id) on delete set null default auth.uid(),
  linked_at timestamptz not null default now()
);
create index material_pictures_product_idx on public.material_pictures (product_id);
create index material_pictures_linked_by_idx on public.material_pictures (linked_by);

alter table public.material_pictures enable row level security;
revoke all on public.material_pictures from public, anon;
grant select, insert, update, delete on public.material_pictures to authenticated;
grant all on public.material_pictures to service_role;

-- Everyone but guests sees the links; whoever may tick off material may link, change or remove one
create policy rls_material_pictures_select on public.material_pictures for select to authenticated
  using ((select public.app_role()) in ('MA', 'AL', 'PL', 'Buchhaltung', 'Admin'));
create policy rls_material_pictures_insert on public.material_pictures for insert to authenticated
  with check (linked_by = (select auth.uid()) and (select public.app_role()) in ('MA', 'AL', 'PL', 'Admin'));
create policy rls_material_pictures_update on public.material_pictures for update to authenticated
  using ((select public.app_role()) in ('MA', 'AL', 'PL', 'Admin'))
  with check (linked_by = (select auth.uid()) and (select public.app_role()) in ('MA', 'AL', 'PL', 'Admin'));
create policy rls_material_pictures_delete on public.material_pictures for delete to authenticated
  using ((select public.app_role()) in ('MA', 'AL', 'PL', 'Admin'));
