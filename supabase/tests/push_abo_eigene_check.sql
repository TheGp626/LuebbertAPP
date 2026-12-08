-- Assertions for migration push_abo_eigene. Run only inside a transaction that is rolled back (after the migration body).
do $$
begin
  if (select qual from pg_policies where tablename = 'push_subscriptions' and policyname = 'rls_push_subscriptions_update') = 'true' then
    raise exception 'push_subscriptions update still open for everyone';
  end if;
  raise notice 'push_abo_eigene_check: ok';
end $$;
