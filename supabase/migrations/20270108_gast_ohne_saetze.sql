-- Gast no longer reads rates and internal addresses from app_settings (review 08.12.2026). Gast logs in without a PIN and
-- the app address is public: anyone could read the agency, personnel and vehicle rates, employer charges, income limits
-- and the department mail addresses. Gast's app falls back to the built-in defaults for those keys and shows no costs.
-- Every other role reads everything as before; the Edge Functions use the service role.
-- Same for plan_badges (Stufe and shift count of each person): Gast has no Wochenplan and gets nothing.
-- Rollback: supabase/rollback/20270108_gast_ohne_saetze_rollback.sql. Check: supabase/tests/gast_ohne_saetze_check.sql.
drop policy if exists rls_app_settings_select on public.app_settings;
create policy rls_app_settings_select on public.app_settings for select to authenticated
  using ((select public.app_role()) is distinct from 'Gast'
         or key not in ('agency_rates', 'personnel_rates', 'vehicle_rates', 'employer_charges', 'income_limit_minijob',
                        'income_limit_midijob', 'department_emails', 'department_routes'));

create or replace function public.plan_badges(p_ids uuid[])
returns table(user_id uuid, pay_levels jsonb, shifts integer, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select u.id,
         coalesce((select jsonb_agg(e - 'probation_until') from jsonb_array_elements(
           case when jsonb_typeof(u.pay_levels) = 'array' then u.pay_levels else '[]'::jsonb end) e), '[]'::jsonb),
         (select count(*)::int from public.shifts s where s.user_id = u.id),
         u.created_at
    from public.app_users u
   where u.id = any (coalesce(p_ids, '{}')) and (select auth.uid()) is not null and (select public.app_role()) is distinct from 'Gast';
$$;
