-- Check of 20261230_plan_stufen.sql (run after the migration; read-only).
do $$
declare n int;
begin
  -- without a logged-in planner nothing comes back
  select count(*) into n from public.plan_badges(array(select id from public.app_users limit 5));
  if n <> 0 then raise exception 'plan_badges leaked % rows without a role', n; end if;
  if has_function_privilege('anon', 'public.plan_badges(uuid[])', 'execute') then raise exception 'anon may call plan_badges'; end if;
  raise notice 'OK';
end $$;
