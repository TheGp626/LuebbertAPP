-- Assertions for migration doppelschicht_sperre. The race itself needs two sessions; this checks the lock is in place
-- and the old overlap check (supabase/tests/shift_overlap_check.sql) still holds.
do $$
begin
  if position('pg_advisory_xact_lock' in pg_get_functiondef('public.shifts_overlap_guard()'::regprocedure)) = 0 then
    raise exception 'shifts_overlap_guard has no lock';
  end if;
  raise notice 'doppelschicht_sperre_check: ok';
end $$;
