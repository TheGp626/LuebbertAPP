// ── RATEN & FORMELN ──

// ── PROTOKOLL RATES ──

// Fallback only (offline before the first settings load): admins edit the rates in Einstellungen
// (app_settings.vehicle_rates). € per job: wk = Mo–Fr, sa = Saturday, so = Sunday, na = night trip (optional).
var PROT_VEHICLE_RATES = {
  'Hängerzug':       { wk: 80,  sa: 80,  so: 80 },
  'Solo':            { wk: 70,  sa: 70,  so: 70 },
  'Leih LKW':        { wk: 0,   sa: 0,   so: 0 },
  'Sprinter':        { wk: 40,  sa: 40,  so: 40 },
  'PKW':             { wk: 20,  sa: 20,  so: 20 },
  'Spedition':       { wk: 0,   sa: 0,   so: 0 },
  'Bischoff':        { wk: 750, sa: 750, so: 837.5 },
  'Rainer':          { wk: 700, sa: 750, so: 750 },
  'Hansetrans Solo': { wk: 250, sa: 250, so: 250 }
};

function protVehicleRates() {
  var r = (typeof appSetting === 'function') ? appSetting('vehicle_rates') : null;
  return (r && typeof r === 'object' && Object.keys(r).length) ? r : PROT_VEHICLE_RATES;
}

// jsonb does not keep key order → list vehicles alphabetically
function protVehicleTypes() {
  return Object.keys(protVehicleRates()).sort(function(a, b) { return a.localeCompare(b, 'de'); });
}

// cost = amount entered for a Spedition transport (its price changes per job); null/'' → no amount.
// night = Nachtfahrt (22–6 Uhr): the night rate, or the day's rate when that is higher (Sunday); no night rate → the day's
function calcTransportCost(type, dateStr, cost, night) {
  if (type === 'Spedition') return parseFloat(cost) >= 0 ? parseFloat(cost) : 0;
  var r = protVehicleRates()[type];
  if (!r) return 0;
  var wd = dateStr ? new Date(dateStr).getDay() : 1, day = wd === 0 ? r.so : wd === 6 ? r.sa : r.wk;
  return night && typeof r.na === 'number' ? Math.max(day, r.na) : day;
}

// Work time in minutes from midnight (end before start = over midnight) lies at least half within 22–6 Uhr
function isMostlyNight(startMin, endMin) {
  if (startMin == null || endMin == null || isNaN(startMin) || isNaN(endMin)) return false;
  if (endMin <= startMin) endMin += 1440;
  var night = 0;
  for (var m = startMin; m < endMin; m++) { var t = m % 1440; if (t >= 1320 || t < 360) night++; }
  return night * 2 >= endMin - startMin;
}

var PROT_PERSONNEL_RATES = {
  'AL fest': 0,
  'AL frei': 25,
  'MA fest': 0,
  'MA frei': 21.50,
  'Fahrer fest': 0,
  'Fahrer frei': 30
};

// Fallback only: admins edit the agency rates in Einstellungen (app_settings.agency_rates), € per hour.
// Values of Jenni's briefing 26.11.2026 (Rockit: Nacht and Sonntag 45, Feiertag 60).
var AGENCY_RATE_DEFAULTS = {
  Zenjob: { Tag: 24.17, Nacht: 30.05, Sonntag: 35.92, Feiertag: 35.92 },
  Rockit: { Tag: 30, Nacht: 45, Sonntag: 45, Feiertag: 60 }
};

// "Zenjob Nacht" → € per hour; unknown kind → the agency's Tag rate; no agency → null
function agencyRate(desc) {
  var parts = String(desc || '').split(' '), a = parts[0], kind = parts[1] || 'Tag';
  if (!AGENCY_RATE_DEFAULTS[a]) return null;
  var s = (typeof appSetting === 'function') ? appSetting('agency_rates') : null;
  var row = (s && s[a] && typeof s[a].Tag === 'number') ? s[a] : AGENCY_RATE_DEFAULTS[a];
  return typeof row[kind] === 'number' ? row[kind] : row.Tag;
}

// ── EMPLOYMENT TYPE (Beschäftigungsart) ──
// The type lives on the person (app_users.employment_type); a shift stores "<Funktion> <Typ>" (e.g. "MA Minijob")
// as a snapshot. Old keys like "MA frei" / "AL fest" stay valid and keep the PROT_PERSONNEL_RATES table.
var EMPLOYMENT_TYPES = ['Minijob', 'Midijob', 'Rechnung', 'Fest', 'Praktikum'];
// Types without pay per hour: no amount in Protokoll, Stundenzettel and Auswertung, only hours
var UNPAID_TYPES = ['Fest', 'Praktikum'];
var TYPED_FUNCTIONS = ['MA', 'AL', 'Fahrer'];
var PERSONNEL_RATE_DEFAULTS = {
  Minijob:  { MA: 21.5, AL: 25, Fahrer: 30 },
  Midijob:  { MA: 21.5, AL: 25, Fahrer: 30 },
  Rechnung: { MA: 21.5, AL: 25, Fahrer: 30 },
  Fest:     { MA: 0,    AL: 0,  Fahrer: 0 },
  Praktikum: { MA: 0,   AL: 0,  Fahrer: 0 } // not in Einstellungen (personnel_rates keeps four types): always 0
};

function positionKey(func, type) {
  if (TYPED_FUNCTIONS.indexOf(func) === -1) return func;
  return func + ' ' + (EMPLOYMENT_TYPES.indexOf(type) !== -1 ? type : 'Minijob');
}

function splitPosition(key) {
  var parts = String(key || '').split(' ');
  var func = parts[0], rest = parts.slice(1).join(' ');
  if (TYPED_FUNCTIONS.indexOf(func) !== -1 && EMPLOYMENT_TYPES.indexOf(rest) !== -1) return { func: func, type: rest, legacy: false };
  if (TYPED_FUNCTIONS.indexOf(func) !== -1 && (rest === 'frei' || rest === 'fest')) return { func: func, type: null, legacy: rest };
  return { func: String(key || ''), type: null, legacy: false };
}

// Does a personal rate entry (app_users.role_rates[].role) apply to a position? Old entries "MA frei" keep
// applying to the paid types, "MA fest" to Fest
function roleRateMatches(entryRole, key) {
  if (entryRole === key) return true;
  var e = splitPosition(entryRole), k = splitPosition(key);
  if (!e.legacy || !k.type || e.func !== k.func) return false;
  return e.legacy === 'fest' ? k.type === 'Fest' : k.type !== 'Fest';
}

// The person's own rate entry (app_users.role_rates) for a position, field 'rate_conni' or 'rate_internal': exact role,
// then an old "MA frei"/"MA fest" entry, then any entry of the same function (an old "MA Minijob" shift after the
// person became Midijob still gets their MA rate)
function personRoleRate(user, pos, field) {
  var list = user && Array.isArray(user.role_rates) ? user.role_rates : [], fn = splitPosition(pos).func;
  var ok = function(r) { return parseFloat(r[field]) > 0; };
  var hit = list.find(function(r) { return r.role === pos && ok(r); }) ||
    list.find(function(r) { return roleRateMatches(r.role, pos) && ok(r); }) ||
    list.find(function(r) { return splitPosition(r.role).func === fn && ok(r); });
  return hit ? parseFloat(hit[field]) : null;
}

// ── 3-Stunden-Tageslogik (Briefing 26.11.2026, S. 2): the 3 h minimum once per Einsatz of a working day, not per shift.
// entries: one person's shifts of one working day [{ start: 'HH:MM', end: 'HH:MM', pause, travel }] (any order; end before
// start = over midnight; travel = minutes of driving from the previous site, Arbeitszeit). opts: { min: 180, maxGap: 60 }.
// The gap between two shifts minus travel is an unpaid break; a break up to maxGap keeps them one Einsatz, a longer one starts
// a new Einsatz with its own minimum. Each Einsatz gets the minimum once; the filled-up time goes to its first shift
// (Personalkosten je Auftrag). → { paid: [minutes per entry, input order], total }
// Example: A 8–10, 30 min Fahrt, 30 min Pause, B 11–12:30 → 120 + 30 + 90 = 240.
function dayPaidMins(entries, opts) {
  var min = opts && opts.min != null ? opts.min : 180, maxGap = opts && opts.maxGap != null ? opts.maxGap : 60;
  var toM = function(t) { var p = String(t || '').split(':'); return p.length < 2 ? null : parseInt(p[0], 10) * 60 + parseInt(p[1], 10); };
  var list = (entries || []).map(function(e, i) {
    var a = toM(e.start), b = toM(e.end);
    if (a === null || b === null || isNaN(a) || isNaN(b) || a === b) return { i: i, skip: true };
    if (b < a) b += 1440;
    return { i: i, a: a, b: b, net: Math.max(0, b - a - (parseInt(e.pause, 10) || 0)), travel: Math.max(0, parseInt(e.travel, 10) || 0) };
  });
  var paid = list.map(function() { return 0; }), blocks = [], cur = null;
  list.filter(function(x) { return !x.skip; }).sort(function(x, y) { return x.a - y.a; }).forEach(function(x) {
    var travel = cur ? Math.min(x.travel, Math.max(0, x.a - cur.end)) : 0; // driving fits into the gap
    var brk = cur ? x.a - cur.end - travel : 0;
    if (!cur || brk > maxGap) { cur = { first: x.i, mins: 0, end: x.b }; blocks.push(cur); travel = 0; }
    paid[x.i] = x.net + travel;
    cur.mins += x.net + travel;
    cur.end = Math.max(cur.end, x.b);
  });
  blocks.forEach(function(bl) { if (bl.mins > 0 && bl.mins < min) paid[bl.first] += min - bl.mins; });
  return { paid: paid, total: paid.reduce(function(s, m) { return s + m; }, 0) };
}

// Options for dayPaidMins from the settings: max. Pause zwischen Einsätzen (Admin → Einstellungen, default 60 min)
function dayMinOpts() {
  var g = (typeof appSetting === 'function') ? appSetting('min_hours_max_gap') : null;
  return { min: 180, maxGap: typeof g === 'number' && g >= 0 ? g : 60 };
}

// Paid minutes of booked shifts (rows of the table shifts) under the day logic, grouped by person (account, else the
// free-text name) and day; dateOf(row) → 'YYYY-MM-DD'. → Map row → minutes. Rows without date or person stand alone.
// shortcut: only the rows passed in are grouped; a person's shift of the same day that was not loaded gets no say.
function shiftsDayPaid(rows, dateOf, opts) {
  var groups = {}, out = new Map();
  (rows || []).forEach(function(s, i) {
    var who = s.user_id || String(s.temp_worker_name || '').trim().toLowerCase(), d = dateOf(s);
    var k = who && d ? who + '|' + d : '#' + i;
    (groups[k] = groups[k] || []).push(s);
  });
  Object.keys(groups).forEach(function(k) {
    var list = groups[k];
    var r = dayPaidMins(list.map(function(s) { return { start: s.start_time, end: s.end_time, pause: s.pause_mins }; }), opts || dayMinOpts());
    list.forEach(function(s, i) { out.set(s, r.paid[i]); });
  });
  return out;
}

// No pay per hour (Briefing 26.11.2026): the shift's own type when it has one ("MA Fest", "AL Praktikum"), else the person's,
// so old Minijob shifts of someone who became Fest keep their pay
function isUnpaid(user, pos) {
  var t = splitPosition(pos).type || (pos && splitPosition(pos).legacy === 'fest' ? 'Fest' : null) ||
    (user && (user.employment_type || (user.is_fest ? 'Fest' : null)));
  return UNPAID_TYPES.indexOf(t) !== -1;
}

// ── Stufen (Vergütungsordnung 24.11.2026, gilt ab 01.01.2027) ──
// app_users.pay_levels: [{ from: 'YYYY-MM-01', level, probation_until? }], a change always on the first of a month.
// From PAY_LEVELS_FROM the level replaces the general Lohn (hourly_rate_conni); an own rate for the function
// (role_rates) still wins (Patryk 02.12.2026). The rate follows the function in the shift: AL rate only as AL,
// an AL working as MA gets the Senior rate. Fahrer and other functions: no level rate (as before).
// shortcut: the rates are fixed here, not in Einstellungen; move them there when the Vergütungsordnung changes.
var PAY_LEVELS = ['Schüler', 'Hand', 'Senior Hand', 'AL'];
var PAY_LEVEL_RATES = {
  angestellt: { 'Schüler': 15, Hand: 17, 'Senior Hand': 20, AL: 25 },
  Rechnung:   { 'Schüler': 20, Hand: 20, 'Senior Hand': 25, AL: 35 } // Freelancer (Ausnahme)
};
var PAY_LEVELS_FROM = '2027-01-01';
var _payLevels = {}; // user id → pay_levels, filled by loadPayLevels; a pay_levels on the user row itself wins

function payLevelsOf(user) {
  var l = user && (Array.isArray(user.pay_levels) ? user.pay_levels : _payLevels[user.id]);
  return Array.isArray(l) ? l : [];
}
// The entry valid on a day (newest from ≤ date) or null
function payLevelEntryAt(user, date) {
  var hit = null;
  payLevelsOf(user).forEach(function(e) { if (e && e.from && e.from <= date && PAY_LEVELS.indexOf(e.level) !== -1 && (!hit || e.from > hit.from)) hit = e; });
  return hit;
}
function payLevelAt(user, date) { var e = payLevelEntryAt(user, date); return e ? e.level : null; }

// Lohn by level for a shift on `date` in position `pos`; null before PAY_LEVELS_FROM, without level, unpaid or other functions
function levelPayRate(user, pos, date) {
  if (!date || date < PAY_LEVELS_FROM || isUnpaid(user, pos)) return null;
  var level = payLevelAt(user, date), p = splitPosition(pos);
  if (!level || (p.func !== 'MA' && p.func !== 'AL')) return null;
  var type = p.type || (user && user.employment_type) || 'Minijob', table = PAY_LEVEL_RATES[type === 'Rechnung' ? 'Rechnung' : 'angestellt'];
  if (p.func === 'AL') return table.AL;
  return table[level === 'AL' ? 'Senior Hand' : level];
}

// Pay per hour (Lohn Conni) for a shift in this position: the rate for that function, else (from 2027) the level,
// else the general Lohn; null = none. date = the shift's day ('YYYY-MM-DD'); without it the level is not used.
function personPayRate(user, pos, date) {
  if (isUnpaid(user, pos)) return null;
  return personRoleRate(user, pos, 'rate_conni') || levelPayRate(user, pos, date) ||
    (user && parseFloat(user.hourly_rate_conni) > 0 ? parseFloat(user.hourly_rate_conni) : null);
}

// Internal cost by level: Minijob/Midijob = level Lohn + employer charges, Rechnung = the level rate itself
function levelCostRate(user, pos, date) {
  var r = levelPayRate(user, pos, date);
  if (!r) return null;
  var type = splitPosition(pos).type || (user && user.employment_type) || 'Minijob';
  return INTERNAL_AUTO_TYPES.indexOf(type) !== -1 ? autoInternalRate(r, type) : r;
}

// Cost per hour (intern): the rate for that function, else (from 2027) by level, else the general internal rate, else the default
function personCostRate(user, pos, date) {
  return personRoleRate(user, pos, 'rate_internal') || levelCostRate(user, pos, date) ||
    (user && parseFloat(user.hourly_rate_internal) > 0 ? parseFloat(user.hourly_rate_internal) : null) ||
    (pos ? personnelRate(pos) || null : null);
}

// ── Funktionen (migration 20261227): what someone can do, several per person; the app role (rights) stays one ──
var PERSON_FUNCTIONS = ['Hand', 'Senior Hand', 'AL', 'Fahrer', 'Sprinter'];
var _personFunctions = {}; // user id → functions, filled by loadPayLevels; a functions array on the user row itself wins
function personFunctions(u) {
  var f = u && (Array.isArray(u.functions) ? u.functions : _personFunctions[u.id]);
  if (Array.isArray(f)) return f;
  return u && u.can_drive ? ['Fahrer'] : []; // before the migration: only „Kann Fahrer“ is known
}
function hasFunction(u, f) { return personFunctions(u).indexOf(f) !== -1; }

// Levels and functions of everyone the caller may read (office: all, MA: own row); a missing column → as before
function loadPayLevels() {
  if (typeof supabaseClient === 'undefined') return Promise.resolve();
  var keep = function(r) {
    if (r.error) return false;
    var lv = {}, fn = {};
    (r.data || []).forEach(function(u) {
      if (Array.isArray(u.pay_levels) && u.pay_levels.length) lv[u.id] = u.pay_levels;
      if (Array.isArray(u.functions)) fn[u.id] = u.functions;
    });
    _payLevels = lv; _personFunctions = fn;
    return true;
  };
  return supabaseClient.from('app_users').select('id, pay_levels, functions').then(function(r) {
    if (!keep(r)) return supabaseClient.from('app_users').select('id, pay_levels').then(keep); // before migration funktionen
  }).then(null, function() {});
}

// Minijob/Midijob: Satz intern is always Lohn Conni + the employer charges Lübbert pays on top (Einstellungen,
// app_settings.employer_charges in %; the server recomputes stored values with sync_internal_rates). Other types: null
var INTERNAL_AUTO_TYPES = ['Minijob', 'Midijob'];
var EMPLOYER_CHARGE_DEFAULTS = { Minijob: 32.7, Midijob: 22 };
function employerCharge(type) {
  var s = (typeof appSetting === 'function') ? appSetting('employer_charges') : null;
  return (s && typeof s[type] === 'number') ? s[type] : EMPLOYER_CHARGE_DEFAULTS[type];
}
function autoInternalRate(conni, type) {
  var c = parseFloat(conni);
  return INTERNAL_AUTO_TYPES.indexOf(type) !== -1 && c > 0 ? Math.round(c * (100 + employerCharge(type))) / 100 : null;
}

function personnelRate(key) {
  var p = splitPosition(key);
  if (!p.type) return agencyRate(key) || PROT_PERSONNEL_RATES[key] || 0;
  var s = (typeof appSetting === 'function') ? appSetting('personnel_rates') : null;
  var row = (s && s[p.type] && typeof s[p.type][p.func] === 'number') ? s[p.type] : PERSONNEL_RATE_DEFAULTS[p.type];
  return row[p.func] || 0;
}

// ── STUNDENZETTEL CONSTANTS ──

var STUNDEN_MONSTER_PRICE = 1.84;

// Default per-dept wages (overridden by user settings stored in localStorage key 'stundenzettel_dept_wages')
var STUNDEN_DEPT_WAGES_DEFAULT = {
  'AL (Aufbauleitung)': 20,
  'MA für Auf-/ Abbau': 17
};

// ── HELPER FUNCTIONS ──


// schicht in tag/nacht/sonntag/feiertag aufteilen (für zenjob/rockit)
// customRate: optional override rate (€/h) for registered employees.
// If provided and > 0, it replaces the default rate for non-Zenjob/Rockit positions.
function calcSplitShiftCosts(basePos, dateStr, isHoliday, startMins, endMins, pauseMins, customRate) {
  var effEnd = (endMins < startMins) ? endMins + 1440 : endMins;
  var totalWorkMins = effEnd - startMins;
  if (totalWorkMins <= 0) return [];

  // Pause deduction is applied proportionally to simplicity.
  var pauseRatio = (pauseMins || 0) / totalWorkMins;
  var netFactor = Math.max(0, 1 - pauseRatio); // a break longer than the shift must not produce negative hours/money

  // If not Zenjob/Rockit, just return the base position
  if (basePos !== 'Zenjob' && basePos !== 'Rockit') {
    var desc = basePos;
    var rate = (typeof customRate === 'number' && customRate > 0) ? customRate : personnelRate(desc);
    var hrs = Math.max(3, (totalWorkMins * netFactor) / 60);
    return [{ desc: desc, hrs: hrs, rate: rate }];
  }
  
  // Dynamic split per minute
  var d = new Date(dateStr);
  var isSunToday = d.getDay() === 0;
  var isSunTomorrow = d.getDay() === 6; // If it started on Sat and ends Sun morning
  
  var counts = { day: 0, night: 0, sun: 0, holiday: 0 };
  
  for (var m = startMins; m < effEnd; m++) {
    var minOfDay = m % 1440;
    var dayOffset = Math.floor(m / 1440);
    var isSun = (dayOffset === 0) ? isSunToday : isSunTomorrow;
    
    // Both agencies define a Feiertag rate (Zenjob Feiertag / Rockit Feiertag)
    if (isHoliday) {
      counts.holiday++;
    } else if (isSun) {
      counts.sun++;
    } else if (minOfDay >= 1320 || minOfDay < 360) {
      // 22:00 to 06:00
      counts.night++;
    } else {
      counts.day++;
    }
  }
  
  var results = [];
  function addBucket(bucketKey, bucketLabel) {
    if (counts[bucketKey] > 0) {
      var bucketHrs = (counts[bucketKey] * netFactor) / 60;
      var desc = basePos + ' ' + bucketLabel;
      var rate = agencyRate(desc) || 0;
      results.push({ desc: desc, hrs: bucketHrs, rate: rate });
    }
  }
  
  addBucket('day', 'Tag');
  addBucket('night', 'Nacht');
  addBucket('sun', 'Sonntag');
  addBucket('holiday', 'Feiertag');

  var totalHrs = results.reduce(function(s, r) { return s + r.hrs; }, 0);
  if (totalHrs > 0 && totalHrs < 4) {
    var scale = 4 / totalHrs;
    results.forEach(function(r) { r.hrs *= scale; });
  }

  return results;
}
