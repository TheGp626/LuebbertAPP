-- Check of 20261230_plan_stufen.sql (run after the migration; read-only).
do $$
declare n int;
begin
  -- without a login nothing comes back, and anon may not call it
  select count(*) into n from public.plan_badges(array(select id from public.app_users limit 5));
  if n <> 0 then raise exception 'plan_badges leaked % rows without a login', n; end if;
  if has_function_privilege('anon', 'public.plan_badges(uuid[])', 'execute') then raise exception 'anon may call plan_badges'; end if;
  -- the probation date never leaves the function
  if pg_get_functiondef('public.plan_badges(uuid[])'::regprocedure) not like '%- ''probation_until''%' then raise exception 'probation_until not stripped'; end if;
  raise notice 'OK';
end $$;
