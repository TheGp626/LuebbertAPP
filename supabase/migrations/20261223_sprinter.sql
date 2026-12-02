-- Sprinterfahrer (Briefing 26.11.2026): Führerschein and Sprinter-Erfahrung as entries in the profile, filter
-- „Kann Sprinter fahren“ (both ticked) in Büro → Mitarbeitende. Comes on top of Hand / Senior Hand / AL, no own slot type.
-- Written like the other profile fields (app_users UPDATE: PL, Buchhaltung, Admin).
-- Rollback: supabase/rollback/20261223_sprinter_rollback.sql.
alter table public.app_users
  add column if not exists driving_licence boolean not null default false,
  add column if not exists sprinter_experience boolean not null default false;
