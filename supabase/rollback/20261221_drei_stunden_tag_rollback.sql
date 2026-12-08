-- Rollback of 20261221_drei_stunden_tag: income_shares_day, the setting check and the setting row removed
-- (income_shares itself was never changed).
do $$
declare def text := pg_get_functiondef('public.apply_app_settings(jsonb,uuid)'::regprocedure);
begin
  execute replace(def, 'elsif k = ''min_hours_max_gap'' then
      if jsonb_typeof(v) <> ''number'' then raise exception ''invalid_setting: %'', k; end if;
      n := v::text::numeric;
      if n <> trunc(n) or n < 0 or n > 600 then raise exception ''invalid_setting: %'', k; end if;
    ', '');
end $$;
delete from public.app_settings where key = 'min_hours_max_gap';
drop function if exists public.income_shares_day(uuid[], date, date, date, integer);
