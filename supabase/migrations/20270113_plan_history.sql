-- Alte Wochenpläne für die Dauer-Schätzung (Patryk 09.12.2026): weeks from before the Wochenplan feature (PDFs read with the
-- app's own reader, KW 17–40 of 2026), imported once by hand. Only what plan_duration_estimate needs: date, venue, phase,
-- material kinds with quantities ({"stuhl": 120, "bar": 7}) and the matched app users of the crew (no drivers, agencies or
-- PL). Nobody reads it directly (RLS on, no policy, no grants): it never shows in the Wochenplan, sends no push and counts
-- as no activity anywhere.
-- Rollback: supabase/rollback/20270113_plan_history_rollback.sql. Check: supabase/tests/dauer_mit_historie_check.sql.

create table if not exists public.plan_history (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  venue text,
  phase text not null check (phase in ('aufbau', 'abbau', 'umbau')),
  items jsonb not null check (jsonb_typeof(items) = 'object'),
  user_ids uuid[] not null default '{}',
  created_at timestamptz not null default now()
);
alter table public.plan_history enable row level security;
revoke all on public.plan_history from public, anon, authenticated;
grant all on public.plan_history to service_role;
