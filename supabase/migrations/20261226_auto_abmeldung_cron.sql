-- Daily run of the Edge Function auto-deregister (8:05 UTC = 9:05 Berlin in winter, 10:05 in summer). It does nothing
-- while the tick „Automatisch abmelden“ (app_settings.auto_deregister_enabled) is off, so this job is harmless by itself.
-- The request (URL, headers with the project's key) is copied from send-reminders-daily, only the function name changes.
-- Rollback: select cron.unschedule('auto-deregister-daily');
select cron.schedule('auto-deregister-daily', '5 8 * * *',
  replace(command, '/functions/v1/send-reminders', '/functions/v1/auto-deregister'))
from cron.job where jobname = 'send-reminders-daily';
