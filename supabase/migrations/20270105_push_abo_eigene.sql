-- push_subscriptions: update only own rows (audit 08.12.2026). The update policy had using (true): any logged-in user,
-- Gast included, could move other people's devices to themselves. No app (live, testing, experimental) updates the table
-- directly; a device changing owner goes through register_push_subscription (security definer).
-- Rollback: supabase/rollback/20270105_push_abo_eigene_rollback.sql. Check: supabase/tests/push_abo_eigene_check.sql.
drop policy if exists rls_push_subscriptions_update on public.push_subscriptions;
create policy rls_push_subscriptions_update on public.push_subscriptions for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
