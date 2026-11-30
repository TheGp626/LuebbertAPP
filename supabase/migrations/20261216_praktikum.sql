-- Beschäftigungsart „Praktikum“ (Jenni, Briefing 26.11.2026): Praktikant:innen arbeiten ohne Stundensatz, like Fest.
-- The app keeps Praktikum at 0 € (PERSONNEL_RATE_DEFAULTS); app_settings.personnel_rates stays with its four types.
-- Rollback: supabase/rollback/20261216_praktikum_rollback.sql. Check: supabase/tests/praktikum_check.sql.
alter table public.app_users drop constraint if exists app_users_employment_type_check;
alter table public.app_users add constraint app_users_employment_type_check
  check (employment_type in ('Minijob', 'Midijob', 'Rechnung', 'Fest', 'Praktikum'));
