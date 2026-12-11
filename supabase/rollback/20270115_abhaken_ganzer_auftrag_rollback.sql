-- Rollback of 20270115_abhaken_ganzer_auftrag: order_check_mine as in 20261119_material_abhaken, new functions gone.
create or replace function public.order_check_mine(p_list text, p_keys text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.plan_assignments pa join public.plan_shifts ps on ps.id = pa.shift_id
    where pa.user_id = (select auth.uid())
      and ps.date between current_date - 1 and current_date + 1
      and (ps.key = any(coalesce(p_keys, '{}'))
           or (p_list like 'job:%' and exists (select 1 from public.order_plan_links l
                where l.job_no = substr(p_list, 5) and l.plan_key = ps.key and l.plan_date = ps.date))))
$$;
drop function if exists public.order_check_event(text);
drop function if exists public.order_event_days(text);
