-- Rollback of 20261223_sprinter
alter table public.app_users drop column if exists driving_licence, drop column if exists sprinter_experience;
