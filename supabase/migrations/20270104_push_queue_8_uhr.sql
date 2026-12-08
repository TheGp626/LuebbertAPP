-- Night pushes (push_queue, Ruhezeit 20–8 Uhr) go out at 8 Uhr instead of with the 9-Uhr reminders (audit 08.12.2026).
-- send-reminders now sends the queue in every run outside the Ruhezeit and only then checks for 9 Uhr. Its cron
-- send-reminders-daily runs at :05/:20/:35/:50 of 7 and 8 UTC, so in winter the queue already goes at 8:05 Berlin; in
-- summer 7:05 UTC is 9:05 Berlin. This extra call at 6:02 UTC (8:02 Berlin in summer; 7:02 in winter, Ruhezeit, does
-- nothing) closes that gap. The request is copied from send-reminders-daily.
-- Rollback: select cron.unschedule('push-queue-flush');
select cron.schedule('push-queue-flush', '2 6 * * *', command)
from cron.job where jobname = 'send-reminders-daily';
