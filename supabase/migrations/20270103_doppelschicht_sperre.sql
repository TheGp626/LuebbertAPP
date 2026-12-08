-- Doppelte-Schicht-Sperre without a race (audit 08.12.2026): two protocols with the same person saved at the same moment
-- (two ALs, or a retry while the first save still runs) each did not see the other's uncommitted row, so both passed.
-- A per-person transaction lock makes those saves wait for each other; saves of different people are not slowed.
-- Rollback: supabase/rollback/20270103_doppelschicht_sperre_rollback.sql. Check: supabase/tests/doppelschicht_sperre_check.sql.

create or replace function public.shifts_overlap_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare o record;
begin
  if new.protocol_id is null or new.user_id is null
     or new.shift_date is null or new.start_time is null or new.end_time is null then
    return new;
  end if;
  -- two saves of the same person at once must not both pass the check below before either commits
  perform pg_advisory_xact_lock(hashtext('shifts_overlap_guard:' || new.user_id::text));
  select s.start_time, s.end_time, s.shift_date, coalesce(p.job_no, pr.name, 'ohne Nummer') as what into o
    from public.shifts s
    join public.protocols p on p.id = s.protocol_id
    left join public.projects pr on pr.id = p.project_id
   where s.user_id = new.user_id
     and s.protocol_id <> new.protocol_id
     and s.id is distinct from new.id
     and s.shift_date between new.shift_date - 1 and new.shift_date + 1
     and s.start_time is not null and s.end_time is not null
     and public.shift_span(s.shift_date, s.start_time, s.end_time) && public.shift_span(new.shift_date, new.start_time, new.end_time)
   limit 1;
  if found then
    raise exception 'Doppelte Schicht: % ist am % schon von % bis % in einem anderen Protokoll (%) eingetragen.',
      (select full_name from public.app_users where id = new.user_id), to_char(o.shift_date, 'DD.MM.'),
      to_char(o.start_time, 'HH24:MI'), to_char(o.end_time, 'HH24:MI'), o.what
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
revoke execute on function public.shifts_overlap_guard() from public, anon, authenticated;

