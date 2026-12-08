// Ruhezeit für Push (Briefing 26.11.2026, Patryk 30.11.: gilt für alle Benachrichtigungen): 20:00–8:00 Uhr Berlin.
// Pushes in that time wait in push_queue and go out with the morning run of send-reminders.
export const QUIET_FROM = 20, QUIET_TO = 8;

export function berlinHourOf(now) {
  return +new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', hourCycle: 'h23' }).format(now);
}
export function isQuietHour(now) {
  const h = berlinHourOf(now);
  return h >= QUIET_FROM || h < QUIET_TO;
}
