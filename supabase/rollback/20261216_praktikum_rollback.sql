-- Rollback of 20261216_praktikum: Praktikum people become Fest (also without rate), then the old check.
update public.app_users set employment_type = 'Fest', is_fest = true where employment_type = 'Praktikum';
alter table public.app_users drop constraint if exists app_users_employment_type_check;
alter table public.app_users add constraint app_users_employment_type_check
  check (employment_type in ('Minijob', 'Midijob', 'Rechnung', 'Fest'));
