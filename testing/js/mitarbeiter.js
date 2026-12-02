/**
 * Mitarbeiter pflegen, Verdienstgrenzen und unter 18 (Spec of 18.11.2026).
 * A: everyone but Fest without a shift for months (setting, 2) → list „Lange kein Einsatz“ (Admin decides: inaktiv / behalten), no push.
 * B: free-text names from protocols → „Unbekannte Namen“ (zuordnen, neu anlegen, Fremdkraft), remembered spellings.
 * C: default Verdienstgrenze from the Art der Anstellung (settings), own limit wins.
 * D: own Profilbild (voluntary, consent), shown instead of initials; one hint after login, then a dot.
 * E: Haken „unter 18“ (staff_minors + birthday; the server ends it on the 18th birthday): always Minijob, no „Ich kann“ /
 *    Annehmen on night work, breaks per JArbSchG, warning in the protocol, Admin box for late, long or 40+ h weeks.
 * F: share of the limit next to Meldungen (server: income_shares, no euros), „wenig gearbeitet zuerst“.
 * Pure helpers are exported for tests/mitarbeiter.test.js.
 */

var MIT_AGENCY_ROLES = ['Zenjob', 'Rockit'];

function mitEsc(s) { return typeof escapeHtml === 'function' ? escapeHtml(s == null ? '' : String(s)) : String(s == null ? '' : s); }
function mitDe(iso) { return iso ? iso.slice(8, 10) + '.' + iso.slice(5, 7) + '.' + iso.slice(0, 4) : ''; }
function mitIsAdmin() { return typeof userRole !== 'undefined' && userRole === 'Admin'; }

// ── C: Verdienstgrenze ──
function mitType(row) { return row.employment_type || (row.is_fest ? 'Fest' : 'Minijob'); }

// Default limit for the person's Art der Anstellung; null for Rechnung/Fest or a row without the type columns
function mitDefaultLimit(row, settings) {
  if (!row || (!('employment_type' in row) && !('is_fest' in row))) return null;
  var get = function(k) { return settings ? settings[k] : (typeof appSetting === 'function' ? appSetting(k) : null); };
  var t = mitType(row), v = t === 'Minijob' ? get('income_limit_minijob') : t === 'Midijob' ? get('income_limit_midijob') : null;
  return typeof v === 'number' && v > 0 ? v : null;
}

// ── A: Lange kein Einsatz ──
// ISO date `months` before (negative: after) the given day; the day is clamped to the target month's length
function mitAddMonths(iso, months) {
  var p = iso.split('-').map(Number), d = new Date(Date.UTC(p[0], p[1] - 1 - months, 1));
  var last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(p[2], last));
  return d.toISOString().slice(0, 10);
}

function mitShiftDate(s) { return s.shift_date || (s.protocols && s.protocols.date) || (s.created_at || '').slice(0, 10); }

// Newest day each person worked or was planned (shifts and Wochenplan rows {user_id, date}), up to today
function mitLastActivity(shifts, planRows, today) {
  var last = {};
  var see = function(uid, d) { if (uid && d && d <= today && (!last[uid] || d > last[uid])) last[uid] = d; };
  (shifts || []).forEach(function(s) { see(s.user_id, mitShiftDate(s)); });
  (planRows || []).forEach(function(r) { see(r.user_id, r.date); });
  return last;
}

// Active people paid per Einsatz (every type but Fest and Praktikum, never Gast) whose last activity, or creation day if they never
// worked, lies before today − months. „Behalten“ (keep_until in the future) keeps someone off the list. Longest ago first.
// „pausiert“ up to and including paused_until (migration pausiert)
function mitPaused(w, today) { return !!(w && w.paused_until && w.paused_until >= today); }

// ── Nachtregel und Hochphasen (Briefing 26.11.2026, Abschnitt 5) ──
// Minutes of a shift between 22 and 6 Uhr, same as dashShiftNightMins (start/end 'HH:MM[:SS]', end before start = over midnight)
function mitNightMins(start, end) {
  var m = function(t) { var p = String(t || '').split(':'); return p.length < 2 ? null : (+p[0]) * 60 + (+p[1]); };
  var a = m(start), b = m(end);
  if (a === null || b === null || isNaN(a) || isNaN(b) || a === b) return 0;
  if (b < a) b += 1440;
  var n = 0;
  [[0, 360], [1320, 1800], [2760, 2880]].forEach(function(w) { n += Math.max(0, Math.min(b, w[1]) - Math.max(a, w[0])); });
  return n;
}
// Nachtabbau = more than 2 h between 22 and 6 Uhr, the same rule as the ranking (dashIsNightShift, §2 ArbZG; Patryk 30.11.)
var MIT_NIGHT_MIN = 120;
// Soll per calendar year: Hand 6, AL 10 (Senior Hand 8 once the Stufe exists, C1); under 18: no Soll; pro rata in the
// year someone joined (from the month of created_at). → number or null
function mitNightTarget(w, year, minor) {
  if (!w || minor) return null;
  // Soll per Stufe (Hand 6, Senior Hand 8, AL 10; Schüler:in never at night) when one is set for that year, else by app role
  var lv = typeof payLevelAt === 'function' ? payLevelAt(w, year + '-12-31') : null;
  if (lv === 'Schüler') return null;
  var full = lv ? { Hand: 6, 'Senior Hand': 8, AL: 10 }[lv] : w.role === 'AL' ? 10 : w.role === 'MA' ? 6 : null;
  if (full === null) return null;
  var joined = String(w.created_at || '').slice(0, 7);
  if (joined.slice(0, 4) === String(year)) return Math.round(full * (13 - +joined.slice(5, 7)) / 12);
  return joined && joined.slice(0, 4) > String(year) ? 0 : full;
}
// Night shifts of one person in a calendar year. shifts: [{ start_time, end_time, date: 'YYYY-MM-DD' }]
function mitNightCount(shifts, year) {
  return (shifts || []).filter(function(s) {
    return String(s.date || '').slice(0, 4) === String(year) && mitNightMins(s.start_time, s.end_time) > MIT_NIGHT_MIN;
  }).length;
}
// Hochphasen 2027 (Briefing); a year without entries has none
var MIT_PEAKS = [['2027-01-11', '2027-02-05'], ['2027-02-15', '2027-02-21'], ['2027-03-01', '2027-03-19'], ['2027-05-24', '2027-06-30'],
  ['2027-09-06', '2027-10-22'], ['2027-11-29', '2027-12-19']];
// The Hochphase today lies in, else the next one, else null → { from, to, now: bool }
function mitPeakFor(today) {
  for (var i = 0; i < MIT_PEAKS.length; i++) {
    var p = MIT_PEAKS[i];
    if (today <= p[1]) return { from: p[0], to: p[1], now: today >= p[0] };
  }
  return null;
}
// Einsatztage (distinct days) inside a Hochphase; Ziel: mind. 2
var MIT_PEAK_GOAL = 2;
function mitPeakCount(shifts, peak) {
  var days = {};
  (shifts || []).forEach(function(s) { if (peak && s.date >= peak.from && s.date <= peak.to) days[s.date] = true; });
  return Object.keys(days).length;
}

// Probezeit (Briefing 26.11.2026): from the first Einsatz, at most 30 days, at least 3 Einsätze.
// dates: the person's Einsatz days ('YYYY-MM-DD'). → { day, of: 30, done, goal: 3 } while within the 30 days, else null
function mitProbation(dates, today) {
  var days = (dates || []).filter(Boolean).filter(function(d) { return d <= today; }).sort();
  if (!days.length) return null;
  var dayNo = function(d) { return Math.round(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000); };
  var day = dayNo(today) - dayNo(days[0]) + 1;
  if (day > 30) return null;
  var distinct = days.filter(function(d, i) { return d !== days[i - 1]; }).length;
  return { day: day, of: 30, done: distinct, goal: 3 };
}

// Befristung (C4): active people whose fixed term ends within 3 months (or already ended), soonest first
function mitFixedTermEnding(workers, today) {
  var limit = mitAddMonths(today, -3);
  return (workers || []).filter(function(w) { return w.is_active !== false && w.fixed_term_until && w.fixed_term_until <= limit; })
    .map(function(w) { return { id: w.id, name: w.full_name || 'Unbekannt', until: w.fixed_term_until, past: w.fixed_term_until < today }; })
    .sort(function(a, b) { return a.until.localeCompare(b.until) || a.name.localeCompare(b.name, 'de'); });
}

// U18-Quote (Briefing 26.11.2026): share of under-18s among the active Hands (role MA, not Fest/Praktikum, not Gast);
// over 25 % the Personalteam is warned. → { minors, hands, pct, over }
var MIT_MINOR_QUOTA = 25;
function mitMinorQuota(workers, minorIds) {
  var minor = {};
  (minorIds || []).forEach(function(id) { minor[id] = true; });
  var hands = (workers || []).filter(function(w) { return w.is_active !== false && w.role === 'MA' && ['Fest', 'Praktikum'].indexOf(mitType(w)) === -1; });
  var n = hands.filter(function(w) { return minor[w.id]; }).length, pct = hands.length ? Math.round(n / hands.length * 100) : 0;
  return { minors: n, hands: hands.length, pct: pct, over: hands.length > 0 && n / hands.length > MIT_MINOR_QUOTA / 100 };
}

function mitInactiveWorkers(workers, last, today, months, before) {
  var limit = before || mitAddMonths(today, months); // before: own cut-off day (mitIdleWatch: 4 weeks)
  return (workers || []).filter(function(w) {
    return w.is_active !== false && w.role !== 'Gast' && ['Fest', 'Praktikum'].indexOf(mitType(w)) === -1 && !(w.keep_until && w.keep_until >= today) && !mitPaused(w, today);
  }).map(function(w) {
    var l = last[w.id] || null;
    return { id: w.id, name: w.full_name || 'Unbekannt', last: l, since: l || (w.created_at || '').slice(0, 10) || null };
  }).filter(function(r) { return r.since && r.since < limit; })
    .sort(function(a, b) { return a.since.localeCompare(b.since) || a.name.localeCompare(b.name, 'de'); });
}

// Inactivity watch (Briefing 26.11.2026 + Patryk's proposal Jenni agreed to): the same people as mitInactiveWorkers, but from
// 4 weeks without an Einsatz. due = day of the Abmeldung (last activity + months). stage: 'gelb' (4 weeks+), 'bald' (Abmeldung
// within 7 days, Vorwarnung), 'faellig' (months reached). Longest ago first.
function mitIdleWatch(workers, last, today, months) {
  var day = function(iso, n) { var d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  var yellow = day(today, -28), soon = day(today, 7);
  return mitInactiveWorkers(workers, last, today, months, day(yellow, 1)).map(function(r) {
    var due = mitAddMonths(r.since, -months);
    return Object.assign(r, { due: due, stage: due <= today ? 'faellig' : due <= soon ? 'bald' : 'gelb' });
  });
}

// ── Funktionen als Chips im Editor; Fahrer / Sprinter also set the hidden „Kann Fahrer“ / „Sprinter-Erfahrung“ boxes ──
function mitRenderFunctions() {
  var box = document.getElementById('edit-worker-functions');
  if (!box) return;
  var all = _mitFunctionsLoaded !== undefined ? PERSON_FUNCTIONS : ['Fahrer', 'Sprinter'];
  box.innerHTML = all.map(function(f) {
    var on = _mitFunctions.indexOf(f) !== -1;
    return '<button type="button" class="ui-chip' + (on ? ' ui-chip-on' : '') + '" aria-pressed="' + on + '" onclick="mitToggleFunction(\'' + f + '\')">' + mitEsc(f) + '</button>';
  }).join('');
  var cd = document.getElementById('edit-worker-can-drive'), sp = document.getElementById('edit-worker-sprinter');
  if (cd) cd.checked = _mitFunctions.indexOf('Fahrer') !== -1;
  if (sp) sp.checked = _mitFunctions.indexOf('Sprinter') !== -1;
}
function mitToggleFunction(f) {
  var i = _mitFunctions.indexOf(f);
  if (i === -1) _mitFunctions = PERSON_FUNCTIONS.filter(function(x) { return x === f || _mitFunctions.indexOf(x) !== -1; });
  else _mitFunctions.splice(i, 1);
  mitRenderFunctions();
  mitEditSummary();
}

// One line per group header: what is set inside, so a folded group hides nothing
function mitEditSummaryText(v) {
  var join = function(a) { return a.filter(Boolean).join(' · '); };
  return {
    person: join([v.email || 'keine E-Mail', v.minor ? 'unter 18' : '']),
    work: join([v.functions.length ? v.functions.join(', ') : 'noch keine Funktion', v.level ? 'Stufe ' + v.level : '', v.avail ? 'trägt Verfügbarkeit ein' : '']),
    pay: join([v.type, v.rate ? String(v.rate).replace('.', ',') + ' €/h' : '', v.limit ? 'Grenze ' + v.limit + ' €' : '']),
    status: join([v.paused ? 'pausiert bis ' + mitDe(v.paused) : '', v.term ? 'befristet bis ' + mitDe(v.term) : '']) || 'aktiv, unbefristet',
    rights: join([v.role, v.team ? 'Personalteam' : '', v.drivers ? 'gibt Fahrertage frei' : ''])
  };
}
function mitEditSummary() {
  var val = function(id) { var el = document.getElementById(id); return el ? el.value : ''; };
  var on = function(id) { var el = document.getElementById(id); return !!(el && el.checked); };
  var sel = function(id) { var el = document.getElementById(id); return el && el.selectedIndex >= 0 ? el.options[el.selectedIndex].textContent : ''; };
  var today = localDateStr(), cur = null;
  (_mitLevels || []).forEach(function(e) { if (!cur || (e.from <= today && (cur.from > today || e.from > cur.from))) cur = e; });
  var money = typeof canSeeCosts !== 'function' || canSeeCosts(currentUser); // the €-fields are cost-only
  var t = mitEditSummaryText({ email: val('edit-worker-email'), minor: on('edit-worker-minor'), functions: _mitFunctions || [],
    level: cur ? mitLevelLabel(cur.level) : '', avail: on('edit-worker-avail'), type: sel('edit-worker-type'),
    rate: money ? val('edit-worker-rate-conni') : '', limit: money ? val('edit-worker-income-limit') : '',
    paused: val('edit-worker-paused'), term: val('edit-worker-term'),
    role: sel('edit-worker-role'), team: on('edit-worker-team'), drivers: on('edit-worker-drivers') });
  Object.keys(t).forEach(function(k) { var el = document.getElementById('ew-sum-' + k); if (el) el.textContent = t[k]; });
}
function mitWireEditSummary() {
  var m = document.getElementById('edit-worker-modal');
  if (m && !m._ewWired) { m._ewWired = true; m.addEventListener('input', mitEditSummary); m.addEventListener('change', mitEditSummary); }
  mitEditSummary();
}

// ── Stufen (Vergütungsordnung, js/formulas.js PAY_LEVELS) ──
// Sets the level from the 1st of `month` ('YYYY-MM'); an entry of the same month is replaced. probation: Bewährungszeit of
// one month (shown in the profile, until the day before the next month's same day). → new list, newest first
function mitSetPayLevel(levels, month, level, probation) {
  var from = month + '-01', e = { from: from, level: level };
  if (probation) { var d = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)); e.probation_until = d.toISOString().slice(0, 10); }
  return (levels || []).filter(function(x) { return x.from !== from; }).concat([e]).sort(function(a, b) { return b.from.localeCompare(a.from); });
}
// The level decides the Hand / Senior Hand / AL chips (Patryk 02.12.); Fahrer and Sprinter stay as they are
var LEVEL_FUNCTIONS = { 'Schüler': ['Hand'], Hand: ['Hand'], 'Senior Hand': ['Hand', 'Senior Hand'], AL: ['Hand', 'Senior Hand', 'AL'] };
function mitFunctionsForLevel(functions, level) {
  var keep = (functions || []).filter(function(f) { return ['Hand', 'Senior Hand', 'AL'].indexOf(f) === -1; });
  var want = keep.concat(LEVEL_FUNCTIONS[level] || []);
  return PERSON_FUNCTIONS.filter(function(f) { return want.indexOf(f) !== -1; });
}
function mitLevelLabel(l) { return l === 'Schüler' ? 'Schüler:in' : l === 'AL' ? 'Aufbauleitung' : l; }
function mitRenderPayLevels() {
  var el = document.getElementById('edit-worker-level-list');
  if (!el) return;
  el.innerHTML = _mitLevels.length ? _mitLevels.map(function(e, i) {
    return '<div>ab ' + mitEsc(mitDe(e.from)) + ': <b>' + mitEsc(mitLevelLabel(e.level)) + '</b>' +
      (e.probation_until ? ' · Bewährung bis ' + mitEsc(mitDe(e.probation_until)) : '') +
      ' <button type="button" class="ui-textbtn" onclick="mitRemovePayLevel(' + i + ')" aria-label="Eintrag löschen">löschen</button></div>';
  }).join('') : 'Noch keine Stufe – bis dahin gilt der Lohn oben.';
}
function mitAddPayLevel() {
  var m = (document.getElementById('edit-worker-level-month') || {}).value, l = (document.getElementById('edit-worker-level') || {}).value;
  if (!/^\d{4}-\d{2}$/.test(m || '') || PAY_LEVELS.indexOf(l) === -1) { showToast('Bitte Stufe und Monat wählen'); return; }
  _mitLevels = mitSetPayLevel(_mitLevels, m, l, !!(document.getElementById('edit-worker-level-probation') || {}).checked);
  if (_mitLevels[0].level === l) { _mitFunctions = mitFunctionsForLevel(_mitFunctions, l); mitRenderFunctions(); } // newest entry decides
  mitRenderPayLevels();
  mitEditSummary();
}
function mitRemovePayLevel(i) { _mitLevels.splice(i, 1); mitRenderPayLevels(); mitEditSummary(); }

// ── B: Unbekannte Namen ──
// Same key as the server (lower(btrim(name)))
function mitNameKey(s) { return String(s == null ? '' : s).trim().toLowerCase(); }
function mitNoSurname(w) { return String(w.full_name || '').trim().split(/\s+/).filter(Boolean).length < 2; }

function mitTimeMins(t) {
  var m = /^(\d{1,2}):(\d{2})/.exec(t || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
function mitNetMins(s) {
  var a = mitTimeMins(s.start_time), b = mitTimeMins(s.end_time);
  if (a === null || b === null) return 0;
  if (b <= a) b += 1440;
  return Math.max(0, b - a - (s.pause_mins || 0));
}

// Free-text shifts (not Zenjob/Rockit, not marked Fremdkraft) grouped by name, most shifts first.
// Group: { key, name, shifts, mins, booked, protocols: ['12.11.2026 Projekt'], als: [] }
function mitUnknownNames(shifts, aliases) {
  var foreign = {}, by = {};
  (aliases || []).forEach(function(a) { if (!a.user_id) foreign[a.alias] = true; });
  (shifts || []).forEach(function(s) {
    if (s.user_id || !s.temp_worker_name || MIT_AGENCY_ROLES.indexOf(s.position_role) !== -1) return;
    var k = mitNameKey(s.temp_worker_name);
    if (!k || foreign[k]) return;
    var g = by[k] || (by[k] = { key: k, name: s.temp_worker_name.trim(), shifts: 0, mins: 0, booked: 0, protocols: {}, als: {} });
    g.shifts++;
    g.mins += mitNetMins(s);
    if (s.status === 'eingetragen') g.booked++;
    var p = s.protocols;
    if (p) {
      g.protocols[[mitDe(p.date || s.shift_date), p.projects && p.projects.name].filter(Boolean).join(' ')] = true;
      if (p.al_name_fallback) g.als[p.al_name_fallback] = true;
    } else if (s.shift_date) g.protocols[mitDe(s.shift_date)] = true;
  });
  return Object.keys(by).map(function(k) {
    var g = by[k];
    g.protocols = Object.keys(g.protocols).filter(Boolean);
    g.als = Object.keys(g.als);
    return g;
  }).sort(function(a, b) { return b.shifts - a.shifts || a.name.localeCompare(b.name, 'de'); });
}

function mitLev(a, b) {
  var prev = [], cur, i, j;
  for (j = 0; j <= b.length; j++) prev[j] = j;
  for (i = 1; i <= a.length; i++) {
    cur = [i];
    for (j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

// People who could be meant: same full name, same first name, name contained, or a typo in the first name
function mitSuggest(name, workers, max) {
  var k = mitNameKey(name), first = k.split(/\s+/)[0];
  if (!k) return [];
  return (workers || []).filter(function(w) { return w.is_active !== false && w.role !== 'Gast' && w.full_name; }).map(function(w) {
    var f = mitNameKey(w.full_name), wf = f.split(/\s+/)[0];
    var score = f === k ? 0 : wf === first ? 1 : f.indexOf(k) !== -1 ? 2 : mitLev(wf, first) <= (first.length > 4 ? 2 : 1) ? 3 : 9;
    return { w: w, score: score };
  }).filter(function(x) { return x.score < 9; })
    .sort(function(a, b) { return a.score - b.score || a.w.full_name.localeCompare(b.w.full_name, 'de'); })
    .slice(0, max || 3).map(function(x) { return x.w; });
}

// ── E: unter 18 ──
// Times written in a text: "7:00", "7.30", "14 Uhr" → minutes, in order
function mitTextTimes(text) {
  var out = [], re = /\b(\d{1,2})(?:[:.](\d{2})|\s*Uhr)/gi, m;
  while ((m = re.exec(text || ''))) { var h = Number(m[1]); if (h < 24) out.push(h * 60 + (m[2] ? Number(m[2]) : 0)); }
  return out;
}

// True when someone under 18 may not take it: before 6 or after 20 Uhr, over midnight, a night teardown, or no time
// to tell. Without an end, up to 8 hours are assumed (start after 12 Uhr would run past 20 Uhr).
function mitNightForMinor(start, end, text) {
  if (/nacht/i.test(text || '')) return true;
  var t = mitTextTimes(text), s = start ? mitTimeMins(start) : null, e = end ? mitTimeMins(end) : null;
  if (s === null) s = t.length ? t[0] : null;
  if (e === null && !start) e = t.length > 1 ? t[1] : null;
  if (s === null) return true;
  if (s < 360) return true;
  if (e === null) return s > 720;
  if (e <= s) return true;
  return e > 1200;
}

// Rules for someone under 18 (Jenni, JArbSchG): only 6–20 Uhr, at most 8 h work a day, break 30 min over 4,5 h and
// 60 min over 6 h. → list of problems ('vor 6 Uhr', 'nach 20 Uhr', 'über 8 Std', 'Pause zu kurz'), [] = fine
function minorShiftIssues(start, end, pause) {
  var a = mitTimeMins(start), b = mitTimeMins(end), issues = [];
  if (a === null || b === null) return issues;
  if (b <= a) b += 1440;
  var p = pause || 0, net = b - a - p;
  if (a < 360) issues.push('vor 6 Uhr');
  if (b > 1200) issues.push('nach 20 Uhr');
  if (net > 480) issues.push('über 8 Std');
  if ((net > 360 && p < 60) || (net > 270 && p < 30)) issues.push('Pause zu kurz');
  return issues;
}

// Monday of the week of an ISO date
function mitWeekStart(iso) {
  var d = new Date(iso + 'T12:00:00Z'), back = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
}

// Booked shifts of people with the tick that break a rule (minorShiftIssues), and every shift of a week (Mo–So) with
// more than 40 h. → [{ id, user_id, date, start, end, issues: [] }], newest first
function mitMinorIssues(shifts, minorIds, since) {
  var minor = {}, week = {};
  (minorIds || []).forEach(function(id) { minor[id] = true; });
  var list = (shifts || []).filter(function(s) {
    return minor[s.user_id] && mitShiftDate(s) >= since && mitTimeMins(s.start_time) !== null && mitTimeMins(s.end_time) !== null;
  });
  list.forEach(function(s) {
    var a = mitTimeMins(s.start_time), b = mitTimeMins(s.end_time), k = s.user_id + '|' + mitWeekStart(mitShiftDate(s));
    week[k] = (week[k] || 0) + (b <= a ? b + 1440 : b) - a - (s.pause_mins || 0);
  });
  return list.map(function(s) {
    var issues = minorShiftIssues(s.start_time, s.end_time, s.pause_mins);
    if (week[s.user_id + '|' + mitWeekStart(mitShiftDate(s))] > 2400) issues.push('Woche über 40 Std');
    return issues.length ? { id: s.id, user_id: s.user_id, date: mitShiftDate(s), start: s.start_time.slice(0, 5), end: s.end_time.slice(0, 5), issues: issues } : null;
  }).filter(Boolean).sort(function(x, y) { return y.date.localeCompare(x.date); });
}

// The 18th birthday (ISO) has come by `today`
function mitIsAdult(birth, today) {
  if (!birth) return false;
  var p = birth.split('-').map(Number);
  var b18 = (p[0] + 18) + '-' + String(p[1]).padStart(2, '0') + '-' + String(p[2]).padStart(2, '0');
  return b18 <= today;
}

// ── F: Anteil der Grenze ──
function mitShareTone(pct) { return pct == null ? 'muted' : pct <= 70 ? 'ok' : pct <= 100 ? 'warn' : 'danger'; }

// r = one row of income_shares(); '' without data
function mitShareHtml(r) {
  if (!r) return '';
  var h = String(Number(r.hours) || 0).replace('.', ',') + ' Std';
  if (!r.has_limit) return '<span class="ord-pill ord-pill-muted" title="Keine Verdienstgrenze">' + h + '</span>';
  if (!r.has_rate) return '<span class="ord-pill ord-pill-muted">ohne Satz · ' + h + '</span>';
  return '<span class="ord-pill ord-pill-' + mitShareTone(r.pct) + '" title="Anteil der Verdienstgrenze in diesem Abrechnungsmonat">' + r.pct + ' % · ' + h + '</span>' +
    (r.ahead > 0 ? '<span class="ord-pill ord-pill-muted">+' + r.ahead + (r.ahead === 1 ? ' Monat' : ' Monate') + ' vorgearbeitet</span>' : '');
}

// Sort key for „wenig gearbeitet zuerst“: share, people without a limit by hours after them
function mitShareSort(r) { return !r ? 1e6 : r.pct != null ? r.pct : 1000 + (Number(r.hours) || 0); }

// Billing month now and the months before it in the same billing year (dashBillingRange in dashboard.js)
function mitBillingParams(now, cutoff) {
  var key = getBillingKeyForDate(now, cutoff).key, r = dashBillingRange(key, cutoff);
  return { from: r.from, to: r.to, yearFrom: dashBillingRange(key.slice(0, 4) + '-01', cutoff).from, past: Number(key.slice(5, 7)) - 1 };
}

// Shares and the tick for the people of the Meldungen inbox (deciders only) → { shares: {id: row}, minors: {id: true} }
async function mitLoadDeciderInfo(ids) {
  var out = { shares: {}, minors: {} };
  ids = ids.filter(function(id, i) { return id && ids.indexOf(id) === i; });
  if (!ids.length || typeof supabaseClient === 'undefined') return out;
  var bp = mitBillingParams(new Date(), typeof dashBillingCutoff === 'function' ? dashBillingCutoff() : 20);
  var args = { p_ids: ids, p_from: bp.from, p_to: bp.to, p_year_from: bp.yearFrom, p_past_months: bp.past };
  var res = await Promise.all([
    supabaseClient.rpc('income_shares_day', args), // 3 h day logic (migration 20261221); the live app keeps income_shares
    supabaseClient.rpc('minors_among', { p_ids: ids })
  ]);
  if (res[0].error && /PGRST202|42883|Could not find the function|does not exist/i.test((res[0].error.code || '') + ' ' + (res[0].error.message || '')))
    res[0] = await supabaseClient.rpc('income_shares', args); // migration not applied yet
  if (res[0].error) console.warn('Verdienst-Balken fehlt:', res[0].error); else (res[0].data || []).forEach(function(r) { out.shares[r.user_id] = r; });
  if (res[1].error) console.warn('unter 18 fehlt:', res[1].error);
  else (res[1].data || []).forEach(function(r) { out.minors[typeof r === 'string' ? r : r.minors_among || r.user_id] = true; });
  return out;
}

var MIT_LOW_FIRST_KEY = 'luebbert_meldungen_wenig_zuerst';
function mitLowFirst() { try { return localStorage.getItem(MIT_LOW_FIRST_KEY) === '1'; } catch (e) { return false; } }
function mitToggleLowFirst() {
  try { localStorage.setItem(MIT_LOW_FIRST_KEY, mitLowFirst() ? '0' : '1'); } catch (e) { /* private mode */ }
  if (typeof ordRenderList === 'function') ordRenderList();
}

// ── D: Profilbild ──
var _mitPhotos = {}, _mitPhotosAt = 0, _mitPhotosLoading = null;

// Signed URLs for everyone with a photo, at most every 50 minutes (they live 60)
function mitLoadPhotos(force) {
  if (typeof supabaseClient === 'undefined' || typeof userRole === 'undefined' || userRole === 'Gast') return Promise.resolve(_mitPhotos);
  if (!force && Date.now() - _mitPhotosAt < 50 * 60000) return Promise.resolve(_mitPhotos);
  if (_mitPhotosLoading) return _mitPhotosLoading;
  _mitPhotosLoading = (async function() {
    try {
      var r = await supabaseClient.rpc('team_photos');
      if (r.error) throw r.error;
      var rows = r.data || [], map = {};
      if (rows.length) {
        var s = await supabaseClient.storage.from('avatars').createSignedUrls(rows.map(function(x) { return x.photo_path; }), 3600);
        if (s.error) throw s.error;
        (s.data || []).forEach(function(d, i) { if (d && d.signedUrl) map[rows[i].user_id] = d.signedUrl; });
      }
      _mitPhotos = map;
      _mitPhotosAt = Date.now();
    } catch (e) {
      console.warn('Profilbilder laden:', e);
    } finally { _mitPhotosLoading = null; }
    return _mitPhotos;
  })();
  return _mitPhotosLoading;
}

// Inside an avatar circle: the photo, else the given (escaped) text
function mitAvatarInner(uid, textHtml) {
  var url = uid && _mitPhotos[uid];
  return url ? '<img class="mit-avatar-img" src="' + mitEsc(url) + '" alt="" loading="lazy">' : textHtml;
}

// Square crop from the middle, 256 × 256 JPEG
function mitResizeImage(file) {
  return new Promise(function(resolve, reject) {
    var img = new Image(), url = URL.createObjectURL(file);
    img.onload = function() {
      var side = Math.min(img.naturalWidth, img.naturalHeight), c = document.createElement('canvas');
      c.width = c.height = 256;
      c.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 256, 256);
      URL.revokeObjectURL(url);
      c.toBlob(function(b) { b ? resolve(b) : reject(new Error('Bild konnte nicht verkleinert werden')); }, 'image/jpeg', 0.85);
    };
    img.onerror = function() { URL.revokeObjectURL(url); reject(new Error('Kein lesbares Bild')); };
    img.src = url;
  });
}

var MIT_CONSENT = 'Ich bin einverstanden, dass mein Bild in der App für Kolleginnen und Kollegen sichtbar ist. Ich kann es jederzeit löschen.';

function mitOpenPhoto() {
  if (typeof currentUser === 'undefined' || !currentUser || userRole === 'Gast') return;
  var has = !!currentUser.photo_path, url = _mitPhotos[currentUser.id];
  pinSheetOpen({ title: 'Profilbild', body:
    '<div class="mit-photo-box">' + (url ? '<img class="mit-photo-big" src="' + mitEsc(url) + '" alt="Dein Profilbild">'
      : '<div class="mit-photo-big mit-photo-empty">' + mitEsc((currentUser.full_name || '?').trim().charAt(0).toUpperCase()) + '</div>') +
    '<p class="ui-sub">Dein Bild erscheint statt der Initialen im Wochenplan und bei den Meldungen. Es ist freiwillig und nur für angemeldete Kolleginnen und Kollegen sichtbar.</p></div>' +
    (currentUser.photo_consent_at ? '' : '<label class="mit-consent"><input type="checkbox" id="mit-consent"> <span>' + mitEsc(MIT_CONSENT) + '</span></label>') +
    '<input type="file" id="mit-photo-file" accept="image/*" hidden onchange="mitUploadPhoto(this)">' +
    '<div class="ui-sheet-actions">' + (has ? '<button type="button" class="ui-btn ui-btn-danger" onclick="mitDeletePhoto()">Löschen</button>' : '') +
    '<button type="button" class="ui-btn ui-btn-primary" onclick="mitPickPhoto()">' + (has ? 'Neues Foto' : 'Foto wählen') + '</button></div>' });
}

function mitPickPhoto() {
  var c = document.getElementById('mit-consent');
  if (c && !c.checked) { showToast('Bitte zuerst die Einwilligung abhaken.', 'danger'); return; }
  document.getElementById('mit-photo-file').click();
}

var _mitUploading = false;
async function mitUploadPhoto(input) {
  var file = input.files && input.files[0];
  input.value = '';
  if (!file || _mitUploading) return;
  _mitUploading = true;
  try {
    var blob = await mitResizeImage(file), path = currentUser.id + '.jpg';
    var up = await supabaseClient.storage.from('avatars').upload(path, blob, { upsert: true, contentType: 'image/jpeg' });
    if (up.error) throw up.error;
    var r = await supabaseClient.rpc('set_my_photo', { p_on: true });
    if (r.error) throw r.error;
    currentUser.photo_path = path;
    currentUser.photo_consent_at = currentUser.photo_consent_at || new Date().toISOString();
    mitSaveOwnProfile();
    await mitLoadPhotos(true);
    mitUpdatePhotoDot();
    if (typeof closePinSheet === 'function') closePinSheet();
    showToast('Profilbild gespeichert');
  } catch (e) {
    console.error('Profilbild hochladen:', e);
    showToast('Profilbild nicht gespeichert. Prüf deine Verbindung.', 'danger');
  } finally { _mitUploading = false; }
}

async function mitDeletePhoto() {
  if (!confirm('Profilbild löschen?')) return;
  try {
    var rm = await supabaseClient.storage.from('avatars').remove([currentUser.id + '.jpg']);
    if (rm.error) throw rm.error;
    var r = await supabaseClient.rpc('set_my_photo', { p_on: false });
    if (r.error) throw r.error;
    currentUser.photo_path = null;
    currentUser.photo_consent_at = null;
    mitSaveOwnProfile();
    delete _mitPhotos[currentUser.id];
    mitUpdatePhotoDot();
    if (typeof closePinSheet === 'function') closePinSheet();
    showToast('Profilbild gelöscht');
  } catch (e) {
    console.error('Profilbild löschen:', e);
    showToast('Nicht gelöscht. Prüf deine Verbindung.', 'danger');
  }
}

// The cached own profile (auth.js) keeps the photo, so the hint does not come back offline
function mitSaveOwnProfile() {
  try {
    var key = typeof OWN_PROFILE_KEY !== 'undefined' ? OWN_PROFILE_KEY : null, c = key && JSON.parse(localStorage.getItem(key) || 'null');
    if (c && c.id === currentUser.id) { c.photo_path = currentUser.photo_path; c.photo_consent_at = currentUser.photo_consent_at; localStorage.setItem(key, JSON.stringify(c)); }
  } catch (e) { /* storage full */ }
}

function mitUpdatePhotoDot() {
  var dot = document.getElementById('opt-photo-dot');
  if (dot) dot.hidden = !(typeof currentUser !== 'undefined' && currentUser && userRole !== 'Gast' && !currentUser.photo_path);
}

// Once per person and device after login: a hint with „Hochladen“ / „Später“; afterwards only the dot in the menu
function mitMaybePhotoHint() {
  mitUpdatePhotoDot();
  if (typeof currentUser === 'undefined' || !currentUser || userRole === 'Gast' || currentUser.photo_path) return;
  var key = 'luebbert_photo_hint_' + currentUser.id;
  try { if (localStorage.getItem(key)) return; localStorage.setItem(key, '1'); } catch (e) { return; }
  pinSheetOpen({ title: 'Profilbild', body: '<p class="ui-sub" style="margin:4px 0 14px;">Leg ein Profilbild an, damit das Team dich erkennt. Freiwillig, jederzeit änderbar oder löschbar.</p>' +
    '<div class="ui-sheet-actions"><button type="button" class="ui-btn" onclick="closePinSheet()">Später</button>' +
    '<button type="button" class="ui-btn ui-btn-primary" onclick="mitOpenPhoto()">Hochladen</button></div>' });
}

// After login: the tick for the person itself (hides „Ich kann“ on night work), photos, the hint
async function mitAfterLogin() {
  window.currentUserIsMinor = false;
  if (typeof supabaseClient === 'undefined' || userRole === 'Gast') return;
  try {
    var r = await supabaseClient.rpc('i_am_minor');
    if (!r.error) window.currentUserIsMinor = r.data === true;
  } catch (e) { /* offline: no lock, the deciders still see it */ }
  mitLoadPhotos();
  setTimeout(mitMaybePhotoHint, 1200);
}

// ── Office Dashboard (Admin): Lange kein Einsatz, Unbekannte Namen, unter 18 ──
var _mit = { idle: [], unknown: [], minorIssues: [], workers: [], months: 3, pendingName: null };

// Called by loadDashInsights with all shifts that have a person
async function mitLoadAdminBoxes(allShifts) {
  // „Lange kein Einsatz“ for everyone who manages staff; names and unter 18 only for Admin
  var manage = typeof dashMayManageStaff === 'function' && dashMayManageStaff(typeof userRole !== 'undefined' ? userRole : null);
  var show = { 'dash-term-panel': manage, 'dash-idle-panel': manage, 'dash-unknown-panel': mitIsAdmin(), 'dash-minor-panel': mitIsAdmin() };
  Object.keys(show).forEach(function(id) { var el = document.getElementById(id); if (el) el.hidden = !show[id]; });
  if (!manage) return;
  var admin = mitIsAdmin(), none = Promise.resolve({ data: [] });
  var today = localDateStr(), months = appSetting('inactive_months') || 2, workers = dashboardWorkers || [];
  _mit.workers = workers;
  _mit.months = months;
  var res = await Promise.all([
    supabaseClient.from('plan_assignments').select('user_id, plan_shifts!inner(date)').not('user_id', 'is', null)
      .gte('plan_shifts.date', mitAddMonths(today, months + 1)).range(0, 4999),
    admin ? supabaseClient.from('shifts').select('id, temp_worker_name, position_role, start_time, end_time, pause_mins, status, shift_date, protocols(date, al_name_fallback, projects(name))')
      .is('user_id', null).not('temp_worker_name', 'is', null).range(0, 4999) : none,
    admin ? supabaseClient.from('worker_name_aliases').select('alias, user_id') : none,
    // under 18 for the breaks in the shift editor (Buchhaltung too) and the Admin box; the server leaves out the 18-year-olds
    loadMinorIds(workers.map(function(w) { return w.id; })).then(function() { return { data: [] }; })
  ]);
  res.forEach(function(r, i) { if (r.error) console.warn('Personal-Kästen (' + i + '):', r.error); });
  var ok = function(r) { return r.error ? [] : (r.data || []); };
  var plan = ok(res[0]).map(function(a) { return { user_id: a.user_id, date: a.plan_shifts && a.plan_shifts.date }; });
  _mit.idle = mitIdleWatch(workers, mitLastActivity(allShifts, plan, today), today, months);
  _mit.unknown = mitUnknownNames(ok(res[1]), ok(res[2]));
  _mit.terms = mitFixedTermEnding(workers, today);
  _mit.quota = admin ? mitMinorQuota(workers, Object.keys(minorUserIds)) : null;
  _mit.minorIssues = admin ? mitMinorIssues(allShifts, Object.keys(minorUserIds), mitAddMonths(today, 2)) : [];
  mitRenderAdminBoxes();
}

function mitCount(n) { return '<span class="dash-count' + (n ? '' : ' dash-count-zero') + '">' + n + '</span>'; }

function mitWorkerName(id) { var w = (_mit.workers || []).find(function(x) { return x.id === id; }); return w ? w.full_name : 'Unbekannt'; }

function mitRenderAdminBoxes() {
  var el, terms = _mit.terms || [];
  if ((el = document.getElementById('dash-term-panel'))) el.hidden = el.hidden || !terms.length; // only when something is due
  if ((el = document.getElementById('dash-term-title'))) el.innerHTML = 'Befristung endet' + mitCount(terms.length);
  if ((el = document.getElementById('dash-term-list'))) el.innerHTML = terms.map(function(r) {
    return dashPersonBtn(r.id, mitEsc(r.name), (r.past ? 'Befristung abgelaufen am ' : 'befristet bis ') + mitEsc(mitDe(r.until)),
      r.past ? '<span class="ui-pill ui-pill-danger">abgelaufen</span>' : '');
  }).join('');
  if ((el = document.getElementById('dash-idle-title'))) el.innerHTML = 'Lange kein Einsatz' + mitCount(_mit.idle.length);
  if ((el = document.getElementById('dash-idle-list'))) {
    el.innerHTML = _mit.idle.length ? _mit.idle.map(function(r) {
      var when = r.last ? 'letzter Einsatz ' + mitDe(r.last) : 'noch nie im Einsatz, angelegt ' + mitDe(r.since);
      var pill = r.stage === 'faellig' ? '<span class="ui-pill ui-pill-danger">Abmeldung fällig</span>'
        : r.stage === 'bald' ? '<span class="ui-pill ui-pill-warn">Abmeldung am ' + mitEsc(mitDe(r.due)) + '</span>'
        : '<span class="ui-pill ui-pill-warn" title="Seit mehr als 4 Wochen kein Einsatz">gelb · Abmeldung am ' + mitEsc(mitDe(r.due)) + '</span>';
      return '<div class="mit-item"><div><b>' + mitEsc(r.name) + '</b> ' + pill + '<div class="ui-sub">' + mitEsc(when) + '</div></div>' +
        '<div class="mit-acts"><button type="button" class="ui-btn dash-small-btn" onclick="mitKeep(\'' + jsAttrArg(r.id) + '\')">Behalten</button>' +
        '<button type="button" class="ui-btn dash-small-btn ui-btn-danger" onclick="mitDeactivate(\'' + jsAttrArg(r.id) + '\')">Inaktiv setzen</button></div></div>';
    }).join('') : '<div class="ui-sub" style="padding:6px 2px;">Alle (außer Festangestellte) waren in den letzten 4 Wochen im Einsatz.</div>';
  }
  if ((el = document.getElementById('dash-unknown-title'))) el.innerHTML = 'Unbekannte Namen' + mitCount(_mit.unknown.length);
  if ((el = document.getElementById('dash-unknown-list'))) {
    var active = (_mit.workers || []).filter(function(w) { return w.role !== 'Gast'; }), a = _mit.lastAssign;
    var last = a ? '<div class="mit-item"><div class="ui-sub">„' + mitEsc(a.g.name) + '“ → ' + mitEsc(mitWorkerName(a.userId)) + ' (' + a.n + (a.n === 1 ? ' Schicht' : ' Schichten') + ')</div>' +
      '<button type="button" class="ui-btn dash-small-btn" onclick="mitUndoAssign()">Rückgängig</button></div>' : '';
    el.innerHTML = last + (_mit.unknown.length ?_mit.unknown.map(function(g, i) {
      var sugg = mitSuggest(g.name, active, 3), sid = {};
      sugg.forEach(function(w) { sid[w.id] = true; });
      var opts = sugg.map(function(w) { return '<option value="' + mitEsc(w.id) + '">' + mitEsc(w.full_name) + ' (Vorschlag)</option>'; }).join('') +
        active.filter(function(w) { return !sid[w.id]; }).map(function(w) { return '<option value="' + mitEsc(w.id) + '">' + mitEsc(w.full_name) + '</option>'; }).join('');
      var hours = (g.mins / 60).toFixed(1).replace('.', ',');
      return '<div class="mit-item mit-item-col"><div><b>„' + mitEsc(g.name) + '“</b> · ' + g.shifts + (g.shifts === 1 ? ' Schicht' : ' Schichten') + ' · ' + hours + ' Std' +
          (g.als.length ? '<div class="ui-sub">eingetragen von ' + mitEsc(g.als.join(', ')) + '</div>' : '') +
          (g.protocols.length ? '<div class="ui-sub">' + mitEsc(g.protocols.slice(0, 4).join(', ') + (g.protocols.length > 4 ? ' …' : '')) + '</div>' : '') + '</div>' +
        '<div class="mit-acts"><select class="meta-input mit-pick" id="mit-pick-' + i + '" aria-label="Person für ' + mitEsc(g.name) + '">' +
          '<option value="">Person wählen …</option>' + opts + '</select>' +
          '<button type="button" class="ui-btn dash-small-btn ui-btn-primary" onclick="mitAssign(' + i + ')">Zuordnen</button>' +
          '<button type="button" class="ui-btn dash-small-btn" onclick="mitCreateFor(' + i + ')">Neu anlegen</button>' +
          '<button type="button" class="ui-btn dash-small-btn" onclick="mitForeign(' + i + ')">Ist eine Fremdkraft</button></div></div>';
    }).join('') : '<div class="ui-sub" style="padding:6px 2px;">Keine unbekannten Namen in den Protokollen.</div>');
  }
  if ((el = document.getElementById('dash-minor-title'))) el.innerHTML = 'Unter 18: Einsätze prüfen' + mitCount(_mit.minorIssues.length);
  if ((el = document.getElementById('dash-minor-list'))) {
    var q = _mit.quota || { hands: 0 };
    var quota = q.hands ? '<div class="mit-item"><div class="ui-sub">U18-Anteil: ' + q.minors + ' von ' + q.hands + ' Hands (' + q.pct + ' %, Grenze ' + MIT_MINOR_QUOTA + ' %)</div>' +
      (q.over ? '<span class="ui-pill ui-pill-danger">über ' + MIT_MINOR_QUOTA + ' %</span>' : '') + '</div>' : '';
    el.innerHTML = quota + (_mit.minorIssues.length ? _mit.minorIssues.map(function(r) {
      return dashPersonBtn(r.user_id, mitEsc(mitWorkerName(r.user_id)), mitEsc(mitDe(r.date) + ' · ' + r.start + '–' + r.end),
        '<span class="ui-pill ui-pill-danger">' + mitEsc(r.issues.join(', ')) + '</span>');
    }).join('') : '<div class="ui-sub" style="padding:6px 2px;">Keine Auffälligkeiten in den letzten 2 Monaten.</div>');
  }
}

async function mitKeep(id) {
  var until = mitAddMonths(localDateStr(), -_mit.months);
  var r = await supabaseClient.from('app_users').update({ keep_until: until }).eq('id', id).select('id');
  if (r.error || !r.data || !r.data.length) { console.error('Behalten:', r.error); showToast('Nicht gespeichert.', 'danger'); return; }
  _mit.idle = _mit.idle.filter(function(x) { return x.id !== id; });
  var w = (_mit.workers || []).find(function(x) { return x.id === id; });
  if (w) w.keep_until = until;
  mitRenderAdminBoxes();
  showToast('Behalten bis ' + mitDe(until));
}

async function mitDeactivate(id) {
  if (!confirm('„' + mitWorkerName(id) + '“ inaktiv setzen?\nDie Person kann sich nicht mehr anmelden. Alte Schichten und Protokolle bleiben. Rückgängig über „aktiv“.')) return;
  var r = await supabaseClient.from('app_users').update({ is_active: false }).eq('id', id).select('id');
  if (r.error || !r.data || !r.data.length) { console.error('Inaktiv setzen:', r.error); showToast('Nicht gespeichert.', 'danger'); return; }
  if (typeof dashInactiveWorkers !== 'undefined') dashInactiveWorkers = null;
  showToast('Inaktiv gesetzt');
  loadDashboardWorkers();
}

async function mitAssignTo(g, userId) {
  if (g.booked && !confirm(g.booked + (g.booked === 1 ? ' Schicht ist' : ' Schichten sind') + ' schon eingetragen (abgerechnet). Trotzdem zuordnen?')) return false;
  var r = await supabaseClient.rpc('assign_worker_name', { p_name: g.key, p_user: userId });
  if (r.error) { console.error('Zuordnen:', r.error); showToast('Nicht zugeordnet.', 'danger'); return false; }
  _mit.unknown = _mit.unknown.filter(function(x) { return x.key !== g.key; });
  _mit.lastAssign = { g: g, userId: userId, n: r.data };
  mitRenderAdminBoxes();
  showToast(r.data + (r.data === 1 ? ' Schicht zählt' : ' Schichten zählen') + ' jetzt bei ' + mitWorkerName(userId));
  return true;
}

// Undo of the last Zuordnung (shown above the list): the shifts become free text again, the name is back in the list
async function mitUndoAssign() {
  var a = _mit.lastAssign;
  if (!a) return;
  var u = await supabaseClient.rpc('unassign_worker_name', { p_name: a.g.key, p_user: a.userId });
  if (u.error) { console.error('Rückgängig:', u.error); showToast('Rückgängig fehlgeschlagen.', 'danger'); return; }
  _mit.lastAssign = null;
  _mit.unknown.unshift(a.g);
  mitRenderAdminBoxes();
  showToast('Rückgängig gemacht');
}

function mitAssign(i) {
  var g = _mit.unknown[i], sel = document.getElementById('mit-pick-' + i);
  if (!g || !sel || !sel.value) { showToast('Bitte eine Person wählen.', 'danger'); return; }
  mitAssignTo(g, sel.value);
}

// „Neu anlegen“: the add form with the name filled in; addDashboardUser calls mitAfterUserCreated
function mitCreateFor(i) {
  var g = _mit.unknown[i];
  if (!g) return;
  var parts = g.name.split(/\s+/);
  _mit.pendingName = g;
  document.getElementById('new-user-firstname').value = parts[0] || '';
  document.getElementById('new-user-lastname').value = parts.slice(1).join(' ');
  document.getElementById('new-user-role').value = 'MA';
  toggleAddUserForm();
}

async function mitAfterUserCreated(userId) {
  var g = _mit.pendingName;
  _mit.pendingName = null;
  if (g && mitIsAdmin()) await mitAssignTo(Object.assign({}, g, { booked: 0 }), userId);
}

async function mitForeign(i) {
  var g = _mit.unknown[i];
  if (!g || !confirm('„' + g.name + '“ ist eine Fremdkraft? Der Name bleibt Freitext und verschwindet aus der Liste.')) return;
  var r = await supabaseClient.from('worker_name_aliases').upsert({ alias: g.key, user_id: null }, { onConflict: 'alias' }).select('alias');
  if (r.error || !r.data || !r.data.length) { console.error('Fremdkraft:', r.error); showToast('Nicht gespeichert.', 'danger'); return; }
  _mit.unknown.splice(i, 1);
  mitRenderAdminBoxes();
}

// ── Edit sheet (Admin): Haken „unter 18“, delete someone's photo ──
var _mitMinorLoaded = null, _mitBirthLoaded = ''; // tick and birthday as loaded; null = not shown

// Tick „unter 18“: birthday field, and the person is always Minijob (the type cannot be changed while ticked)
function mitMinorToggle() {
  var box = document.getElementById('edit-worker-minor'), birth = document.getElementById('edit-worker-birth-field');
  var type = document.getElementById('edit-worker-type'), on = !!(box && box.checked && _mitMinorLoaded !== null);
  if (birth) birth.style.display = on ? '' : 'none';
  if (!type) return;
  if (on && type.value !== 'Minijob') { type.value = 'Minijob'; if (typeof dashSyncInternal === 'function') dashSyncInternal('edit'); }
  type.disabled = on;
  type.title = on ? 'Unter 18: immer Minijob' : '';
}

// „Pausiert bis“: only when the column exists (migration pausiert); undefined = not loaded, nothing is saved.
// Same for „Personalteam“ (migration personalteam), shown to Admin only (the database lets only Admin change it)
var _mitDriversLoaded, _mitPausedLoaded, _mitTermLoaded, _mitTeamLoaded, _mitSprinterLoaded, _mitLevelsLoaded, _mitLevels, _mitFunctionsLoaded, _mitFunctions;
function mitLoadPaused(worker) {
  // Funktionen as chips (migration funktionen); before it only Fahrer (can_drive) and Sprinter (sprinter_experience) exist
  _mitFunctionsLoaded = worker && Array.isArray(worker.functions) ? JSON.stringify(worker.functions) : undefined;
  _mitFunctions = _mitFunctionsLoaded !== undefined ? JSON.parse(_mitFunctionsLoaded)
    : [worker && worker.can_drive ? 'Fahrer' : null, worker && worker.sprinter_experience ? 'Sprinter' : null].filter(Boolean);
  document.querySelectorAll('#edit-worker-modal .ew-group').forEach(function(g, i) { g.open = i < 2; }); // Person and Einsatz open
  var lf = document.getElementById('edit-worker-level-field');
  _mitLevelsLoaded = worker && Array.isArray(worker.pay_levels) ? JSON.stringify(worker.pay_levels) : undefined;
  _mitLevels = _mitLevelsLoaded === undefined ? [] : JSON.parse(_mitLevelsLoaded);
  if (lf) lf.style.display = _mitLevelsLoaded === undefined ? 'none' : '';
  var lm = document.getElementById('edit-worker-level-month');
  if (lm) { var nm = mitAddMonths(localDateStr(), -1).slice(0, 7); lm.value = nm < '2027-01' ? '2027-01' : nm; }
  mitRenderPayLevels();
  var sf = document.getElementById('edit-worker-sprinter-field');
  _mitSprinterLoaded = worker && 'driving_licence' in worker ? { driving_licence: !!worker.driving_licence, sprinter_experience: !!worker.sprinter_experience } : undefined;
  if (sf) sf.style.display = _mitSprinterLoaded === undefined ? 'none' : '';
  if (_mitSprinterLoaded) { document.getElementById('edit-worker-licence').checked = _mitSprinterLoaded.driving_licence; document.getElementById('edit-worker-sprinter').checked = _mitSprinterLoaded.sprinter_experience; }
  var df = document.getElementById('edit-worker-drivers-field'), db = document.getElementById('edit-worker-drivers');
  _mitDriversLoaded = worker && 'approves_drivers' in worker && mitIsAdmin() ? !!worker.approves_drivers : undefined; // Admin only (database too)
  if (df && db) { df.style.display = _mitDriversLoaded === undefined ? 'none' : ''; db.checked = !!_mitDriversLoaded; }
  var mf = document.getElementById('edit-worker-team-field'), mb = document.getElementById('edit-worker-team');
  _mitTeamLoaded = worker && 'personalteam' in worker && mitIsAdmin() ? !!worker.personalteam : undefined;
  if (mf && mb) { mf.style.display = _mitTeamLoaded === undefined ? 'none' : ''; mb.checked = !!_mitTeamLoaded; }
  var tf = document.getElementById('edit-worker-term-field'), te = document.getElementById('edit-worker-term');
  _mitTermLoaded = worker && 'fixed_term_until' in worker ? (worker.fixed_term_until || '') : undefined;
  if (tf && te) { tf.style.display = _mitTermLoaded === undefined ? 'none' : ''; te.value = _mitTermLoaded || ''; }
  var f = document.getElementById('edit-worker-paused-field'), el = document.getElementById('edit-worker-paused');
  _mitPausedLoaded = worker && 'paused_until' in worker ? (worker.paused_until || '') : undefined;
  if (!f || !el) return;
  f.style.display = _mitPausedLoaded === undefined ? 'none' : '';
  el.value = _mitPausedLoaded || '';
  el.min = localDateStr();
}

async function mitLoadEditExtras(worker) {
  mitLoadPaused(worker);
  mitRenderFunctions();
  mitWireEditSummary(); // after every field is filled; again below once „unter 18“ is known
  var field = document.getElementById('edit-worker-minor-field'), box = document.getElementById('edit-worker-minor');
  var photo = document.getElementById('edit-worker-photo-btn');
  _mitMinorLoaded = null;
  if (photo) photo.style.display = mitIsAdmin() && worker.photo_path ? '' : 'none';
  if (!field || !box) return;
  field.style.display = 'none';
  box.checked = false;
  mitMinorToggle();
  if (!mitIsAdmin()) return;
  var r = await supabaseClient.from('staff_minors').select('user_id, birth_date').eq('user_id', worker.id);
  if (r.error || !dashboardCurrentWorker || dashboardCurrentWorker.id !== worker.id) return;
  var row = r.data && r.data[0];
  _mitMinorLoaded = !!row && !mitIsAdult(row.birth_date, localDateStr()); // turned 18 today, before the nightly cleanup
  _mitBirthLoaded = (row && row.birth_date) || '';
  box.checked = _mitMinorLoaded;
  var birth = document.getElementById('edit-worker-birth');
  if (birth) { birth.value = _mitBirthLoaded; birth.max = localDateStr(); }
  field.style.display = '';
  mitMinorToggle();
  mitEditSummary();
}

// Checked before anything is saved: a birthday that is already 18 years ago cannot go with the tick
function mitEditExtrasError() {
  var box = document.getElementById('edit-worker-minor'), birth = document.getElementById('edit-worker-birth');
  if (_mitMinorLoaded === null || !box || !box.checked || !birth || !birth.value) return null;
  return mitIsAdult(birth.value, localDateStr()) ? 'Laut Geburtstag schon 18 – Haken „unter 18“ bitte rausnehmen.' : null;
}

async function mitSaveEditExtras(workerId) {
  var pel = document.getElementById('edit-worker-paused'), tel = document.getElementById('edit-worker-term'), patch = {};
  if (_mitPausedLoaded !== undefined && pel && pel.value !== _mitPausedLoaded) patch.paused_until = pel.value || null;
  if (_mitTermLoaded !== undefined && tel && tel.value !== _mitTermLoaded) patch.fixed_term_until = tel.value || null;
  var mb = document.getElementById('edit-worker-team');
  if (_mitTeamLoaded !== undefined && mb && mb.checked !== _mitTeamLoaded) patch.personalteam = mb.checked;
  var dbx = document.getElementById('edit-worker-drivers');
  if (_mitDriversLoaded !== undefined && dbx && dbx.checked !== _mitDriversLoaded) patch.approves_drivers = dbx.checked;
  if (_mitLevelsLoaded !== undefined && JSON.stringify(_mitLevels) !== _mitLevelsLoaded) patch.pay_levels = _mitLevels;
  if (_mitFunctionsLoaded !== undefined && JSON.stringify(_mitFunctions) !== _mitFunctionsLoaded) patch.functions = _mitFunctions;
  [['edit-worker-licence', 'driving_licence'], ['edit-worker-sprinter', 'sprinter_experience']].forEach(function(f) {
    var el = document.getElementById(f[0]);
    if (_mitSprinterLoaded !== undefined && el && el.checked !== _mitSprinterLoaded[f[1]]) patch[f[1]] = el.checked;
  });
  if (Object.keys(patch).length) {
    var pr = await supabaseClient.from('app_users').update(patch).eq('id', workerId).select('id');
    if (pr.error) throw pr.error;
    if (!pr.data || !pr.data.length) throw new Error('„Pausiert bis“ / „Befristet bis“ / „Personalteam“ nicht gespeichert – keine Berechtigung');
  }
  var box = document.getElementById('edit-worker-minor'), birthEl = document.getElementById('edit-worker-birth');
  var birth = (birthEl && birthEl.value) || null;
  if (_mitMinorLoaded === null || !box) return;
  if (box.checked === _mitMinorLoaded && (!box.checked || (birth || '') === _mitBirthLoaded)) return;
  var t = supabaseClient.from('staff_minors'), r;
  if (!box.checked) r = await t.delete().eq('user_id', workerId).select('user_id');
  else r = await t.upsert({ user_id: workerId, birth_date: birth }).select('user_id');
  if (r.error) throw r.error;
  if (!r.data || !r.data.length) throw new Error('Haken „unter 18“ nicht gespeichert – keine Berechtigung');
}

async function mitAdminDeletePhoto() {
  var w = dashboardCurrentWorker;
  if (!w || !mitIsAdmin() || !confirm('Profilbild von „' + (w.full_name || '') + '“ löschen?')) return;
  var rm = await supabaseClient.storage.from('avatars').remove([w.id + '.jpg']);
  var r = rm.error ? rm : await supabaseClient.rpc('clear_photo', { p_user: w.id });
  if (r.error) { console.error('Profilbild löschen:', r.error); showToast('Nicht gelöscht.', 'danger'); return; }
  w.photo_path = null;
  delete _mitPhotos[w.id];
  document.getElementById('edit-worker-photo-btn').style.display = 'none';
  showToast('Profilbild gelöscht');
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { mitFixedTermEnding: mitFixedTermEnding, mitIdleWatch: mitIdleWatch, mitSetPayLevel: mitSetPayLevel, mitFunctionsForLevel: mitFunctionsForLevel, mitEditSummaryText: mitEditSummaryText, mitProbation: mitProbation, mitNightMins: mitNightMins, mitNightTarget: mitNightTarget, mitNightCount: mitNightCount, mitPeakFor: mitPeakFor, mitPeakCount: mitPeakCount, mitMinorQuota: mitMinorQuota, mitDefaultLimit: mitDefaultLimit, mitAddMonths: mitAddMonths, mitLastActivity: mitLastActivity,
    mitInactiveWorkers: mitInactiveWorkers, mitNameKey: mitNameKey, mitNoSurname: mitNoSurname, mitUnknownNames: mitUnknownNames,
    mitSuggest: mitSuggest, mitTextTimes: mitTextTimes, mitNightForMinor: mitNightForMinor, mitMinorIssues: mitMinorIssues,
    minorShiftIssues: minorShiftIssues, mitWeekStart: mitWeekStart, mitIsAdult: mitIsAdult, mitShareTone: mitShareTone, mitShareHtml: mitShareHtml, mitShareSort: mitShareSort, mitBillingParams: mitBillingParams };
}
