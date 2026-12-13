-- Rollback of 20270113_plan_history (run the rollback of the function change that reads it first, if any).
drop table if exists public.plan_history;
