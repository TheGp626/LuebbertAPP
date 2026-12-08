-- Night pushes (push_queue, Ruhezeit 20–8 Uhr) go out at 8 Uhr instead of with the 9-Uhr reminders (audit 08.12.2026).
-- send-reminders sends the queue in every run outside the Ruhezeit and only then checks for 9 Uhr, so this extra call
-- at 6:02 and 7:02 UTC (8:02 Berlin in summer resp. winter; the other one falls in the Ruhezeit and does nothing)
-- flushes the queue and changes nothing else. The request is copied from send-reminders-daily.
-- Rollback: select cron.unschedule('push-queue-flush');
select cron.schedule('push-queue-flush', '2 6,7 * * *', command)
from cron.job where jobname = 'send-reminders-daily';
