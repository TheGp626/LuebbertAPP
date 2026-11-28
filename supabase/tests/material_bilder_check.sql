-- Assertions for migration material_bilder. Run only inside a transaction that is rolled back (after the migration body).
do $$
declare v_p uuid; n int; bad boolean := false;
begin
  perform set_config('request.jwt.claims', '', true);
  insert into public.products (name) values ('ZZ Testtisch') returning id into v_p;
  insert into public.material_pictures (item_name_norm, product_id) values ('loungetisch "acryl"', v_p);

  -- the key must be normalized: upper case or double spaces are refused
  begin
    insert into public.material_pictures (item_name_norm, product_id) values ('Loungetisch', v_p);
  exception when check_violation then bad := true; end;
  if not bad then raise exception 'check failed: a non-normalized key was accepted'; end if;
  bad := false;
  begin
    insert into public.material_pictures (item_name_norm, product_id) values ('lounge  tisch', v_p);
  exception when check_violation then bad := true; end;
  if not bad then raise exception 'check failed: a key with double spaces was accepted'; end if;

  -- one link per name
  bad := false;
  begin
    insert into public.material_pictures (item_name_norm, product_id) values ('loungetisch "acryl"', v_p);
  exception when unique_violation then bad := true; end;
  if not bad then raise exception 'check failed: a name was linked twice'; end if;

  -- deleting the product removes its links
  delete from public.products where id = v_p;
  select count(*) into n from public.material_pictures where item_name_norm = 'loungetisch "acryl"';
  if n <> 0 then raise exception 'check failed: the link survived its product'; end if;

  -- readable by everyone who is logged in (migration material_bilder_alle_lesen)
  if (select qual from pg_policies where schemaname = 'public' and tablename = 'material_pictures' and policyname = 'rls_material_pictures_select') <> 'true' then
    raise exception 'check failed: material_pictures is not readable by everyone who is logged in';
  end if;
end $$;
