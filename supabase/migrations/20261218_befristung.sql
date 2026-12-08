-- Befristung (Jenni, Briefing 26.11.2026, C4): app_users.fixed_term_until = befristet bis. The app reminds the
-- Personalteam 3 months before (Kasten „Befristung endet“). Rollback: supabase/rollback/20261218_befristung_rollback.sql.
alter table public.app_users add column if not exists fixed_term_until date;
