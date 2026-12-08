-- Assertions for migration pin_sperre_atomar. Run only inside a transaction that is rolled back (after the migration body).
do $$
declare v_u uuid; r public.pin_lockouts; i int;
begin
  select id into v_u from public.app_users where role is distinct from 'Gast' limit 1;
  delete from public.pin_lockouts where user_id = v_u;
  delete from public.pin_fail_log;
  -- 5 tries are counted before the PIN is checked; the 6th is refused even when none of them reported back (parallel)
  for i in 1..5 loop
    r := public.pin_attempt_begin(v_u, 5, 15);
    if r.locked_until is not null or r.failed_count <> i then raise exception 'try % refused: %', i, row_to_json(r); end if;
  end loop;
  r := public.pin_attempt_begin(v_u, 5, 15);
  if r.locked_until is null or r.lock_count <> 1 then raise exception '6th try not locked: %', row_to_json(r); end if;
  -- locked: further tries do not count and do not extend
  r := public.pin_attempt_begin(v_u, 5, 15);
  if r.lock_count <> 1 then raise exception 'lock extended while locked'; end if;
  -- the next lock lasts twice as long (30 min)
  update public.pin_lockouts set locked_until = now() - interval '1 second' where user_id = v_u;
  for i in 1..5 loop r := public.pin_attempt_begin(v_u, 5, 15); r := public.pin_attempt_failed(v_u, 5, 15); end loop;
  if r.lock_count <> 2 or r.locked_until < now() + interval '29 minutes' then raise exception 'second lock not doubled: %', row_to_json(r); end if;
  -- whole app: 50 wrong PINs in an hour → everyone waits, without storing a lock
  insert into public.pin_fail_log (at) select now() from generate_series(1, 50);
  delete from public.pin_lockouts where user_id = v_u;
  r := public.pin_attempt_begin(v_u, 5, 15);
  if r.locked_until is null then raise exception 'global cap not applied'; end if;
  if (select locked_until from public.pin_lockouts where user_id = v_u) is not null then raise exception 'global cap stored a lock'; end if;
  raise notice 'pin_sperre_atomar_check: ok';
end $$;
