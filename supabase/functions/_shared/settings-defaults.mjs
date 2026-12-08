// Admin settings (table app_settings) with the defaults that reproduce the behaviour before the table existed.
// Pure → testable with `node --test`; js/settings.js mirrors the same values for the app.

export const SETTINGS_DEFAULTS = Object.freeze({
  reminders_enabled: true,
  plan_reminders_enabled: false,
  evening_push_enabled: false,
  evening_push_hour: 18,
  plan_change_push_enabled: true,
  folder_push_enabled: true,
  folder_autodelete_enabled: true,
  protocol_mail_enabled: true,
  mail_test_mode: true,
  billing_cutoff: 20,
  availability_for_all: false,
  department_mail_enabled: true,
  department_mail_test_mode: true,
  auto_deregister_enabled: false, // auto-deregister: automatische Abmeldung nach inactive_months (migration 20261224)
  // protocol area → department (lager | logistik | tischlerei | stoffe | floristik | '' = no mail)
  department_routes: Object.freeze({ logistik: 'lager', mobiliar: 'lager', tischlerei: '', stoffe: 'stoffe', floristik: 'floristik' }),
  // department → address ('' = no mail); only @peterluebbert.de, checked again in send-protocol-mail
  department_emails: Object.freeze({ lager: 'lager@peterluebbert.de', logistik: '', tischlerei: '', stoffe: 'Stoffe@peterluebbert.de', floristik: 'Florist@peterluebbert.de' }),
});

// rows: [{key, value}] from app_settings, or null when the read failed.
// Unknown keys are dropped; a value of the wrong type keeps the default.
export function withDefaults(rows) {
  const out = { ...SETTINGS_DEFAULTS };
  // Read failed: the scheduled sends stay off (the Admin may have switched them off; the next cron run reads again)
  if (!rows) Object.assign(out, { reminders_enabled: false, plan_reminders_enabled: false, evening_push_enabled: false, auto_deregister_enabled: false });
  for (const r of rows || []) {
    if (!(r.key in SETTINGS_DEFAULTS)) continue;
    if (typeof r.value === typeof SETTINGS_DEFAULTS[r.key]) out[r.key] = r.value;
  }
  // Not enumerable: existing callers see the same object as before; only cleanup-folders checks it
  Object.defineProperty(out, '_read_failed', { value: !rows });
  return out;
}
