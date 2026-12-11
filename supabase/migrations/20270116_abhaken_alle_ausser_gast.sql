-- Material abhaken from the folder (Patryk, 11.12.2026): every MA may see and tick the lists of an Auftragsbestätigung
-- (job:<nr>), without being planned and without a date window; Gast never, Buchhaltung reads only (policies as before).
-- Wochenplan-only lists (plan:…) keep the rule "planned on that shift, yesterday to tomorrow".
-- Replaces the event window of 20270115 (order_event_days had no other use and goes).
-- Rollback: supabase/rollback/20270116_abhaken_alle_ausser_gast_rollback.sql. Check: supabase/tests/abhaken_alle_ausser_gast_check.sql.
create or replace function public.order_check_mine(p_list text, p_keys text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select p_list like 'job:%' or exists (
    select 1 from public.plan_assignments pa join public.plan_shifts ps on ps.id = pa.shift_id
    where pa.user_id = (select auth.uid())
      and ps.date between current_date - 1 and current_date + 1
      and ps.key = any(coalesce(p_keys, '{}')))
$$;
drop function if exists public.order_event_days(text);
