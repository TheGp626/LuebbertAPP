-- Rollback of 20261218_befristung
alter table public.app_users drop column if exists fixed_term_until;
