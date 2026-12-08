-- Ruhezeit für Push (Briefing 26.11.2026, Patryk 30.11.: alle Benachrichtigungen): 20–8 Uhr Berlin. pushTo() puts pushes of
-- that time here; send-reminders sends them in its 9-Uhr run (flushPushQueue) and deletes sent rows after 30 days.
-- Only the Edge Functions (service role) read and write it. Rollback: supabase/rollback/20261219_push_ruhezeit_rollback.sql.
create table if not exists public.push_queue (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  title text not null,
  body text not null,
  url text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists push_queue_open on public.push_queue (created_at) where sent_at is null;
alter table public.push_queue enable row level security;
revoke all on public.push_queue from public, anon, authenticated;
grant all on public.push_queue to service_role;
