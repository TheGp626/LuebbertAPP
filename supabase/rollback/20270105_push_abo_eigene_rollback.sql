drop policy if exists rls_push_subscriptions_update on public.push_subscriptions;
create policy rls_push_subscriptions_update on public.push_subscriptions for update to authenticated
  using (true) with check (user_id = (select auth.uid()));
