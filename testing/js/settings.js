/**
 * Admin settings (table app_settings): switches for reminders, push, protocol mails and the billing cut-off.
 * Everyone reads them (cached for offline use); only the Admin page (/admin → Einstellungen, js/admin.js) writes them,
 * through the RPC save_app_settings, which checks the Admin role on the server (no password since 23.11.2026).
 * Until that migration is applied the old RPC set_app_settings with the admin password is used as a fallback.
 * Defaults mirror supabase/functions/_shared/settings-defaults.mjs.
 */

var APP_SETTINGS_DEFAULTS = {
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
  income_limit_minijob: 603,   // default Verdienstgrenze per month by Art der Anstellung (own limit on the person wins)
  income_limit_midijob: 2000,
  inactive_months: 2,          // „Lange kein Einsatz“: everyone but Fest without a shift for this many months
  min_hours_max_gap: 60,       // 3 h day logic: a break between two Einsätze up to this many minutes keeps them one Einsatz
  availability_for_all: false,
  auto_deregister_enabled: false, // auto-deregister (daily 9 Uhr): Abmeldung nach inactive_months ohne Einsatz, mit Meldungen (migration 20261224)
  department_mail_enabled: true,
  department_mail_test_mode: true,
  department_routes: { logistik: 'lager', mobiliar: 'lager', tischlerei: '', stoffe: 'stoffe', floristik: 'floristik' },
  department_emails: { lager: 'lager@peterluebbert.de', logistik: '', tischlerei: '', stoffe: 'Stoffe@peterluebbert.de', floristik: 'Florist@peterluebbert.de' },
  vehicle_rates: (typeof PROT_VEHICLE_RATES !== 'undefined') ? PROT_VEHICLE_RATES : {}, // js/formulas.js
  personnel_rates: (typeof PERSONNEL_RATE_DEFAULTS !== 'undefined') ? PERSONNEL_RATE_DEFAULTS : {}, // js/formulas.js
  agency_rates: (typeof AGENCY_RATE_DEFAULTS !== 'undefined') ? AGENCY_RATE_DEFAULTS : {},           // js/formulas.js
  employer_charges: (typeof EMPLOYER_CHARGE_DEFAULTS !== 'undefined') ? EMPLOYER_CHARGE_DEFAULTS : {} // js/formulas.js
};
var APP_SETTINGS_CACHE_KEY = 'luebbert_app_settings';
var _appSettings = Object.assign({}, APP_SETTINGS_DEFAULTS);
var _appSettingsMeta = null;   // { updated_at, updated_by } of the newest change
var _settingsPin = null;       // admin password, memory only; only for the fallback before the migration
var _appSettingsFresh = false; // last load came from the server (not cache/defaults)
var _settingsRendered = null;  // values the settings form was rendered with

function _settingsMerge(obj) {
  var out = Object.assign({}, APP_SETTINGS_DEFAULTS);
  Object.keys(obj || {}).forEach(function(k) {
    if (k in APP_SETTINGS_DEFAULTS && typeof obj[k] === typeof APP_SETTINGS_DEFAULTS[k]
        && (k !== 'vehicle_rates' || validVehicleRates(obj[k]))
        && (k !== 'personnel_rates' || validPersonnelRates(obj[k]))
        && (k !== 'agency_rates' || validAgencyRates(obj[k]))
        && (k !== 'employer_charges' || validEmployerCharges(obj[k]))
        && (k !== 'department_routes' || validDepartmentRoutes(obj[k]))
        && (k !== 'department_emails' || validDepartmentEmails(obj[k]))) out[k] = (k === 'department_routes' || k === 'department_emails') ? Object.assign({}, APP_SETTINGS_DEFAULTS[k], obj[k]) : obj[k];
  });
  return out;
}

function appSetting(key) {
  return key in _appSettings ? _appSettings[key] : APP_SETTINGS_DEFAULTS[key];
}

// Offline start / failed read: last known values, else defaults
function appSettingsFromCache() {
  var cached = null;
  try { cached = JSON.parse(localStorage.getItem(APP_SETTINGS_CACHE_KEY) || 'null'); } catch (e) { cached = null; }
  _appSettings = _settingsMerge(cached);
  return _appSettings;
}

// Only what the admin actually changed in the form, so stale or fallback values are never written back
function changedSettings(rendered, form) {
  var out = {};
  Object.keys(form).forEach(function(k) { if (JSON.stringify(form[k]) !== JSON.stringify(rendered[k])) out[k] = form[k]; });
  return out;
}

// { name: { wk, sa, so, na? } }, 1–50 vehicles, trimmed names up to 40 chars, € 0–100000; na (night) optional; mirrors the RPC
function validVehicleRates(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  var names = Object.keys(v), money = function(x) { return typeof x === 'number' && x >= 0 && x <= 100000; };
  return names.length >= 1 && names.length <= 50 && names.every(function(n) {
    var r = v[n];
    return n === n.trim() && n.length >= 1 && n.length <= 40 && !!r && typeof r === 'object' &&
      Object.keys(r).every(function(k) { return ['wk', 'sa', 'so', 'na'].indexOf(k) !== -1; }) &&
      ['wk', 'sa', 'so'].every(function(f) { return money(r[f]); }) && (!('na' in r) || money(r.na));
  });
}

var PERSONNEL_RATE_TYPES = ['Minijob', 'Midijob', 'Rechnung', 'Fest'], PERSONNEL_RATE_FUNCS = ['MA', 'AL', 'Fahrer'];
var PERSONNEL_TYPE_LABELS = { Minijob: 'Minijob', Midijob: 'Midijob', Rechnung: 'Rechnungsschreiber', Fest: 'Festangestellt' };

// { Minijob|Midijob|Rechnung|Fest: { MA, AL, Fahrer } }, all numbers 0–1000 (mirrors the RPC)
function validPersonnelRates(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).length !== 4) return false;
  return PERSONNEL_RATE_TYPES.every(function(t) {
    var r = v[t];
    return !!r && typeof r === 'object' && Object.keys(r).length === 3 &&
      PERSONNEL_RATE_FUNCS.every(function(f) { return typeof r[f] === 'number' && r[f] >= 0 && r[f] <= 1000; });
  });
}

// { Zenjob|Rockit: { Tag, Nacht, Sonntag, Feiertag } }, all numbers 0–1000 (mirrors the RPC)
var AGENCY_NAMES = ['Zenjob', 'Rockit'], AGENCY_KINDS = ['Tag', 'Nacht', 'Sonntag', 'Feiertag'];
function validAgencyRates(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).length !== 2) return false;
  return AGENCY_NAMES.every(function(a) {
    var r = v[a];
    return !!r && typeof r === 'object' && Object.keys(r).length === 4 &&
      AGENCY_KINDS.every(function(k) { return typeof r[k] === 'number' && r[k] >= 0 && r[k] <= 1000; });
  });
}

// { Minijob, Midijob } in %, 0–100 (mirrors the RPC)
function validEmployerCharges(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).length !== 2) return false;
  return ['Minijob', 'Midijob'].every(function(t) { return typeof v[t] === 'number' && v[t] >= 0 && v[t] <= 100; });
}

// Abteilungs-Mails: protocol area → department → address (Admin setting; mirrors the RPC and send-protocol-mail)
var DEPARTMENT_AREAS = [['logistik', 'Lager / Logistik'], ['mobiliar', 'Mobiliar'], ['tischlerei', 'Tischlerei'], ['stoffe', 'Stoffe und Hussen'], ['floristik', 'Floristik']];
var DEPARTMENT_OPTIONS = [['', 'keine Mail'], ['lager', 'Lager'], ['logistik', 'Logistik'], ['tischlerei', 'Tischlerei'], ['stoffe', 'Stoffe'], ['floristik', 'Floristik']];
// Only company addresses, so a setting can never send protocol details outside
var DEPARTMENT_EMAIL_RE = /^[A-Za-z0-9._%+-]{1,64}@peterluebbert\.de$/i;
function validDepartmentEmails(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  var deps = DEPARTMENT_OPTIONS.map(function(o) { return o[0]; }).filter(Boolean);
  return Object.keys(v).every(function(k) { return deps.indexOf(k) !== -1 && typeof v[k] === 'string' && (v[k] === '' || DEPARTMENT_EMAIL_RE.test(v[k])); });
}
// Area labels whose route points at a department without an address (the mail would silently go nowhere)
function routesWithoutAddress(routes, emails) {
  if (!routes || !emails) return [];
  return DEPARTMENT_AREAS.filter(function(a) { var d = routes[a[0]]; return d && !String(emails[d] || '').trim(); }).map(function(a) { return a[1]; });
}
function validDepartmentRoutes(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  var areas = DEPARTMENT_AREAS.map(function(a) { return a[0]; }), deps = DEPARTMENT_OPTIONS.map(function(o) { return o[0]; });
  return Object.keys(v).every(function(k) { return areas.indexOf(k) !== -1 && typeof v[k] === 'string' && deps.indexOf(v[k]) !== -1; });
}

// First invalid key (unknown key, wrong type or out of range) or null; mirrors the RPC's checks
function validateSettings(changes) {
  var keys = Object.keys(changes || {});
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i], v = changes[k];
    if (!(k in APP_SETTINGS_DEFAULTS)) return k;
    if (typeof v !== typeof APP_SETTINGS_DEFAULTS[k]) return k;
    if (k === 'evening_push_hour' && (v !== Math.floor(v) || v < 15 || v > 22)) return k;
    if (k === 'billing_cutoff' && (v !== Math.floor(v) || v < 1 || v > 31)) return k;
    if (k === 'inactive_months' && (v !== Math.floor(v) || v < 1 || v > 24)) return k;
    if (k === 'min_hours_max_gap' && (v !== Math.floor(v) || v < 0 || v > 600)) return k;
    if ((k === 'income_limit_minijob' || k === 'income_limit_midijob') && !(v >= 0 && v <= 100000)) return k;
    if (k === 'vehicle_rates' && !validVehicleRates(v)) return k;
    if (k === 'personnel_rates' && !validPersonnelRates(v)) return k;
    if (k === 'agency_rates' && !validAgencyRates(v)) return k;
    if (k === 'employer_charges' && !validEmployerCharges(v)) return k;
    if (k === 'department_routes' && !validDepartmentRoutes(v)) return k;
    if (k === 'department_emails' && !validDepartmentEmails(v)) return k;
  }
  return null;
}

async function loadAppSettings() {
  appSettingsFromCache();
  if (typeof supabaseClient === 'undefined') return _appSettings;
  try {
    var { data, error } = await supabaseClient.from('app_settings').select('key, value, updated_at, updated_by');
    if (error) throw error;
    var obj = {};
    _appSettingsMeta = null;
    (data || []).forEach(function(r) {
      obj[r.key] = r.value;
      if (!_appSettingsMeta || r.updated_at > _appSettingsMeta.updated_at) _appSettingsMeta = { updated_at: r.updated_at, updated_by: r.updated_by };
    });
    _appSettings = _settingsMerge(obj);
    localStorage.setItem(APP_SETTINGS_CACHE_KEY, JSON.stringify(_appSettings));
    _appSettingsFresh = true;
  } catch (e) {
    _appSettingsFresh = false;
    console.warn('Einstellungen laden fehlgeschlagen, nutze gespeicherte Werte:', e);
  }
  if (typeof onAppSettingsLoaded === 'function') onAppSettingsLoaded();
  return _appSettings;
}

// ── ADMIN PAGE → Einstellungen ──

var SETTINGS_SWITCHES = [
  { group: 'Erinnerungen und Push', items: [
    { key: 'reminders_enabled', label: 'Protokoll-Erinnerungen', hint: 'Push an die AL an Tag 1–5, Mail an die PL ab Tag 6' },
    { key: 'plan_reminders_enabled', label: 'Wochenplan → Erinnerungen', hint: 'ALs aus dem hochgeladenen Wochenplan zählen als geplante Einsätze' },
    { key: 'evening_push_enabled', label: 'Abend-Push für ALs', hint: 'Am Vorabend: „Morgen 10:00 · Ort“', hour: true },
    { key: 'plan_change_push_enabled', label: 'Push bei Planänderungen', hint: 'Betroffene bekommen eine Nachricht, wenn ein neuer Plan-Stand hochgeladen wird' },
    { key: 'folder_push_enabled', label: 'Push an AL bei neuem Projektordner', hint: 'Jede AL eines Ordners wird einmal benachrichtigt, sobald sie dort eingeteilt ist' }
  ] },
  { group: 'Projektordner', items: [
    { key: 'folder_autodelete_enabled', label: 'Alte Projektordner automatisch löschen', hint: '7 Tage nach dem letzten Einsatz, samt Dateien' }
  ] },
  { group: 'Wochenplan', items: [
    { key: 'availability_for_all', label: 'Verfügbarkeit für alle', hint: 'Alle Mitarbeiter können Tage blocken, nicht nur freigeschaltete' }
  ] },
  { group: 'Personal', items: [
    { key: 'auto_deregister_enabled', label: 'Automatisch abmelden', hint: 'Ab 4 Wochen ohne Einsatz eine Nachricht an die Person und das Personalteam, eine Woche vor der Abmeldung eine Vorwarnung, nach „Lange kein Einsatz (Monate)“ inaktiv. Läuft jeden Morgen um 9 Uhr; ausgeschaltet passiert nichts.' }
  ] },
  { group: 'Protokoll-Mails', items: [
    { key: 'protocol_mail_enabled', label: 'Mails an die PL', hint: 'Fertige und geänderte Protokolle gehen als PDF an die PL' },
    { key: 'mail_test_mode', label: 'Testmodus', hint: 'Alle Mails gehen an die Testadresse (Supabase-Secret TEST_RECIPIENT) statt an die PL' },
    { key: 'department_mail_enabled', label: 'Mails an die Abteilungen', hint: 'Lager, Stoffe und Floristik bekommen eine kurze Mail, wenn ihr Bereich im Protokoll Schäden, Fehlmengen oder Bemerkungen hat' },
    { key: 'department_mail_test_mode', label: 'Abteilungs-Mails im Testmodus', hint: 'Abteilungs-Mails gehen an die Testadresse, auch wenn der Testmodus oben aus ist' }
  ] }
];

function _settingsEsc(s) { return (typeof escapeHtml === 'function') ? escapeHtml(String(s == null ? '' : s)) : String(s == null ? '' : s); }

async function renderSettingsTab() {
  var box = document.getElementById('admin-view-settings');
  if (!box) return;
  box.innerHTML = '<div class="wp-empty">Lädt…</div>';
  await loadAppSettings();
  var html = SETTINGS_SWITCHES.map(function(g) {
    return '<div class="set-group"><div class="set-group-title">' + _settingsEsc(g.group) + '</div>' +
      g.items.map(function(it) {
        var hour = it.hour ? '<select id="set-evening_push_hour" class="meta-input set-hour" aria-label="Uhrzeit Abend-Push">' +
          [15, 16, 17, 18, 19, 20, 21, 22].map(function(h) { return '<option value="' + h + '"' + (appSetting('evening_push_hour') === h ? ' selected' : '') + '>' + h + ':00 Uhr</option>'; }).join('') +
          '</select>' : '';
        return '<label class="set-row"><span class="set-text"><b>' + _settingsEsc(it.label) + '</b><small>' + _settingsEsc(it.hint) + '</small></span>' + hour +
          '<input type="checkbox" class="set-switch" id="set-' + it.key + '"' + (appSetting(it.key) ? ' checked' : '') + '></label>';
      }).join('') + '</div>';
  }).join('');
  var routes = appSetting('department_routes') || {};
  html += '<div class="set-group"><div class="set-group-title">Abteilungs-Mails: wer bekommt welchen Bereich</div>' +
    DEPARTMENT_AREAS.map(function(a) {
      return '<label class="set-row"><span class="set-text"><b>' + _settingsEsc(a[1]) + '</b></span>' +
        '<select class="meta-input set-dep" data-area="' + a[0] + '" aria-label="' + _settingsEsc('Abteilung für ' + a[1]) + '">' +
        DEPARTMENT_OPTIONS.map(function(o) { return '<option value="' + o[0] + '"' + ((routes[a[0]] || '') === o[0] ? ' selected' : '') + '>' + _settingsEsc(o[1]) + '</option>'; }).join('') +
        '</select></label>';
    }).join('') + '</div>';
  var emails = appSetting('department_emails') || {};
  html += '<div class="set-group"><div class="set-group-title">Abteilungs-Mails: Adressen</div>' +
    DEPARTMENT_OPTIONS.filter(function(o) { return o[0]; }).map(function(o) {
      return '<label class="set-row"><span class="set-text"><b>' + _settingsEsc(o[1]) + '</b></span>' +
        '<input type="email" maxlength="100" class="meta-input set-dep-email" data-dep="' + o[0] + '" placeholder="leer = keine Mail" aria-label="' + _settingsEsc('Adresse ' + o[1]) + '" value="' + _settingsEsc(emails[o[0]] || '') + '"></label>';
    }).join('') +
    '<div class="set-row" style="cursor:default;"><span class="set-text"><small>Nur Adressen @peterluebbert.de. Leer = diese Abteilung bekommt keine Mail.</small></span></div></div>';
  html += '<div class="set-group"><div class="set-group-title">Abrechnung</div>' +
    '<label class="set-row"><span class="set-text"><b>Abrechnungsstichtag</b><small>Tag im Monat, ab dem Stunden zum nächsten Abrechnungsmonat zählen (gilt auf allen Geräten)</small></span>' +
    '<input type="number" min="1" max="31" step="1" id="set-billing_cutoff" class="meta-input set-num" value="' + appSetting('billing_cutoff') + '"></label>' +
    '<label class="set-row"><span class="set-text"><b>Max. Pause zwischen Einsätzen (Min.)</b><small>3 Stunden gibt es einmal pro Arbeitstag. Bis zu dieser Pause zählen zwei Einsätze als einer, bei längerer Pause hat der nächste Einsatz sein eigenes Minimum.</small></span>' +
    '<input type="number" min="0" max="600" step="5" id="set-min_hours_max_gap" class="meta-input set-num" value="' + appSetting('min_hours_max_gap') + '"></label>' +
    '<label class="set-row"><span class="set-text"><b>Verdienstgrenze Minijob (€/Monat)</b><small>Gilt für alle Minijobber ohne eigene Grenze</small></span>' +
    '<input type="number" min="0" max="100000" step="1" id="set-income_limit_minijob" class="meta-input set-num" value="' + appSetting('income_limit_minijob') + '"></label>' +
    '<label class="set-row"><span class="set-text"><b>Verdienstgrenze Midijob (€/Monat)</b><small>Gilt für alle Midijobber ohne eigene Grenze</small></span>' +
    '<input type="number" min="0" max="100000" step="1" id="set-income_limit_midijob" class="meta-input set-num" value="' + appSetting('income_limit_midijob') + '"></label>' +
    '<label class="set-row"><span class="set-text"><b>Lange kein Einsatz (Monate)</b><small>Minijobber ohne Einsatz seit so vielen Monaten stehen im Personal auf der Liste</small></span>' +
    '<input type="number" min="1" max="24" step="1" id="set-inactive_months" class="meta-input set-num" value="' + appSetting('inactive_months') + '"></label></div>';
  var rates = appSetting('vehicle_rates');
  html += '<div class="set-group"><div class="set-group-title">Fahrzeugsätze (€ pro Einsatz)</div>' +
    '<div class="set-veh-row set-veh-head set-veh-n"><span>Fahrzeug</span><span>Mo–Fr</span><span>Sa</span><span>So</span><span>Nacht</span><span></span></div>' +
    '<div id="set-vehicles">' + Object.keys(rates).sort(function(a, b) { return a.localeCompare(b, 'de'); }).map(function(n) { return vehicleRateRowHtml(n, rates[n]); }).join('') + '</div>' +
    '<div class="set-row" style="cursor:default;"><span class="set-text"><small>Spedition: Kosten werden pro Protokoll eingetragen (laut Rechnung). Nacht = Nachtfahrt 22–6 Uhr, leer = Tagessatz. Neue Sätze gelten für neue Berechnungen, gespeicherte Protokoll-Summen bleiben.</small></span>' +
    '<button type="button" class="btn" style="flex:none; width:auto; padding:8px 18px;" onclick="addVehicleRateRow()">+ Fahrzeug</button></div></div>';
  var pr = appSetting('personnel_rates');
  html += '<div class="set-group"><div class="set-group-title">Stundensätze nach Beschäftigungsart (€/h)</div>' +
    '<div class="set-veh-row set-veh-head"><span>Art</span><span>MA</span><span>AL</span><span>Fahrer</span><span></span></div>' +
    '<div id="set-personnel">' + PERSONNEL_RATE_TYPES.map(function(t) {
      return '<div class="set-veh-row"><span class="set-text"><b>' + _settingsEsc(PERSONNEL_TYPE_LABELS[t]) + '</b></span>' +
        PERSONNEL_RATE_FUNCS.map(function(f) {
          return '<input type="number" min="0" max="1000" step="0.01" inputmode="decimal" class="meta-input" data-type="' + t + '" data-func="' + f + '" aria-label="' + _settingsEsc(PERSONNEL_TYPE_LABELS[t] + ' ' + f) + '" value="' + _settingsEsc(pr && pr[t] ? pr[t][f] : '') + '">';
        }).join('') + '<span></span></div>';
    }).join('') + '</div>' +
    '<div class="set-row" style="cursor:default;"><span class="set-text"><small>Gilt, wenn bei der Person kein eigener Stundensatz hinterlegt ist. Zenjob/Rockit haben eigene Sätze.</small></span></div></div>';
  var ar = appSetting('agency_rates');
  html += '<div class="set-group"><div class="set-group-title">Agentursätze (€/h, für die Nachkalkulation)</div>' +
    '<div class="set-veh-row set-veh-head set-veh-n"><span>Agentur</span><span>Tag</span><span>Nacht</span><span>Sonntag</span><span>Feiertag</span><span></span></div>' +
    '<div id="set-agency">' + AGENCY_NAMES.map(function(a) {
      return '<div class="set-veh-row set-veh-n"><span class="set-text"><b>' + a + '</b></span>' +
        AGENCY_KINDS.map(function(k) {
          return '<input type="number" min="0" max="1000" step="0.01" inputmode="decimal" class="meta-input" data-agency="' + a + '" data-kind="' + k + '" aria-label="' + a + ' ' + k + '" value="' + _settingsEsc(ar && ar[a] ? ar[a][k] : '') + '">';
        }).join('') + '<span></span></div>';
    }).join('') + '</div>' +
    '<div class="set-row" style="cursor:default;"><span class="set-text"><small>Nacht = 22–6 Uhr. Mindestens 4 Stunden pro Einsatz. Neue Sätze gelten für neue Berechnungen.</small></span></div></div>';
  var ch = appSetting('employer_charges');
  html += '<div class="set-group"><div class="set-group-title">Abgaben Arbeitgeber (%)</div>' +
    ['Minijob', 'Midijob'].map(function(t) {
      return '<label class="set-row"><span class="set-text"><b>' + t + '</b><small>Kommt auf den Lohn Conni drauf und ergibt den Satz intern (reale Kosten)</small></span>' +
        '<input type="number" min="0" max="100" step="0.1" inputmode="decimal" id="set-charge-' + t + '" class="meta-input set-num" value="' + _settingsEsc(ch ? ch[t] : '') + '"></label>';
    }).join('') +
    '<div class="set-row" style="cursor:default;"><span class="set-text"><small>Beim Speichern wird der Satz intern aller Minijobber und Midijobber neu berechnet.</small></span></div></div>';
  html += '<div class="set-group"><div class="set-group-title">Push testen</div>' +
    '<div class="set-row"><span class="set-text"><b>Test-Push an mich</b><small>Schickt eine Testnachricht an alle Geräte, auf denen du Benachrichtigungen erlaubt hast</small></span>' +
    '<button type="button" class="btn" id="set-testpush-btn" style="flex:none; width:auto; padding:8px 18px;" onclick="sendTestPush()">Senden</button></div></div>';
  var meta = '';
  if (_appSettingsMeta && _appSettingsMeta.updated_by) {
    var who = (typeof allUsers !== 'undefined' && allUsers.find(function(u) { return u.id === _appSettingsMeta.updated_by; })) || null;
    meta = 'Zuletzt geändert von ' + _settingsEsc(who ? who.full_name : 'Admin') + ' am ' + new Date(_appSettingsMeta.updated_at).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  // Without fresh values from the server, saving could write stale switches back → read-only until reload
  html += '<div id="set-error" class="set-error" role="alert">' +
      (_appSettingsFresh ? '' : 'Die Einstellungen konnten nicht vom Server geladen werden. Angezeigt werden die zuletzt bekannten Werte; Speichern ist erst nach erneutem Laden möglich.') + '</div>' +
    '<div class="set-actions">' + (_appSettingsFresh
      ? '<button type="button" class="btn primary" id="set-save-btn" onclick="saveSettingsTab()">Speichern</button>'
      : '<button type="button" class="btn" onclick="renderSettingsTab()">Erneut laden</button>') + '</div>' +
    (meta ? '<div class="set-meta">' + meta + '</div>' : '');
  box.innerHTML = html;
  _settingsRendered = _appSettingsFresh ? _readSettingsForm() : null;
}

function _readSettingsForm() {
  var changes = {};
  SETTINGS_SWITCHES.forEach(function(g) { g.items.forEach(function(it) { changes[it.key] = !!document.getElementById('set-' + it.key).checked; }); });
  changes.evening_push_hour = parseInt(document.getElementById('set-evening_push_hour').value, 10);
  var cut = document.getElementById('set-billing_cutoff').value;
  changes.billing_cutoff = cut === '' ? NaN : Number(cut);
  ['income_limit_minijob', 'income_limit_midijob', 'inactive_months', 'min_hours_max_gap'].forEach(function(k) {
    var el = document.getElementById('set-' + k);
    if (el && typeof el.value === 'string') changes[k] = el.value === '' ? NaN : Number(el.value); // not rendered → left out
  });
  changes.vehicle_rates = readVehicleRates(Array.from(document.querySelectorAll('#set-vehicles .set-veh-row')).map(function(row) {
    var val = function(f) { return row.querySelector('[data-f="' + f + '"]').value; };
    return { name: val('name'), wk: val('wk'), sa: val('sa'), so: val('so'), na: val('na') };
  }));
  var deps = Array.from(document.querySelectorAll('select.set-dep'));
  if (deps.length) changes.department_routes = {};
  deps.forEach(function(sel) { changes.department_routes[sel.dataset.area] = sel.value; });
  var mails = Array.from(document.querySelectorAll('input.set-dep-email'));
  if (mails.length) changes.department_emails = {};
  mails.forEach(function(inp) { changes.department_emails[inp.dataset.dep] = inp.value.trim(); });
  var pInputs = Array.from(document.querySelectorAll('#set-personnel input[data-type]'));
  if (pInputs.length) changes.personnel_rates = {}; // table not rendered → leave the setting out
  pInputs.forEach(function(inp) {
    var t = inp.dataset.type;
    (changes.personnel_rates[t] = changes.personnel_rates[t] || {})[inp.dataset.func] = inp.value === '' ? NaN : Number(inp.value);
  });
  var aInputs = Array.from(document.querySelectorAll('#set-agency input[data-agency]'));
  if (aInputs.length) changes.agency_rates = {}; // not rendered → leave the setting out
  aInputs.forEach(function(inp) {
    var a = inp.dataset.agency;
    (changes.agency_rates[a] = changes.agency_rates[a] || {})[inp.dataset.kind] = inp.value === '' ? NaN : Number(inp.value);
  });
  var mini = document.getElementById('set-charge-Minijob'), midi = document.getElementById('set-charge-Midijob');
  if (mini && midi && typeof mini.value === 'string') {
    changes.employer_charges = { Minijob: mini.value === '' ? NaN : Number(mini.value), Midijob: midi.value === '' ? NaN : Number(midi.value) };
  }
  return changes;
}

// Form rows → { name: { wk, sa, so } }; a blank new row is ignored, a duplicate name makes it invalid (null)
function readVehicleRates(rows) {
  var out = {};
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i], name = r.name.trim();
    if (!name && r.wk === '' && r.sa === '' && r.so === '' && !r.na) continue;
    if (Object.prototype.hasOwnProperty.call(out, name)) return null;
    var num = function(v) { return v === '' ? NaN : Number(v); };
    out[name] = { wk: num(r.wk), sa: num(r.sa), so: num(r.so) };
    if (r.na !== undefined && r.na !== '') out[name].na = num(r.na); // blank night rate → the day's rate applies
  }
  return out;
}

function vehicleRateRowHtml(name, r) {
  r = r || { wk: '', sa: '', so: '', na: '' };
  var num = function(f, label) {
    return '<input type="number" min="0" step="0.01" inputmode="decimal" class="meta-input" data-f="' + f + '" aria-label="' + label + '"' + (f === 'na' ? ' placeholder="= Tag"' : '') + ' value="' + _settingsEsc(r[f]) + '">';
  };
  return '<div class="set-veh-row set-veh-n"><input type="text" maxlength="40" class="meta-input" data-f="name" aria-label="Fahrzeug" value="' + _settingsEsc(name) + '">' +
    num('wk', 'Satz Mo–Fr') + num('sa', 'Satz Samstag') + num('so', 'Satz Sonntag') + num('na', 'Satz Nacht') +
    '<button type="button" class="ui-icon-btn" aria-label="Fahrzeug entfernen" onclick="this.parentNode.remove()">×</button></div>';
}

function addVehicleRateRow() {
  var box = document.getElementById('set-vehicles');
  if (!box) return;
  box.insertAdjacentHTML('beforeend', vehicleRateRowHtml('', null));
  box.lastElementChild.querySelector('input').focus();
}

var SETTINGS_LABELS = { evening_push_hour: 'Uhrzeit Abend-Push', billing_cutoff: 'Abrechnungsstichtag (1–31)',
  vehicle_rates: 'Fahrzeugsätze (jeder Name einmal, alle Beträge 0–100000 €)',
  personnel_rates: 'Stundensätze nach Beschäftigungsart (alle Felder 0–1000 €)',
  agency_rates: 'Agentursätze (alle Felder 0–1000 €)', employer_charges: 'Abgaben Arbeitgeber (0–100 %)',
  department_routes: 'Abteilungs-Mails (Bereich → Abteilung)', department_emails: 'Abteilungs-Adressen (nur @peterluebbert.de)', inactive_months: 'Lange kein Einsatz (1–24 Monate)', min_hours_max_gap: 'Max. Pause zwischen Einsätzen (0–600 Min.)',
  income_limit_minijob: 'Verdienstgrenze Minijob (0–100000 €)', income_limit_midijob: 'Verdienstgrenze Midijob (0–100000 €)' };

// The new RPC is missing (migration 20261127 not applied yet): PostgREST answers PGRST202 / 404
function settingsRpcMissing(error) {
  var m = String((error && (error.code || '')) + ' ' + (error && error.message || ''));
  return /PGRST202|42883|Could not find the function|does not exist/i.test(m);
}

// Save as Admin: the role is the check. Returns { error } like supabase.rpc; falls back to the password RPC on old databases.
async function _settingsSaveRpc(changes) {
  var res = await supabaseClient.rpc('save_app_settings', { changes: changes });
  if (!res.error || !settingsRpcMissing(res.error)) return res;
  if (!_settingsPin) {
    var pin = prompt('Admin-Passwort zum Speichern der Einstellungen:');
    if (!pin) return { error: { message: 'cancelled' } };
    _settingsPin = pin;
  }
  var actor = (typeof currentUser !== 'undefined' && currentUser) ? currentUser.id : null;
  return supabaseClient.rpc('set_app_settings', { input_pin: _settingsPin, changes: changes, actor: actor });
}

async function saveSettingsTab() {
  var err = document.getElementById('set-error'), btn = document.getElementById('set-save-btn');
  err.textContent = '';
  if (!_settingsRendered) return;
  var form = _readSettingsForm();
  var bad = validateSettings(form);
  if (bad) { err.textContent = 'Ungültiger Wert für ' + (SETTINGS_LABELS[bad] || bad) + '.'; return; }
  var noAddr = routesWithoutAddress(form.department_routes, form.department_emails);
  if (noAddr.length) { err.textContent = noAddr.join(', ') + ' geht an eine Abteilung ohne Adresse. Adresse eintragen oder „keine Mail“ wählen.'; return; }
  var changes = changedSettings(_settingsRendered, form);
  if (!Object.keys(changes).length) { showToast('Keine Änderungen'); return; }
  btn.disabled = true; btn.textContent = 'Speichert…';
  try {
    var error = null;
    try {
      error = (await _settingsSaveRpc(changes)).error;
    } catch (e) { // network failure throws instead of answering with an error
      console.warn('Einstellungen speichern:', e);
      error = { message: 'network' };
    }
    if (error) {
      var msg = String(error.message || '');
      if (msg === 'cancelled') return;
      if (/invalid_pin/.test(msg)) { _settingsPin = null; err.textContent = 'Passwort falsch.'; return; }
      if (/forbidden/.test(msg)) { err.textContent = 'Nur Admins dürfen die Einstellungen ändern.'; return; }
      var m = /invalid_setting: (\w+)/.exec(msg);
      err.textContent = m ? 'Ungültiger Wert für ' + (SETTINGS_LABELS[m[1]] || m[1]) + '.' : 'Speichern fehlgeschlagen. Prüf die Verbindung und versuch es erneut.';
      return;
    }
    showToast('Gespeichert');
    await renderSettingsTab();
  } finally {
    var b = document.getElementById('set-save-btn');
    if (b) { b.disabled = false; b.textContent = 'Speichern'; }
  }
}

// Answer of send-reminders {mode:'test'} → toast text
function testPushMessage(data) {
  if (!data) return 'Test-Push fehlgeschlagen.';
  if (data.status === 'sent') return 'Test-Push an ' + data.devices + (data.devices === 1 ? ' Gerät' : ' Geräte') + ' gesendet.';
  if (data.status === 'no_device') return 'Kein Gerät mit erlaubten Benachrichtigungen gefunden. Erlaube sie zuerst im Wochenplan („Bei Planänderungen benachrichtigen“).';
  return 'Test-Push fehlgeschlagen. Versuch es später erneut.';
}

async function _testPushInvoke(me, pin) {
  var body = { mode: 'test', user_id: me };
  if (pin) body.pin = pin;
  var r = await supabaseClient.functions.invoke('send-reminders', { body: body });
  var resBody = null;
  if (r.error) { try { resBody = r.error.context && await r.error.context.json(); } catch (e) { /* no JSON body */ } }
  return { r: r, body: resBody };
}

async function sendTestPush() {
  var err = document.getElementById('set-error'), btn = document.getElementById('set-testpush-btn');
  var me = (typeof currentUser !== 'undefined' && currentUser) ? currentUser.id : null;
  if (!me || !btn) return;
  err.textContent = '';
  btn.disabled = true; btn.textContent = 'Sendet…';
  try {
    // A logged-in Admin is enough; an older server still wants the password (missing_input / invalid_pin) → ask once
    var a = await _testPushInvoke(me, _settingsPin);
    if (a.r.error && a.body && (a.body.error === 'missing_input' || a.body.error === 'invalid_pin')) {
      var pin = prompt('Admin-Passwort für den Test-Push:');
      if (!pin) return;
      _settingsPin = pin;
      a = await _testPushInvoke(me, pin);
      if (a.r.error && a.body && a.body.error === 'invalid_pin') { _settingsPin = null; err.textContent = 'Passwort falsch.'; return; }
    }
    if (a.r.error) {
      console.warn('Test-Push:', a.r.error, a.body);
      err.textContent = testPushMessage(null);
      return;
    }
    showToast(testPushMessage(a.r.data));
  } finally {
    btn.disabled = false; btn.textContent = 'Senden';
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { APP_SETTINGS_DEFAULTS: APP_SETTINGS_DEFAULTS, appSetting: appSetting, appSettingsFromCache: appSettingsFromCache,
    validateSettings: validateSettings, changedSettings: changedSettings, testPushMessage: testPushMessage,
    settingsRpcMissing: settingsRpcMissing, validVehicleRates: validVehicleRates, validDepartmentRoutes: validDepartmentRoutes, validDepartmentEmails: validDepartmentEmails, routesWithoutAddress: routesWithoutAddress, readVehicleRates: readVehicleRates, validPersonnelRates: validPersonnelRates,
    SETTINGS_SWITCHES: SETTINGS_SWITCHES };
}
