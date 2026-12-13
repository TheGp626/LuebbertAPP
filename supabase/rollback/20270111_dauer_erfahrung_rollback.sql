-- Rollback of 20270111_dauer_erfahrung: the estimate function removed (the app then just shows no "Dauer" block).
drop function if exists public.plan_duration_estimate(uuid[]);
