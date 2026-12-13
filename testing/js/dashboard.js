/**
 * Office Dashboard Module Logic
 */

let dashboardProtocols = [];
// Name of the main protocol of a Zusatzauftrag (protocols.side_of), from the loaded list
function dashSideLabel(id) {
  const m = dashboardProtocols.find(function(x) { return x.id === id; });
  return (m && m.projects && m.projects.name) || 'Hauptprotokoll';
}
let dashboardWorkers = [];
let dashboardCurrentWorker = null;
let dashboardCurrentShifts = [];
let _dashboardRealtimeChannel = null;
let _dashboardPollInterval = null;
let _dashboardRefreshing = false;
let _dashboardRefreshPending = false; // a refresh was requested while one was running → run once more afterwards
let _dashboardRefreshPromise = null;

function initDashboardRealtime() {
  if (typeof supabaseClient === 'undefined') return;

  // WebSocket real-time (requires Replication enabled in Supabase project)
  if (!_dashboardRealtimeChannel) {
    _dashboardRealtimeChannel = supabaseClient
      .channel('dashboard-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'protocols' }, function () {
        refreshDashboard();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shifts' }, function () {
        refreshDashboard();
      })
      .subscribe(function(status) {
        if (status === 'SUBSCRIBED') {
          // Realtime is live — cancel the polling fallback to save egress
          if (_dashboardPollInterval) { clearInterval(_dashboardPollInterval); _dashboardPollInterval = null; }
        } else if ((status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') && !_dashboardPollInterval) {
          // Realtime unavailable — fall back to polling every 5 minutes (not 30 s)
          _dashboardPollInterval = setInterval(function() {
            refreshDashboard();
          }, 300000);
        }
      });
  }
}

function stopDashboardRealtime() {
  if (_dashboardPollInterval) { clearInterval(_dashboardPollInterval); _dashboardPollInterval = null; }
  if (_dashboardRealtimeChannel) { supabaseClient.removeChannel(_dashboardRealtimeChannel); _dashboardRealtimeChannel = null; }
}

// Buchhaltung config
const BUCHHALTUNG_MIN_HOURS = 3;         // Minimum booking floor in hours
const BUCHHALTUNG_MIN_HOURS_ENABLED = true; // Set to false to show raw hours

function switchDashTab(tab) {
  if (typeof breadcrumb === 'function') breadcrumb('dash:' + tab);
  document.getElementById('dash-tab-prot').classList.toggle('active', tab === 'prot');
  document.getElementById('dash-tab-work').classList.toggle('active', tab === 'work');

  document.getElementById('dash-view-prot').style.display = tab === 'prot' ? 'block' : 'none';
  document.getElementById('dash-view-work').style.display = tab === 'work' ? 'block' : 'none';

  if (typeof setDashView === 'function') setDashView(tab);

  // Reload on every entry: the "neue Stunden" badges must not show a stale snapshot
  if (tab === 'work') loadDashboardWorkers();
}

// Adding and editing people: PL, Buchhaltung, Admin (as the database allows). An AL only looks.
function dashMayManageStaff(role) { return ['PL', 'Buchhaltung', 'Admin'].indexOf(role) !== -1; }
// Marking shifts as "eingetragen": Buchhaltung and Admin
function dashMayBook(role) { return role === 'Buchhaltung' || role === 'Admin'; }
// Freigabe of nachgetragene shifts (shifts.self_entered): Admin and PL, same as the server (shifts_self_entry_guard)
function dashMayApprove(role) { return role === 'Admin' || role === 'PL'; }
// Self-entered shift without Freigabe: cannot be booked yet
function dashNeedsApproval(s) { return !!(s && s.self_entered && !s.approved_at); }

// Opens/closes the "Mitarbeiter hinzufügen" sheet (name kept: addDashboardUser closes it after saving)
function toggleAddUserForm() {
  const m = document.getElementById('add-user-modal');
  if (!m) return;
  if (!m.classList.contains('open') && !dashMayManageStaff(typeof userRole !== 'undefined' ? userRole : null)) return;
  m.classList.toggle('open');
}

// Festangestellte (own staff) vs. Aushilfen (everyone else, also Gast logins)
function dashIsFest(w) { return (w.employment_type || (w.is_fest ? 'Fest' : 'Minijob')) === 'Fest'; }

// „Kann Sprinter fahren“: Führerschein and Sprinter-Erfahrung both ticked (migration sprinter)
function dashCanSprinter(w) { return !!(w && w.driving_licence && w.sprinter_experience); }

// Employee list: people with new hours first, then by name; filtered by a name search and the group ('aus' | 'fest')
function dashWorkerList(workers, pendingMap, query, filter, group) {
  var q = String(query || '').trim().toLowerCase();
  return (workers || [])
    .filter(function(w) { return !group || (group === 'fest') === dashIsFest(w); })
    .filter(function(w) { return !q || String(w.full_name || '').toLowerCase().indexOf(q) !== -1; }) // real names only, not the placeholder
    .filter(function(w) { return filter === 'nosurname' ? mitNoSurname(w) : filter === 'nophoto' ? !w.photo_path && w.role !== 'Gast' : filter === 'sprinter' ? dashCanSprinter(w)
      : String(filter || '').indexOf('fn:') === 0 ? hasFunction(w, filter.slice(3)) : true; })
    .map(function(w) {
      var paused = w.paused_until && typeof localDateStr === 'function' && w.paused_until >= localDateStr() ? w.paused_until.split('-').reverse().join('.') : null;
      return { id: w.id, name: w.full_name || 'Unbekannt', role: w.role || '', pending: (pendingMap || {})[w.id] || 0, paused: paused, sprinter: dashCanSprinter(w) };
    })
    .sort(function(a, b) { return (b.pending > 0) - (a.pending > 0) || a.name.localeCompare(b.name, 'de'); });
}

var dashPendingMap = {};

function dashWorkerRowHtml(w, selectedId) {
  return '<button type="button" class="ui-row dash-worker-row' + (w.id === selectedId ? ' ui-row-me' : '') + '" onclick="selectDashWorker(\'' + jsAttrArg(w.id) + '\')">' +
    '<span class="ui-row-title">' + escapeHtml(w.name) + '</span><span class="ui-sub dash-worker-role">' + escapeHtml(w.role) + '</span>' +
    (w.paused ? '<span class="ui-pill" title="Pausiert">bis ' + escapeHtml(w.paused) + '</span>' : '') +
    (w.sprinter ? '<span class="ui-pill" title="Führerschein und Sprinter-Erfahrung">Sprinter</span>' : '') +
    (w.pending ? '<span class="ui-pill ui-pill-info" title="Neue Stunden">' + w.pending + '</span>' : '') +
  '</button>';
}

function renderDashWorkerList() {
  renderDashClosePanel();
  const addBtn = document.getElementById('dash-add-user-btn');
  if (addBtn) addBtn.style.display = dashMayManageStaff(typeof userRole !== 'undefined' ? userRole : null) ? '' : 'none';
  var listEl = document.getElementById('dash-worker-list');
  if (!listEl) return;
  var selected = (document.getElementById('dash-worker-select') || {}).value || '';
  var query = (document.getElementById('dash-worker-search') || {}).value || '';
  var filterEl = document.getElementById('dash-worker-filter'), filter = (filterEl || {}).value || '';
  var all = dashboardWorkers || [], fest = all.filter(dashIsFest).length;
  dashGroupLabel('aus', 'Aushilfen', all.length - fest);
  dashGroupLabel('fest', 'Fest', fest);
  dashGroupLabel('inaktiv', 'Deaktiviert', dashInactiveWorkers ? dashInactiveWorkers.length : null);
  if (filterEl) filterEl.hidden = _dashWorkerGroup === 'inaktiv';
  if (_dashWorkerGroup === 'inaktiv') { listEl.innerHTML = dashInactiveHtml(query); return; }
  var rows = dashWorkerList(all, dashPendingMap, query, filter, _dashWorkerGroup);
  listEl.innerHTML = rows.length ? rows.map(function(w) { return dashWorkerRowHtml(w, selected); }).join('') : uiEmptyHtml('Niemand gefunden', '');
}

// Groups of the list: Aushilfen, Festangestellte, Deaktiviert (loaded when first opened)
var _dashWorkerGroup = 'aus', dashInactiveWorkers = null;

function dashGroupLabel(g, text, n) {
  var b = document.getElementById('dash-group-' + g);
  if (!b) return;
  b.textContent = text + (n === null || n === undefined ? '' : ' ' + n);
  b.classList.toggle('active', _dashWorkerGroup === g);
  b.setAttribute('aria-selected', _dashWorkerGroup === g ? 'true' : 'false');
}

function setDashWorkerGroup(g) {
  _dashWorkerGroup = g;
  renderDashWorkerList();
  if (g === 'inaktiv' && dashInactiveWorkers === null) loadDashInactiveWorkers();
}

async function loadDashInactiveWorkers() {
  var r = await supabaseClient.from('app_users').select('id, full_name, role, employment_type, is_fest').eq('is_active', false).order('full_name');
  if (r.error) { console.error('Deaktivierte:', r.error); showToast('Deaktivierte konnten nicht geladen werden.', 'danger'); return; }
  dashInactiveWorkers = r.data || [];
  renderDashWorkerList();
}

function dashInactiveHtml(query) {
  if (dashInactiveWorkers === null) return '<div class="ui-sub" style="padding:8px 2px;">Lädt…</div>';
  var q = String(query || '').trim().toLowerCase(), may = dashMayManageStaff(typeof userRole !== 'undefined' ? userRole : null);
  var rows = dashInactiveWorkers.filter(function(w) { return !q || String(w.full_name || '').toLowerCase().indexOf(q) !== -1; });
  if (!rows.length) return uiEmptyHtml(q ? 'Niemand gefunden' : 'Niemand deaktiviert', '');
  return rows.map(function(w) {
    return '<div class="ui-row dash-worker-row dash-worker-off"><span class="ui-row-title">' + escapeHtml(w.full_name || 'Unbekannt') + '</span>' +
      '<span class="ui-sub dash-worker-role">' + escapeHtml(w.role || '') + '</span>' +
      (may ? '<button type="button" class="ui-btn dash-small-btn" onclick="reactivateDashWorker(\'' + jsAttrArg(w.id) + '\')">Aktivieren</button>' : '') + '</div>';
  }).join('');
}

async function reactivateDashWorker(id) {
  var w = (dashInactiveWorkers || []).find(function(x) { return x.id === id; });
  if (!w || !confirm('„' + (w.full_name || '') + '“ wieder aktivieren?\nDie Person kann sich wieder anmelden und steht wieder in allen Listen.')) return;
  var r = await supabaseClient.from('app_users').update({ is_active: true }).eq('id', id).select('id');
  if (r.error || !r.data || !r.data.length) { console.error('Aktivieren:', r.error); showToast('Nicht gespeichert.', 'danger'); return; }
  dashInactiveWorkers = dashInactiveWorkers.filter(function(x) { return x.id !== id; });
  showToast('Wieder aktiv');
  await loadDashboardWorkers();
  await dashRefreshRateUsers();
}

// Selecting a person: the hidden select stays the source the rest of the dashboard reads
function selectDashWorker(id) {
  var sel = document.getElementById('dash-worker-select');
  if (!sel) return;
  sel.value = id;
  renderWorkerShifts();
  updateEditWorkerBtn();
  renderDashWorkerList();
  var work = document.getElementById('dash-work');
  if (work) work.classList.add('dash-work-detail-open');
}

function closeDashWorker() {
  var work = document.getElementById('dash-work');
  if (work) work.classList.remove('dash-work-detail-open');
}

// Share of the income limit: {pct 0–100, over}; null without pay or without a limit
function incomeLimitShare(earned, limit) {
  if (earned === null || earned === undefined || !limit || limit <= 0) return null;
  // pct is the real share (111 % when over, as in Aufträge); only the bar width stops at 100
  return { pct: Math.round(earned / limit * 100), over: earned > limit };
}

// 3 h day logic (formulas.js dayPaidMins) for booked shifts: Map row → paid minutes. Pass every shift of the people
// and days concerned (a month, a person's month), so a second Einsatz of the same day shares the minimum.
function dashDayOpts() { var o = dayMinOpts(); if (!BUCHHALTUNG_MIN_HOURS_ENABLED) o.min = 0; return o; }
function dashDayPaid(list) { return shiftsDayPaid(list, dashShiftDate, dashDayOpts()); }

// Net minutes of one booked shift, same rules as the table (overnight, minimum booking floor).
// paid (dashDayPaid of the list the shift came from): its share of the day; without it the shift counts alone.
function dashShiftNetMins(s, paid) {
  if (paid && paid.has(s)) return paid.get(s);
  var st = s.start_time ? s.start_time.substring(0, 5) : null, en = s.end_time ? s.end_time.substring(0, 5) : null;
  if (!st || !en) return 0;
  var a = st.split(':').map(Number), b = en.split(':').map(Number);
  if (isNaN(a[0]) || isNaN(b[0])) return 0;
  var startMins = a[0] * 60 + a[1], endMins = b[0] * 60 + b[1];
  if (endMins < startMins) endMins += 1440;
  if (endMins === startMins) return 0; // no duration: no floor either (same as the table and shiftNetHours)
  var net = endMins - startMins - (s.pause_mins || 0);
  if (BUCHHALTUNG_MIN_HOURS_ENABLED) net = Math.max(BUCHHALTUNG_MIN_HOURS * 60, net);
  return net > 0 ? net : 0;
}

// Minutes of a shift between 22:00 and 6:00 (gross, pause not subtracted), over midnight
function dashShiftNightMins(s) {
  var st = timeToMins(s.start_time ? s.start_time.substring(0, 5) : null), en = timeToMins(s.end_time ? s.end_time.substring(0, 5) : null);
  if (st === null || en === null || isNaN(st) || isNaN(en)) return 0;
  if (en <= st) en += 1440;
  var n = 0;
  for (var m = st; m < en; m++) { var d = m % 1440; if (d >= 1320 || d < 360) n++; }
  return n;
}
// Night shift = more than 2 h between 22 and 6 (Nachtarbeit as in §2 ArbZG)
function dashIsNightShift(s) { return dashShiftNightMins(s) > 120; }

// Who takes night shifts most: active workers with ≥1 night shift, most nights first, then the higher share
function dashNightRanking(shifts, workers) {
  var by = {};
  (shifts || []).forEach(function(s) {
    if (!s.user_id) return;
    var r = by[s.user_id] || (by[s.user_id] = { nights: 0, total: 0 });
    r.total++;
    if (dashIsNightShift(s)) r.nights++;
  });
  return (workers || []).filter(function(w) { return by[w.id] && by[w.id].nights > 0; }).map(function(w) {
    var r = by[w.id];
    return { id: w.id, name: w.full_name || 'Unbekannt', nights: r.nights, total: r.total, share: Math.round(r.nights / r.total * 100) };
  }).sort(function(a, b) { return b.nights - a.nights || b.share - a.share || a.name.localeCompare(b.name, 'de'); });
}

// Auswertung (PL): night shifts per year, people without work for 4+ weeks, busiest bees of the month
var DASH_PAGE = 1000;          // PostgREST answers at most 1000 rows per request
var DASH_INACTIVE_DAYS = 28;   // "seit vier Wochen nicht im Einsatz"
var DASH_INACTIVE_ALERT = 56;  // from 8 weeks: Minijob deregistration may be due
var dashInsights = { year: null, nights: [], noNight: [], inactive: [], bees: [], beesLabel: '' };

// People the evaluations are about: active, never Gast; MA/AL always, other roles only once they worked a shift
function dashEligible(workers, shifts) {
  var worked = {};
  (shifts || []).forEach(function(s) { if (s.user_id) worked[s.user_id] = true; });
  return (workers || []).filter(function(w) {
    return w.is_active !== false && w.role !== 'Gast' && (w.role === 'MA' || w.role === 'AL' || worked[w.id]);
  });
}

// Eligible people with no night shift among the given shifts, by name
function dashNoNight(shifts, workers) {
  var night = {};
  (shifts || []).forEach(function(s) { if (s.user_id && dashIsNightShift(s)) night[s.user_id] = true; });
  return dashEligible(workers, shifts).filter(function(w) { return !night[w.id]; })
    .map(function(w) { return { id: w.id, name: w.full_name || 'Unbekannt' }; })
    .sort(function(a, b) { return a.name.localeCompare(b.name, 'de'); });
}

// Eligible people whose last shift is minDays+ before today (or who never worked): never first, then longest ago
function dashInactive(shifts, workers, today, minDays) {
  var last = {};
  (shifts || []).forEach(function(s) {
    var d = dashShiftDate(s);
    if (s.user_id && d && d <= today && (!last[s.user_id] || d > last[s.user_id])) last[s.user_id] = d;
  });
  var dayNo = function(iso) { var p = iso.split('-').map(Number); return Date.UTC(p[0], p[1] - 1, p[2]) / 86400000; };
  return dashEligible(workers, shifts).map(function(w) {
    var l = last[w.id] || null;
    return { id: w.id, name: w.full_name || 'Unbekannt', last: l, days: l ? dayNo(today) - dayNo(l) : null };
  }).filter(function(r) { return r.days === null || r.days >= minDays; })
    .sort(function(a, b) { return (b.days === null) - (a.days === null) || b.days - a.days || a.name.localeCompare(b.name, 'de'); });
}

// Top 3 by net hours in one billing month
function dashBees(shifts, workers, key, cutoff) {
  var mins = {}, month = dashShiftsInMonth(shifts, key, cutoff), paid = dashDayPaid(month);
  month.forEach(function(s) { if (s.user_id) mins[s.user_id] = (mins[s.user_id] || 0) + dashShiftNetMins(s, paid); });
  return dashEligible(workers, shifts).filter(function(w) { return mins[w.id] > 0; })
    .map(function(w) { return { id: w.id, name: w.full_name || 'Unbekannt', mins: mins[w.id] }; })
    .sort(function(a, b) { return b.mins - a.mins || a.name.localeCompare(b.name, 'de'); }).slice(0, 3);
}

// All shifts, page by page; a failure only leaves the evaluations empty, never the worker list
// shortcut: loads every shift ever (≈1000/year), add a date filter if the dashboard gets slow
async function loadDashInsights() {
  var all = [], today = localDateStr(), year = today.slice(0, 4), cutoff = dashBillingCutoff();
  var month = getBillingKeyForDate(new Date(), cutoff);
  try {
    for (var from = 0; ; from += DASH_PAGE) {
      const { data, error } = await supabaseClient
        .from('shifts')
        .select('id, user_id, start_time, end_time, pause_mins, shift_date, created_at, protocols(date)')
        .not('user_id', 'is', null)
        .order('id')
        .range(from, from + DASH_PAGE - 1);
      if (error) throw error;
      all = all.concat(data || []);
      if (!data || data.length < DASH_PAGE) break;
    }
    var yearShifts = all.filter(function(s) { return dashShiftDate(s).slice(0, 4) === year; });
    dashInsights = {
      year: year,
      nights: dashNightRanking(yearShifts, dashboardWorkers),
      noNight: dashNoNight(yearShifts, dashEligible(dashboardWorkers, all)),
      inactive: dashInactive(all, dashboardWorkers, today, DASH_INACTIVE_DAYS),
      bees: dashBees(all, dashboardWorkers, month.key, cutoff),
      beesLabel: month.label
    };
  } catch (err) {
    console.error('Auswertung laden:', err);
    dashInsights = { year: year, nights: [], noNight: [], inactive: [], bees: [], beesLabel: month.label };
  }
  renderDashInsights();
  if (typeof mitLoadAdminBoxes === 'function') mitLoadAdminBoxes(all).catch(function(e) { console.error('Personal-Kästen:', e); });
}

function dashPersonBtn(id, title, sub, end) {
  return '<button type="button" class="ui-row dash-worker-row" onclick="selectDashWorker(\'' + jsAttrArg(id) + '\')">' +
    '<span class="ui-row-main"><span class="ui-row-title">' + title + '</span>' + (sub ? '<span class="ui-sub">' + sub + '</span>' : '') + '</span>' + (end || '') + '</button>';
}

function renderDashInsights() {
  var I = dashInsights, el;
  if ((el = document.getElementById('dash-bees-panel'))) el.hidden = !I.bees.length; // collapsed row, opened on tap
  if ((el = document.getElementById('dash-bees-title'))) el.textContent = '🐝 Fleißigste Bienen · ' + I.beesLabel;
  if ((el = document.getElementById('dash-bees'))) {
    var medals = ['🥇', '🥈', '🥉'];
    el.innerHTML = I.bees.length ? '<div class="dash-bees">' +
      I.bees.map(function(b, i) {
        return '<button type="button" class="dash-bee" onclick="selectDashWorker(\'' + jsAttrArg(b.id) + '\')">' +
          '<span class="dash-bee-medal" aria-label="Platz ' + (i + 1) + '">' + medals[i] + '</span><span class="dash-bee-name">' + escapeHtml(b.name) + '</span>' +
          '<span class="dash-bee-h">' + (b.mins / 60).toFixed(1).replace('.', ',') + ' h</span></button>';
      }).join('') + '</div>' : '';
  }
  if ((el = document.getElementById('dash-night-title'))) el.textContent = 'Nachtschichten · ' + I.year;
  if ((el = document.getElementById('dash-night-ranking'))) {
    el.innerHTML = (I.nights.length ? I.nights.map(function(r, i) {
      return dashPersonBtn(r.id, (i + 1) + '. ' + escapeHtml(r.name), r.share + ' % der Schichten (' + r.nights + ' von ' + r.total + ')',
        '<span class="ui-pill ui-pill-info" title="Nachtschichten">' + r.nights + '</span>');
    }).join('') : '<div class="ui-sub" style="padding:6px 2px;">Keine Nachtschichten in ' + I.year + '.</div>') +
      (I.noNight.length ? '<div class="dash-insight-note"><b>Noch keine Nachtschicht (' + I.noNight.length + '):</b> ' +
        I.noNight.map(function(w) { return escapeHtml(w.name); }).join(', ') + '</div>' : '');
  }
  if ((el = document.getElementById('dash-inactive-title'))) el.textContent = 'Seit 4 Wochen kein Einsatz (' + I.inactive.length + ')';
  if ((el = document.getElementById('dash-inactive-list'))) {
    el.innerHTML = I.inactive.length ? I.inactive.map(function(r) {
      var alert = r.days === null || r.days >= DASH_INACTIVE_ALERT;
      var when = r.last ? 'letzter Einsatz ' + r.last.slice(8, 10) + '.' + r.last.slice(5, 7) + '.' + r.last.slice(0, 4) : 'noch nie im Einsatz';
      var pill = r.days === null ? 'nie' : 'vor ' + Math.floor(r.days / 7) + ' Wo.';
      return dashPersonBtn(r.id, escapeHtml(r.name), when + (alert ? ' · Abmeldung prüfen' : ''),
        '<span class="ui-pill ' + (alert ? 'ui-pill-danger' : 'ui-pill-warn') + '">' + pill + '</span>');
    }).join('') : '<div class="ui-sub" style="padding:6px 2px;">Alle waren in den letzten 4 Wochen im Einsatz.</div>';
  }
}

function dashWorkerHeadHtml(w) {
  if (!w) return '';
  var rates = [w.hourly_rate_conni ? 'Lohn ' + parseFloat(w.hourly_rate_conni).toFixed(2).replace('.', ',') + ' €/h' : '',
    w.hourly_rate_internal ? 'intern ' + parseFloat(w.hourly_rate_internal).toFixed(2).replace('.', ',') + ' €/h' : ''].filter(Boolean).join(' · ');
  return '<div class="ui-title" style="font-size:20px;">' + escapeHtml(w.full_name || 'Unbekannt') + '</div>' +
    '<div class="ui-sub">' + escapeHtml([w.role, w.default_dept].filter(Boolean).join(' · ')) + (rates ? '<span class="cost-only"> · ' + escapeHtml(rates) + '</span>' : '') + '</div>';
}

function updateEditWorkerBtn() {
  const btn = document.getElementById('edit-worker-btn');
  if (!btn) return;
  const selected = document.getElementById('dash-worker-select').value;
  const role = typeof userRole !== 'undefined' ? userRole : null;
  btn.style.display = selected && dashMayManageStaff(role) ? 'inline-flex' : 'none';
  const add = document.getElementById('dash-add-user-btn');
  if (add) add.style.display = dashMayManageStaff(role) ? '' : 'none';
  // PIN reset sits with the person it is for; shown only where the reset rules allow it (auth.js, same matrix as the server)
  const reset = document.getElementById('reset-worker-pin-btn'), w = dashSelectedWorker();
  if (reset) reset.style.display = selected && dashMayResetPin(typeof userRole !== 'undefined' ? userRole : null, currentUser && currentUser.id, w) ? 'inline-flex' : 'none';
}

// Admin resets everyone, PL resets AL and MA, AL resets MA; never one's own, never a deactivated account
function dashMayResetPin(callerRole, callerId, worker) {
  return !!worker && !!worker.id && worker.id !== callerId && worker.is_active !== false &&
    typeof mayResetPinClient === 'function' && mayResetPinClient(callerRole, worker.role);
}

// The person picked in the list (the hidden select is the source, see selectDashWorker)
function dashSelectedWorker() {
  const sel = document.getElementById('dash-worker-select'), id = sel ? sel.value : '';
  return (id && (dashboardWorkers || []).find(function(w) { return w.id === id; })) || null;
}

function dashResetWorkerPin() {
  const w = dashSelectedWorker();
  if (!dashMayResetPin(userRole, currentUser && currentUser.id, w)) return;
  pinResetUsers = [{ id: w.id, full_name: w.full_name, role: w.role }]; // confirmPinReset looks the person up here
  confirmPinReset(w.id);
}

var _editWorkerRoleRates = [];

function openEditWorker() {
  const worker = dashboardCurrentWorker;
  if (!worker || !dashMayManageStaff(typeof userRole !== 'undefined' ? userRole : null)) return;
  const nameParts = (worker.full_name || '').trim().split(' ');
  const lastName  = nameParts.length > 1 ? nameParts.slice(1).join(' ') : '';
  const firstName = nameParts[0] || '';
  document.getElementById('edit-worker-firstname').value     = firstName;
  document.getElementById('edit-worker-lastname').value      = lastName;
  document.getElementById('edit-worker-role').value          = worker.role || 'MA';
  document.getElementById('edit-worker-dept').value          = worker.default_dept || '';
  document.getElementById('edit-worker-rate-conni').value    = worker.hourly_rate_conni || '';
  document.getElementById('edit-worker-rate-internal').value = worker.hourly_rate_internal || '';
  document.getElementById('edit-worker-income-limit').value  = worker.income_limit_own || '';
  var defLimit = typeof mitDefaultLimit === 'function' ? mitDefaultLimit(worker) : null;
  document.getElementById('edit-worker-income-limit').placeholder = defLimit ? 'Standard wäre ' + defLimit + ' €' : 'keine Grenze';
  document.getElementById('edit-worker-email').value         = worker.email || '';
  _editWorkerRoleRates = Array.isArray(worker.role_rates) ? JSON.parse(JSON.stringify(worker.role_rates)) : [];
  renderRoleRatesList();
  document.getElementById('edit-worker-type').value = worker.employment_type || (worker.is_fest ? 'Fest' : 'Minijob');
  // „Planung“ (one switch for plans_week + plan_interest_viewer, kept equal by the database): Admin only
  document.getElementById('edit-worker-sees-interest').checked = !!worker.plan_interest_viewer;
  document.getElementById('edit-worker-planung-field').style.display = typeof userRole !== 'undefined' && userRole === 'Admin' ? '' : 'none';
  document.getElementById('edit-worker-can-drive').checked = !!worker.can_drive;
  document.getElementById('edit-worker-avail').checked = !!worker.availability_enabled;
  dashSyncInternal('edit');
  if (typeof mitLoadEditExtras === 'function') mitLoadEditExtras(worker);
  document.getElementById('edit-worker-modal').classList.add('open');
}

// Position keys for personal rates and the shift editor: "<Funktion> <Typ>" + plain departments;
// a legacy role in use ("MA frei") is appended so it stays selectable
function dashRoleOptions(current) {
  var out = [];
  ['MA', 'AL', 'Fahrer'].forEach(function(f) { EMPLOYMENT_TYPES.forEach(function(t) { out.push(positionKey(f, t)); }); });
  out = out.concat(['Floristik', 'Lager', 'Stoffe', 'Tischlerei']);
  if (current && out.indexOf(current) === -1) out.push(current);
  return out;
}

// Shift editor role → stored position_role: same function as before keeps the stored key (type of that day),
// otherwise the worker's current employment type
function dashShiftSaveRole(selected, original, workerType) {
  if (original && splitPosition(original).func === selected) return original;
  return positionKey(selected, workerType);
}

// Minijob/Midijob: Satz intern follows Lohn Conni (+ employer charges, autoInternalRate) and is not typed. Without a Lohn Conni the
// stored value stays editable (clearing it would lose it on save). prefix 'edit' = edit sheet, 'new' = add form
function dashSyncInternal(prefix) {
  var p = prefix === 'new' ? 'new-user-' : 'edit-worker-';
  var c = document.getElementById(p + 'rate-conni'), i = document.getElementById(p + 'rate-internal'), t = document.getElementById(p + 'type');
  if (!c || !i || !t) return;
  var auto = autoInternalRate(c.value, t.value);
  i.readOnly = auto !== null;
  i.title = auto !== null ? 'Automatisch: Lohn Conni + ' + String(employerCharge(t.value)).replace('.', ',') + ' % Abgaben' : '';
  if (auto !== null) i.value = auto.toFixed(2);
  if (prefix !== 'new') renderRoleRatesList();
}

// Automatic Satz intern of a personal rate row; old "MA frei" rows take the person's type
function dashRoleRowAuto(r) {
  var p = splitPosition(r.role), t = p.type || (p.legacy === 'frei' ? (document.getElementById('edit-worker-type') || {}).value : null);
  return autoInternalRate(r.rate_conni, t);
}

function renderRoleRatesList() {
  var c = document.getElementById('edit-worker-role-rates');
  if (!c) return;
  c.innerHTML = _editWorkerRoleRates.map(function(r, i) {
    var auto = dashRoleRowAuto(r);
    if (auto !== null) r.rate_internal = auto;
    var opts = dashRoleOptions(r.role).map(function(o) {
      return '<option value="' + escapeHtml(o) + '"' + (r.role === o ? ' selected' : '') + '>' + escapeHtml(o) + '</option>';
    }).join('');
    return '<div style="display:flex;gap:5px;align-items:center;margin-bottom:4px;">' +
      '<select onchange="updateRoleRateRow(' + i + ',\'role\',this.value)" class="meta-input" style="flex:2;padding:5px 6px;font-size:12px;">' + opts + '</select>' +
      '<input type="number" step="0.5" min="0" placeholder="Conni €/h" value="' + (r.rate_conni || '') + '" oninput="updateRoleRateRow(' + i + ',\'rate_conni\',this.value)" class="meta-input" style="flex:1;padding:5px 6px;font-size:12px;">' +
      '<input type="number" step="0.5" min="0" placeholder="Intern €/h" id="rr-int-' + i + '" value="' + (r.rate_internal || '') + '"' + (auto !== null ? ' readonly title="Automatisch: Conni + Abgaben (Einstellungen)"' : '') + ' oninput="updateRoleRateRow(' + i + ',\'rate_internal\',this.value)" class="meta-input" style="flex:1;padding:5px 6px;font-size:12px;">' +
      '<button onclick="removeRoleRateRow(' + i + ')" style="color:var(--danger);background:none;border:none;cursor:pointer;font-size:16px;padding:0 4px;">✕</button>' +
    '</div>';
  }).join('');
}

function addRoleRateRow() {
  _editWorkerRoleRates.push({ role: 'MA Minijob', rate_conni: null, rate_internal: null });
  renderRoleRatesList();
}

function removeRoleRateRow(i) {
  _editWorkerRoleRates.splice(i, 1);
  renderRoleRatesList();
}

function updateRoleRateRow(i, field, val) {
  if (!_editWorkerRoleRates[i]) return;
  _editWorkerRoleRates[i][field] = (field === 'role') ? val : (parseFloat(val) || null);
  if (field === 'role') { renderRoleRatesList(); return; }
  if (field !== 'rate_conni') return;
  // Typing Lohn Conni: update only the intern field (a re-render would close the keyboard)
  var auto = dashRoleRowAuto(_editWorkerRoleRates[i]), el = document.getElementById('rr-int-' + i);
  if (auto !== null) _editWorkerRoleRates[i].rate_internal = auto;
  if (el) { el.readOnly = auto !== null; if (auto !== null) el.value = auto; }
}

async function deactivateWorker() {
  const worker = dashboardCurrentWorker;
  if (!worker) return;
  if (!confirm('Mitarbeiter "' + (worker.full_name || '') + '" wirklich deaktivieren?\nDie Person verschwindet aus allen Dropdowns.')) return;
  try {
    const { data: rows, error } = await supabaseClient.from('app_users').update({ is_active: false }).eq('id', worker.id).select('id');
    if (error) throw error;
    // RLS answers with 0 rows instead of an error
    if (!rows || rows.length === 0) throw new Error('Update abgelehnt – keine Berechtigung');
    closeEditWorker();
    dashInactiveWorkers = null; // reloaded when the tab opens
    showToast('Mitarbeiter deaktiviert.');
    // The person is gone from the list: close the detail and refresh the rate source (their old shifts keep their rate)
    const sel = document.getElementById('dash-worker-select');
    if (sel) sel.value = '';
    dashboardCurrentWorker = null;
    await loadDashboardWorkers();
    await dashRefreshRateUsers();
    renderWorkerShifts();
    updateEditWorkerBtn();
    closeDashWorker();
  } catch (err) {
    showToast('Fehler: ' + (err.message || 'Deaktivierung fehlgeschlagen'), 'danger');
  }
}

function closeEditWorker() {
  document.getElementById('edit-worker-modal').classList.remove('open');
}

async function saveEditWorker() {
  const worker = dashboardCurrentWorker;
  if (!worker) return;

  const firstName = (document.getElementById('edit-worker-firstname').value || '').trim();
  const lastName  = (document.getElementById('edit-worker-lastname').value  || '').trim();
  const fullName  = (firstName + ' ' + lastName).trim();
  if (!fullName) { showToast('Bitte Namen eingeben.', 'danger'); return; }
  const email = document.getElementById('edit-worker-email').value.trim();
  // Gmail rejects malformed recipients → the protocol mail would be retried forever
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showToast('Bitte eine gültige E-Mail-Adresse eingeben.', 'danger'); return; }
  var extrasErr = typeof mitEditExtrasError === 'function' ? mitEditExtrasError() : null;
  if (extrasErr) { showToast(extrasErr, 'danger'); return; }

  const payload = {
    full_name:          fullName,
    role:               document.getElementById('edit-worker-role').value,
    default_dept:       document.getElementById('edit-worker-dept').value.trim() || null,
    hourly_rate_internal: parseFloat(document.getElementById('edit-worker-rate-internal').value) || null,
    role_rates:           _editWorkerRoleRates.filter(function(r) { return r.role; }),
    employment_type:      document.getElementById('edit-worker-type').value,
    is_fest:              document.getElementById('edit-worker-type').value === 'Fest', // old cached clients still read it
    plan_interest_viewer: document.getElementById('edit-worker-sees-interest').checked,
    can_drive:            document.getElementById('edit-worker-can-drive').checked,
    availability_enabled: document.getElementById('edit-worker-avail').checked,
  };

  try {
    const { data: rows, error } = await supabaseClient.from('app_users').update(payload).eq('id', worker.id).select('id');
    if (error) throw error;
    // RLS answers with 0 rows instead of an error
    if (!rows || rows.length === 0) throw new Error('Update abgelehnt – keine Berechtigung');
    await saveWorkerPrivate(worker.id, {
      hourly_rate_conni: parseFloat(document.getElementById('edit-worker-rate-conni').value) || null,
      income_limit:      parseFloat(document.getElementById('edit-worker-income-limit').value) || null,
      email:             email || null,
    });
    if (typeof mitSaveEditExtras === 'function') await mitSaveEditExtras(worker.id);
    showToast('Mitarbeiter gespeichert!');
    closeEditWorker();
    await loadDashboardWorkers();
    await dashRefreshRateUsers(); // new rates count for the next cost calculation
    // Re-select the same worker after reload
    const sel = document.getElementById('dash-worker-select');
    if (sel) { sel.value = worker.id; renderWorkerShifts(); }
    if (typeof fetchEmployees === 'function') fetchEmployees();
  } catch (err) {
    console.error('saveEditWorker error:', err);
    showToast('Fehler beim Speichern: ' + (err.message || err.code || JSON.stringify(err)), 'danger');
  }
}

// Pay, limit and email live in app_user_private (admin-only RLS)
async function saveWorkerPrivate(userId, priv) {
  const { data, error } = await supabaseClient.from('app_user_private')
    .upsert(Object.assign({ user_id: userId }, priv), { onConflict: 'user_id' }).select('user_id');
  if (error) throw error;
  if (!data || data.length === 0) throw new Error('Speichern abgelehnt – keine Berechtigung');
}

var _addingUser = false; // a second tap while the insert runs would create the employee twice
async function addDashboardUser() {
  if (_addingUser) return;
  const firstName = (document.getElementById('new-user-firstname') || {}).value?.trim() || '';
  const lastName  = (document.getElementById('new-user-lastname')  || {}).value?.trim() || '';
  const fullName  = (firstName + ' ' + lastName).trim();
  const role = document.getElementById('new-user-role').value;
  const dept = document.getElementById('new-user-dept').value.trim();

  const type = (document.getElementById('new-user-type') || {}).value || '';
  if (!firstName || !lastName || !dept || !type) {
    if (typeof showToast === 'function') showToast('Bitte Vor- und Nachname, Abteilung und Art der Anstellung ausfüllen.', 'danger');
    return;
  }

  _addingUser = true;
  try {
    const rateConni    = parseFloat(document.getElementById('new-user-rate-conni')?.value)    || null;
    const rateInternal = parseFloat(document.getElementById('new-user-rate-internal')?.value) || null;
    const incomeLimit  = parseFloat(document.getElementById('new-user-income-limit')?.value)  || null;

    const { data: created, error } = await supabaseClient
      .from('app_users')
      .insert({ full_name: fullName, role: role, default_dept: dept, hourly_rate_internal: rateInternal, employment_type: type, is_fest: type === 'Fest' })
      .select('id');

    if (error) throw error;
    if (!created || created.length === 0) throw new Error('Anlegen abgelehnt – keine Berechtigung');
    if (rateConni || incomeLimit) await saveWorkerPrivate(created[0].id, { hourly_rate_conni: rateConni, income_limit: incomeLimit, email: null });

    if (typeof showToast === 'function') showToast('Mitarbeiter erfolgreich hinzugefügt!');
    if (typeof mitAfterUserCreated === 'function') await mitAfterUserCreated(created[0].id); // „Neu anlegen“ from Unbekannte Namen
    if (document.getElementById('new-user-type')) document.getElementById('new-user-type').value = '';

    // Clear form and reload
    if (document.getElementById('new-user-firstname')) document.getElementById('new-user-firstname').value = '';
    if (document.getElementById('new-user-lastname'))  document.getElementById('new-user-lastname').value  = '';
    document.getElementById('new-user-dept').value = '';
    if (document.getElementById('new-user-rate-conni'))    document.getElementById('new-user-rate-conni').value    = '';
    if (document.getElementById('new-user-rate-internal')) document.getElementById('new-user-rate-internal').value = '';
    if (document.getElementById('new-user-income-limit'))  document.getElementById('new-user-income-limit').value  = '';
    toggleAddUserForm();
    loadDashboardWorkers();
    
    // Also trigger a fetch for the login dropdown if it's visible (unlikely here but good for consistency)
    if (typeof fetchEmployees === 'function') fetchEmployees();

  } catch (err) {
    console.error('Add user error:', err);
    if (typeof showToast === 'function') showToast('Fehler: ' + (err.message || 'Speichern fehlgeschlagen'), 'danger');
  } finally {
    _addingUser = false;
  }
}

// Delegate clicks for PDF/Details buttons in protocol table (avoids inline onclick with IDs)
(function() {
  document.addEventListener('click', function(e) {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    if (!id) return;
    if (btn.dataset.action === 'pdf') exportDashProtPDF(id);
    if (btn.dataset.action === 'detail') openDashDetail(id);
  });
})();

// Realtime events arrive while a refresh (or the save that triggered them) is still running: remember the request
// and load once more afterwards, so the list never keeps the snapshot from the middle of a save.
// Returns a promise that resolves after the last needed load.
function refreshDashboard() {
  if (typeof supabaseClient === 'undefined') return Promise.resolve();
  if (_dashboardRefreshing) { _dashboardRefreshPending = true; return _dashboardRefreshPromise; }
  _dashboardRefreshing = true;
  _dashboardRefreshPromise = (async function() {
    try {
      do {
        _dashboardRefreshPending = false;
        await refreshDashboardOnce();
      } while (_dashboardRefreshPending);
    } finally {
      _dashboardRefreshing = false;
      _dashboardRefreshPromise = null;
    }
  })();
  return _dashboardRefreshPromise;
}

// Last loaded dashboard of this login, painted at once on the next open while the fresh copy loads (stale-while-revalidate).
// Removed on logout (auth.js); only used for the same user id.
var DASH_CACHE_KEY = 'luebbert_dash_cache';
function dashCacheRead() {
  try {
    var c = JSON.parse(localStorage.getItem(DASH_CACHE_KEY) || 'null');
    return c && typeof currentUser !== 'undefined' && currentUser && c.uid === currentUser.id ? c : null;
  } catch (e) { return null; }
}
function dashCacheWrite() {
  if (typeof currentUser === 'undefined' || !currentUser) return;
  try {
    localStorage.setItem(DASH_CACHE_KEY, JSON.stringify({ uid: currentUser.id, protocols: dashboardProtocols, staffing: _dashStaffing, rates: _dashRateUsers }));
  } catch (e) { try { localStorage.removeItem(DASH_CACHE_KEY); } catch (e2) { /* storage unavailable */ } } // full: no cache, no harm
}

async function refreshDashboardOnce() {
  // First load of this page: show the saved copy now, the network answer replaces it below
  if (!dashboardProtocols.length) {
    var cached = dashCacheRead();
    if (cached && Array.isArray(cached.protocols)) {
      dashboardProtocols = cached.protocols;
      _dashStaffing = cached.staffing || {};
      if (!_dashRateUsersLoaded && cached.rates) _dashRateUsers = cached.rates;
      try { renderDashboardTable(); } catch (e) { console.warn('Dashboard aus dem Speicher:', e); }
    }
  }
  try {
    // Explicit columns: '*' would also load every signature image (signature_text, ~11 KB each)
    const protSelect = `
        id, date, action, is_holiday, total_cost, al_id, pl_id, job_no, created_by, edited_by, edited_at, photos, side_of, changed_after_mail_at,
        notes_damages, notes_incidents, notes_feedback,
        al_name_fallback, pl_name_fallback, created_at, mailed_at,
        projects(name, location),
        al:app_users!protocols_al_id_fkey(full_name),
        pl:app_users!protocols_pl_id_fkey(full_name),
        shifts(id, user_id, temp_worker_name, position_role, start_time, end_time, pause_mins, status, shift_date, ort,
               app_users(full_name)),
        protocol_transports(*),
        protocol_equipments(*),
        worker_ratings(temp_worker_name, rating, is_star), staff_ratings(user_id, rating, comment, rated_by), protocol_attendance(user_id, temp_worker_name, status)
      `;
    // Rates, protocols and staffing in parallel: one round trip of waiting instead of four in a row
    const [, prot, st] = await Promise.all([
      ensureRateUsers(),
      sbFetchAll(() => supabaseClient.from('protocols').select(protSelect).order('date', { ascending: false }).order('id')),
      // MA geplant per Auftrag for the Nachkalkulation; only Admin/PL may read it, for everyone else it just stays empty
      sbFetchAll(() => supabaseClient.from('order_staffing').select('job_no, staff_setup, staff_teardown').order('job_no')).catch(function() { return {}; })
    ]);
    if (prot.error) throw prot.error;

    dashboardProtocols = prot.data;
    _dashStaffing = {};
    ((st && st.data) || []).forEach(function(r) { _dashStaffing[r.job_no] = r; });
    renderDashboardTable();
    dashCacheWrite();
    loadDashMissing().catch(function(e) { console.error('Einsätze ohne Protokoll:', e); });
  } catch (err) {
    console.error('Dash Load Error:', err);
    if (typeof showToast === 'function') showToast('Fehler beim Laden der Dashboard-Daten', 'danger');
  }
}

// Einsätze ohne Protokoll: plan shifts of the last 14 days that no protocol covers yet
var _dashPlanRows = [];      // plan_shifts rows (with plan_assignments) of the window
var _dashWaivers = [];       // protocol_waivers of the window: "Kein Protokoll nötig"
var _dashWaivedOpen = false; // the list of marked ones is folded away by default
var _dashMissingAll = false; // list collapsed to 5 entries by default
var DASH_MISSING_DAYS = 14, DASH_MISSING_COLLAPSED = 5;

async function loadDashMissing() {
  if (typeof supabaseClient === 'undefined' || typeof planWithoutProtocol !== 'function') return;
  var today = localDateStr();
  var { data, error } = await supabaseClient.from('plan_shifts').select('*, plan_assignments(*)')
    .gte('date', wpAddDays(today, -DASH_MISSING_DAYS)).lte('date', today);
  if (error) { console.error('Einsätze ohne Protokoll:', error); return; }
  _dashPlanRows = data || [];
  // Table missing (live app before the migration) or no right to read: nothing counts as marked
  var w = await supabaseClient.from('protocol_waivers').select('date, event_key, event_label, created_by')
    .gte('date', wpAddDays(today, -DASH_MISSING_DAYS));
  _dashWaivers = w.error ? [] : (w.data || []);
  renderDashMissing();
}

function renderDashMissing() {
  var box = document.getElementById('dash-missing');
  if (!box) return;
  var today = localDateStr();
  var rowsById = {};
  var shifts = _dashPlanRows.map(function(r) { var s = planShiftFromDb(r); rowsById[s.id] = r; return s; });
  var protocols = dashboardProtocols.map(function(p) { return { date: p.date, event: p.projects && p.projects.name, action: p.action }; });
  var split = planSplitWaived(planWithoutProtocol(shifts, protocols, wpAddDays(today, -DASH_MISSING_DAYS), today), _dashWaivers);
  var open = split.open;
  if (!open.length && !split.waived.length) { box.innerHTML = ''; return; }
  var canWrite = typeof moduleAllowedForRole === 'function' && moduleAllowedForRole('protokoll', userRole);
  var canWaive = dashMayWaive(userRole);
  var shown = (_dashMissingAll || open.length <= DASH_MISSING_COLLAPSED) ? open : open.slice(0, DASH_MISSING_COLLAPSED);
  var title = function(s) {
    var ev = planEventName(s);
    return escapeHtml(shortDateDE(s.date)) + ' ' + escapeHtml(s.venue || '—') + (ev && ev !== s.venue ? ' · ' + escapeHtml(ev) : '');
  };
  var html = '<div class="ui-label">Einsätze ohne Protokoll</div>';
  if (open.length) {
    html += '<div class="ui-list" style="margin-bottom:14px;">' + shown.map(function(s) {
      return '<div class="ui-row"><div class="ui-row-main"><div class="ui-row-title">' + title(s) + '</div>' +
        (s.count > 1 ? '<div class="ui-sub">' + s.count + ' Aufträge</div>' : '') +
        (canWaive ? '<button type="button" class="stunden-link dash-waive-link" onclick="dashWaiveMissing(' + uiArg(s.id) + ')">Kein Protokoll nötig</button>' : '') +
        '</div>' +
        (canWrite ? '<div class="ui-row-end"><button type="button" class="ui-btn dash-small-btn" onclick="dashStartProtokollFromPlan(' + uiArg(s.id) + ')">Protokoll anlegen</button></div>' : '') +
        '</div>';
    }).join('') + '</div>' +
    (open.length > DASH_MISSING_COLLAPSED
      ? '<button type="button" class="stunden-link" style="margin:-6px 0 14px;" onclick="toggleDashMissing()">' + (_dashMissingAll ? 'Weniger zeigen' : 'Alle zeigen (' + open.length + ')') + '</button>'
      : '');
  } else {
    html += '<p class="ui-sub" style="margin:0 0 8px;">Alles erledigt.</p>';
  }
  if (split.waived.length) {
    html += '<button type="button" class="stunden-link" style="margin:-6px 0 10px;" onclick="toggleDashWaived()">' +
      (_dashWaivedOpen ? 'Ausblenden' : split.waived.length + ' ohne Protokoll markiert') + '</button>';
    if (_dashWaivedOpen) {
      html += '<div class="ui-list" style="margin-bottom:14px;">' + split.waived.map(function(s) {
        var w = _dashWaivers.find(function(x) { return x.date === s.date && x.event_key === planEventKey(s); });
        var mayUndo = w && (w.created_by === (currentUser && currentUser.id) || ['PL', 'Admin'].indexOf(userRole) !== -1);
        return '<div class="ui-row"><div class="ui-row-main"><div class="ui-row-title dash-waived-title">' + title(s) + '</div>' +
          '<div class="ui-sub">Kein Protokoll nötig' + (w && w.created_by ? ', markiert von ' + escapeHtml(dashUserName(w.created_by)) : '') + '</div></div>' +
          (mayUndo ? '<div class="ui-row-end"><button type="button" class="ui-btn dash-small-btn" onclick="dashUnwaiveMissing(' + uiArg(s.date) + ',' + uiArg(planEventKey(s)) + ')">Zurückholen</button></div>' : '') +
          '</div>';
      }).join('') + '</div>';
    }
  }
  box.innerHTML = html;
}

// "Kein Protokoll nötig" (abgesagt, nur Lieferung, …): who may write protocols may say there won't be one
function dashMayWaive(role) { return ['AL', 'PL', 'Admin'].indexOf(role) !== -1; }

function dashUserName(id) {
  var u = (typeof allUsers !== 'undefined' ? allUsers : []).find(function(x) { return x.id === id; });
  return u ? u.full_name : 'jemandem';
}

function toggleDashWaived() {
  _dashWaivedOpen = !_dashWaivedOpen;
  renderDashMissing();
}

// Marks the whole event of that day (all its rooms) as "no protocol": hidden here for everyone, and the
// reminder pushes/mails for it stop (send-reminders skips the plan keys stored with it)
async function dashWaiveMissing(shiftId) {
  var row = _dashPlanRows.find(function(r) { return r.id === shiftId; });
  if (!row || !dashMayWaive(userRole)) return;
  var s = planShiftFromDb(row), key = planEventKey(s);
  var keys = _dashPlanRows.filter(function(r) { return r.date === row.date && planEventKey(planShiftFromDb(r)) === key; })
    .map(function(r) { return r.key; }).filter(Boolean);
  var res = await supabaseClient.from('protocol_waivers')
    .upsert({ date: s.date, event_key: key, event_label: planEventName(s) || s.venue || '', shift_keys: keys, created_by: currentUser.id },
      { onConflict: 'date,event_key', ignoreDuplicates: true });
  if (res.error) { console.error('Kein Protokoll:', res.error); showToast('Konnte nicht gespeichert werden.', 'danger'); return; }
  _dashWaivers.push({ date: s.date, event_key: key, event_label: planEventName(s), created_by: currentUser.id });
  renderDashMissing();
  showToast('Ausgeblendet. Unten bei „ohne Protokoll markiert“ zurückholbar.');
}

async function dashUnwaiveMissing(date, key) {
  var res = await supabaseClient.from('protocol_waivers').delete().eq('date', date).eq('event_key', key).select('date');
  if (res.error || !(res.data || []).length) { showToast('Konnte nicht zurückgeholt werden.', 'danger'); return; }
  _dashWaivers = _dashWaivers.filter(function(w) { return !(w.date === date && w.event_key === key); });
  renderDashMissing();
}

function toggleDashMissing() {
  _dashMissingAll = !_dashMissingAll;
  renderDashMissing();
}

// Same prefill as "Protokoll starten" in the Wochenplan; the AL is the shift's registered AL (if any).
// Several plan rows of the same event and day (one per room) become one protocol with everyone from all of them.
function dashStartProtokollFromPlan(shiftId) {
  var row = _dashPlanRows.find(function(r) { return r.id === shiftId; });
  if (!row) return;
  var p = planShiftFromDb(row);
  var event = planEventName(p);
  var group = _dashPlanRows.filter(function(r) {
    return r.date === row.date && planEventName(planShiftFromDb(r)).trim().toLowerCase() === event.trim().toLowerCase();
  });
  p.people = dashMergePlanPeople(group.map(planShiftFromDb), p);
  openProtokollPrefilled({
    event: event, date: p.date, action: planGuessAction(p.wann),
    alId: planAlUserId(row) || group.map(planAlUserId).filter(Boolean)[0] || null,
    location: planPlace(p), shift: p
  });
}

// People of several plan rows, each person once (by user id, else name). Someone from a row that starts at a
// different time than the main row keeps that start as a personal note ("ab 14:00 Uhr"), unless they have one.
function dashMergePlanPeople(shifts, main) {
  var mainTime = planWhen(main.wann || []).time, seen = {}, out = [];
  shifts.forEach(function(s) {
    var t = planWhen(s.wann || []).time;
    (s.people || []).forEach(function(person) {
      var k = person.userId || String(person.name || '').trim().toLowerCase();
      if (!k || seen[k]) return;
      seen[k] = true;
      var copy = Object.assign({}, person);
      if (!copy.note && t && t !== mainTime) copy.note = 'ab ' + t + ' Uhr';
      out.push(copy);
    });
  });
  return out;
}

// Search hit on project, AL, location or date – the date also as shown in the table (dd.mm.yyyy), not only ISO
function dashProtMatches(p, term) {
  const iso = (p.date || '').toLowerCase();
  const shown = iso.length === 10 ? iso.slice(8) + '.' + iso.slice(5, 7) + '.' + iso.slice(0, 4) : '';
  return [(p.projects?.name || ''), (p.al?.full_name || p.al_name_fallback || ''), (p.location || p.projects?.location || ''), (p.job_no || '')]
    .some(s => s.toLowerCase().includes(term)) || iso.includes(term) || shown.includes(term);
}

function renderDashboardTable() {
  const body = document.getElementById('protocol-body');
  if (!body) return;
  body.innerHTML = '';

  const searchTerm = (document.getElementById('dash-search')?.value || '').trim().toLowerCase();

  // "Meine" by default; the search works within the current scope
  const scoped = dashScopedProtocols();
  renderDashNachkalk();
  const scopeBox = document.getElementById('dash-scope');
  if (scopeBox) scopeBox.innerHTML = protScopeSegHtml(protScopeGet(DASH_SCOPE_KEY), 'setDashProtScope');

  const filtered = scoped.filter(p => dashProtMatches(p, searchTerm));

  filtered.forEach(p => {
    const tr = document.createElement('tr');
    const projName = p.projects ? p.projects.name : 'Unbekannt';
    const alName = p.al ? p.al.full_name : (p.al_name_fallback || '—');
    const plName = p.pl ? p.pl.full_name : (p.pl_name_fallback || '');
    const costStr = (p.total_cost || 0).toLocaleString('de-DE', { minimumFractionDigits: 2 }) + ' €';
    const holidayTag = (p.is_holiday ? ' <span class="ui-pill ui-pill-warn">Feiertag</span>' : '') +
      (p.side_of ? ' <span class="ui-pill">Zusatz zu ' + escapeHtml(dashSideLabel(p.side_of)) + '</span>' : '') +
      (p.changed_after_mail_at ? ' <span class="ui-pill ui-pill-warn" title="Nach dem ersten Versand geändert, siehe Verlauf">nach Versand geändert</span>' : '');
    const plLine = plName ? `<div class="ui-sub">PL ${escapeHtml(plName)}</div>` : '';

    tr.innerHTML = `
      <td data-label="Datum" class="dash-num"><span class="dash-dm">${escapeHtml(String(p.date).slice(8, 10) + '.' + String(p.date).slice(5, 7) + '.')}</span><span class="dash-yy">${escapeHtml(String(p.date).slice(0, 4))}</span></td>
      <td data-label="Projekt"><span class="ui-row-title">${escapeHtml(projName)}</span></td>
      <td data-label="Aktion"><span class="ui-pill ui-pill-info">${escapeHtml(p.action)}</span>${holidayTag}</td>
      <td data-label="AL / PL"><div>${escapeHtml(alName)}</div>${plLine}</td>
      <td data-label="Kosten" class="dash-num cost-only"><b>${escapeHtml(costStr)}</b></td>
      <td data-label="" class="dash-actions">
        <button type="button" class="ui-btn dash-small-btn" data-action="pdf" data-id="${escapeHtml(p.id)}">PDF</button>
        <button type="button" class="ui-btn dash-small-btn" data-action="detail" data-id="${escapeHtml(p.id)}">Details</button>
      </td>
    `;
    body.appendChild(tr);
  });
  if (!filtered.length) {
    const own = !searchTerm && protScopeGet(DASH_SCOPE_KEY) === 'mine' && dashboardProtocols.length;
    body.innerHTML = '<tr><td colspan="6" data-label="">' + (own
      ? uiEmptyHtml('Noch keine eigenen Protokolle', '', '<button type="button" class="ui-btn" style="margin-top:10px;" onclick="setDashProtScope(\'all\')">Alle anzeigen</button>')
      : uiEmptyHtml(searchTerm ? 'Nichts gefunden' : 'Noch keine Protokolle', searchTerm ? 'Andere Suche versuchen.' : '')) + '</td></tr>';
  }
  renderDashStats();
}

const DASH_SCOPE_KEY = 'luebbert_dash_prot_scope';

function dashScopedProtocols() {
  return protFilterScope(dashboardProtocols, protScopeGet(DASH_SCOPE_KEY), typeof currentUser !== 'undefined' && currentUser ? currentUser.id : '');
}

function setDashProtScope(scope) {
  protScopeSet(DASH_SCOPE_KEY, scope);
  renderDashboardTable();
}

// Nachkalkulation: what the protocols of one project (Projektnummer of the Auftragsbestätigung) add up to, against the MA the PL planned
var _dashStaffing = {}; // job_no → order_staffing row
var DASH_NK_PHASES = [['setup', 'Aufbau'], ['teardown', 'Abbau'], ['other', 'Sonstiges']];

// protocols = dashboard rows (with shifts and protocol_transports), staffing = { job_no: { staff_setup, staff_teardown } },
// transportCost(p) = € of the protocol's vehicles and drivers. → one entry per Auftrag, newest first:
// { jobNo, name, from, to, phases: { setup|teardown|other: agg }, total: agg, protocols: [{ id, date, action }] }
// agg = { count, people, mins, cost, transport, planned }; people are counted once per phase and once in the total
function dashNachkalk(protocols, staffing, transportCost) {
  var jobs = {}, dates = new Map(), all = [];
  (protocols || []).forEach(function(p) { (p.shifts || []).forEach(function(s) { dates.set(s, p.date); all.push(s); }); });
  var paid = shiftsDayPaid(all, function(s) { return dates.get(s); }, dashDayOpts()); // filled-up time on the day's first Einsatz
  var blank = function() { return { count: 0, people: 0, mins: 0, cost: 0, transport: 0, planned: null, _who: {} }; };
  (protocols || []).forEach(function(p) {
    var no = protProjectNo(p.job_no); // "26-0394.02" counts for project 26-0394
    if (!no) return;
    var j = jobs[no] = jobs[no] || { jobNo: no, name: '', from: p.date, to: p.date,
      phases: { setup: blank(), teardown: blank(), other: blank() }, total: blank(), protocols: [] };
    if (!j.name && p.projects && p.projects.name) j.name = p.projects.name;
    if (p.date < j.from) j.from = p.date;
    if (p.date > j.to) j.to = p.date;
    j.protocols.push({ id: p.id, date: p.date, action: p.action || '' });
    var ph = j.phases[protPhaseOfAction(p.action) || 'other'];
    var cost = Math.max(0, (Number(p.total_cost) || 0) - dashNkDoubleMin(p, paid));
    var tr = Math.min(cost, Math.max(0, Number(transportCost ? transportCost(p) : 0) || 0));
    [ph, j.total].forEach(function(a) {
      a.count++; a.cost += cost; a.transport += tr;
      (p.shifts || []).forEach(function(s) {
        a.mins += dashShiftNetMins(s, paid);
        var who = s.user_id || ('n:' + String(s.temp_worker_name || '').trim().toLowerCase());
        if (who !== 'n:' && !a._who[who]) { a._who[who] = true; a.people++; }
      });
    });
  });
  return Object.keys(jobs).map(function(k) {
    var j = jobs[k];
    // MA geplant of every job of the project together (null while none of them has a number yet)
    ['setup', 'teardown'].forEach(function(ph) {
      var sum = null;
      Object.keys(staffing || {}).forEach(function(jn) {
        var n = staffing[jn] && staffing[jn]['staff_' + ph];
        if (protProjectNo(jn) === k && n != null) sum = (sum || 0) + Number(n);
      });
      j.phases[ph].planned = sum;
    });
    [j.phases.setup, j.phases.teardown, j.phases.other, j.total].forEach(function(a) { delete a._who; });
    j.protocols.sort(function(a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    return j;
  }).sort(function(a, b) { return a.to < b.to ? 1 : a.to > b.to ? -1 : a.jobNo.localeCompare(b.jobNo); });
}

// The stored protocol total charges the 3 h minimum per shift (calcSplitShiftCosts); payroll gives it once per working
// block of a day (dayPaidMins). Two jobs of one person on one day (8–10 and 11–12:30) would cost 3 h + 3 h next to 4 h
// worked: → € charged above the shift's paid share. Agency shifts (Zenjob/Rockit) keep their own billing rule.
function dashNkDoubleMin(p, paid) {
  if (!paid || typeof dashShiftCosts !== 'function') return 0;
  return (p.shifts || []).reduce(function(sum, s) {
    if (isAgencyShift(s) || !paid.has(s)) return sum;
    var line = dashShiftCosts(p.date, !!p.is_holiday, s)[0];
    return line ? sum + Math.max(0, line.hrs - paid.get(s) / 60) * line.rate : sum;
  }, 0);
}

function dashNkTransportCost(p) {
  return calcDashProtTotal(p.date, !!p.is_holiday, dashTransportsFromRows(p.protocol_transports), []);
}

function dashNkHours(mins) { return (Math.round((mins || 0) / 6) / 10).toLocaleString('de-DE') + ' h'; }

// One phase as a labelled grid (a table would collapse into unlabelled cards on a phone)
function dashNkRowHtml(label, a, strong) {
  var over = a.planned != null && a.people > a.planned;
  var people = a.people + (a.planned != null ? ' <span class="' + (over ? 'dash-nk-over' : 'ui-sub') + '">/ ' + a.planned + ' geplant</span>' : '');
  var cell = function(name, value, cost) { return '<div' + (cost ? ' class="cost-only"' : '') + '><dt>' + name + '</dt><dd>' + value + '</dd></div>'; };
  return '<div class="dash-nk-ph' + (strong ? ' dash-nk-sum' : '') + '"><div class="dash-nk-ph-title">' + label + '</div><dl class="dash-nk-grid">' +
    cell('Protokolle', a.count) + cell('Leute', people) + cell('Stunden', dashNkHours(a.mins)) +
    cell('Personal', fmtEuro(a.cost - a.transport), true) + cell('Transport', fmtEuro(a.transport), true) +
    cell('Gesamt', '<b>' + fmtEuro(a.cost) + '</b>', true) + '</dl></div>';
}

// links: buttons that open the protocol (dashboard); without them the days are listed as text (Aufträge tab)
function dashNkJobHtml(j, links) {
  var day = function(iso) { return iso.slice(8) + '.' + iso.slice(5, 7) + '.'; };
  var range = j.from === j.to ? day(j.from) : day(j.from) + ' – ' + day(j.to);
  return '<details class="dash-nk-job"><summary><span><b>' + escapeHtml(j.jobNo) + '</b> · ' + escapeHtml(j.name || 'Ohne Projekt') + '</span>' +
    '<span class="ui-sub">' + range + ' · ' + j.total.people + (j.total.people === 1 ? ' Person' : ' Personen') + ' · ' + dashNkHours(j.total.mins) +
    '<span class="cost-only"> · ' + fmtEuro(j.total.cost) + '</span></span></summary>' +
    DASH_NK_PHASES.filter(function(ph) { return ph[0] !== 'other' || j.phases.other.count; })
      .map(function(ph) { return dashNkRowHtml(ph[1], j.phases[ph[0]], false); }).join('') +
    dashNkRowHtml('Gesamt', j.total, true) +
    (links === false
      ? '<div class="dash-nk-prots ui-sub">Protokolle: ' + j.protocols.map(function(p) { return day(p.date) + ' ' + escapeHtml(p.action || 'Protokoll'); }).join(' · ') + '</div>'
      : '<div class="dash-nk-prots">' + j.protocols.map(function(p) {
          return '<button type="button" class="ui-btn dash-small-btn" onclick="openDashDetail(\'' + jsAttrArg(p.id) + '\')">' + day(p.date) + ' ' + escapeHtml(p.action || 'Protokoll') + '</button>';
        }).join('') + '</div>') + '</details>';
}

function renderDashNachkalk() {
  var box = document.getElementById('dash-nachkalk');
  if (!box) return;
  // Its home since PLANEN replaced the Aufträge tab: here, for everyone who sees the Protokoll-Übersicht
  var wasOpen = !!(box.querySelector('details.dash-nk') || {}).open, openJobs = {};
  box.querySelectorAll('details.dash-nk-job[open] summary b').forEach(function(b) { openJobs[b.textContent] = true; });
  var jobs = dashNachkalk(dashboardProtocols, _dashStaffing, dashNkTransportCost);
  box.innerHTML = '<details class="dash-nk"' + (wasOpen ? ' open' : '') + '><summary>Nachkalkulation pro Projekt<span class="ui-sub"> · ' +
    jobs.length + (jobs.length === 1 ? ' Projekt' : ' Projekte') + '</span></summary>' +
    (jobs.length ? jobs.map(function(j) { return dashNkJobHtml(j); }).join('')
      : '<p class="ui-sub dash-nk-empty">Noch kein Protokoll mit Projektnummer. Die Nummer kommt von selbst mit, wenn ein Protokoll aus dem Wochenplan oder der Erinnerung gestartet wird, oder du trägst sie beim Bearbeiten ein.</p>') +
    '</details>';
  box.querySelectorAll('details.dash-nk-job').forEach(function(d) { if (openJobs[(d.querySelector('summary b') || {}).textContent]) d.open = true; });
}

// Protocols and costs of the calendar month of `now`
function dashMonthStats(protocols, now) {
  var ym = now.getFullYear() + '-' + ('0' + (now.getMonth() + 1)).slice(-2);
  var count = 0, cost = 0;
  (protocols || []).forEach(function(p) {
    if (String(p.date || '').slice(0, 7) !== ym) return;
    count++;
    cost += Number(p.total_cost) || 0;
  });
  return { count: count, cost: cost };
}

function renderDashStats() {
  var box = document.getElementById('dash-stats');
  if (!box) return;
  var now = new Date(), s = dashMonthStats(dashScopedProtocols(), now);
  var month = now.toLocaleDateString('de-DE', { month: 'long' });
  box.innerHTML =
    '<div class="ui-stat"><span>Protokolle im ' + month + '</span><b>' + s.count + '</b></div>' +
    '<div class="ui-stat cost-only"><span>Kosten im ' + month + '</span><b>' + s.cost.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €</b></div>';
}

if (typeof UI_TOPBAR_ITEMS !== 'undefined') {
  UI_TOPBAR_ITEMS.dashboard = function() {
    var view = typeof dashView !== 'undefined' ? dashView : 'prot';
    var items = [];
    if (view === 'prot' && canSeeCosts(currentUser)) items.push({ label: 'Kosten aller Protokolle neu berechnen', action: 'recalcAllProtocolCosts' });
    if (view === 'work' && typeof dashboardCurrentWorker !== 'undefined' && dashboardCurrentWorker) items.push({ label: 'Monat als PDF (' + (dashboardCurrentWorker.full_name || 'Mitarbeiter') + ')', action: 'exportDashboardMonthlyPDF' });
    // Einstellungen and Fehlerberichte moved to the Admin page (/admin, js/admin.js)
    if (typeof userRole !== 'undefined' && userRole === 'Admin') items.push({ label: 'Admin-Seite', action: 'selectMode', args: ['admin'] });
    return items;
  };
}

// Buchhaltung shifts logic

async function loadDashboardWorkers() {
  // First open of this page: the saved list of the last visit at once (real data: picking a person works)
  var saved = !dashboardWorkers.length && screenCacheGet('dash_workers');
  if (saved && Array.isArray(saved.workers)) { dashboardWorkers = saved.workers; dashPendingMap = saved.pending || {}; dashPaintWorkers(); }
  try {
    var cols = 'id, full_name, role, default_dept, hourly_rate_internal, role_rates, is_active, is_fest, employment_type, plan_interest_viewer, can_drive, availability_enabled, keep_until, photo_path, created_at, app_user_private(hourly_rate_conni, income_limit, email)';
    var loadUsers = function(c) { return supabaseClient.from('app_users').select(c).eq('is_active', true).order('full_name'); };
    const { data: users, error: uErr } = await loadUsers(cols + ', paused_until, fixed_term_until, personalteam, driving_licence, sprinter_experience, pay_levels, functions, approves_drivers');
    if (uErr) throw uErr;
    
    // Fetch all open shifts to highlight workers
    const { data: pendingShifts } = await sbFetchAll(() => supabaseClient
      .from('shifts')
      .select('id, user_id')
      .eq('status', 'offen')
      .order('id'));

    const pendingMap = {};
    (pendingShifts || []).forEach(s => {
      if (s.user_id) pendingMap[s.user_id] = (pendingMap[s.user_id] || 0) + 1;
    });
    dashboardWorkers = (users || []).map(flattenPrivate);
    dashPendingMap = pendingMap;
    screenCacheSet('dash_workers', { workers: dashboardWorkers, pending: pendingMap });
    loadDashInsights();
    dashPaintWorkers();
  } catch (err) {
    console.error("Worker fetch err:", err);
  }
}

function dashPaintWorkers() {
  const pendingMap = dashPendingMap;
  const sel = document.getElementById('dash-worker-select');
  const prevSelected = sel.value; // the rebuild below would drop the open employee
  sel.innerHTML = '<option value="">-- Mitarbeiter wählen --</option>';
  dashboardWorkers.forEach(w => {
    const indicator = pendingMap[w.id] ? ' 🔴' : '';
    const opt = document.createElement('option');
    opt.value = w.id;
    opt.textContent = (w.full_name || 'Unbekannt') + ' (' + (w.role || '') + ')' + indicator;
    sel.appendChild(opt);
  });
  if (prevSelected) sel.value = prevSelected;
  renderDashWorkerList();
}

async function renderWorkerShifts() {
  const userId = document.getElementById('dash-worker-select').value;
  const cont = document.getElementById('worker-shifts-container');

  const head = document.getElementById('dash-worker-head');
  if (!userId) {
    if (head) head.innerHTML = '';
    cont.innerHTML = uiEmptyHtml('Mitarbeiter wählen', 'Wähle links eine Person, um ihre Schichten zu sehen.');
    populateDashboardMonthFilter([]);
    return;
  }

  dashboardCurrentWorker = dashboardWorkers.find(w => w.id === userId);
  if (head) head.innerHTML = dashWorkerHeadHtml(dashboardCurrentWorker);
  var saved = screenCacheGet('dash_shifts_' + userId);
  if (saved) { dashboardCurrentShifts = saved; populateDashboardMonthFilter(saved); dashRenderWorkerMonth(); }
  else cont.innerHTML = '<div class="ui-sub" style="padding:20px 2px;">Schichten werden geladen…</div>';

  try {
    const { data: shifts, error } = await sbFetchAll(() => supabaseClient
      .from('shifts')
      .select(`
        *, shift_date,
        protocols(date, projects(name))
      `)
      .eq('user_id', userId)
      .order('id'));

    // Another person was selected while this one loaded: drop the late answer
    if (document.getElementById('dash-worker-select').value !== userId) return;
    if (error) throw error;

    // Newest first (protocol date → shift_date → created_at), same day by start time
    dashboardCurrentShifts = (shifts || []).slice().sort((a, b) =>
      dashShiftDate(b).localeCompare(dashShiftDate(a)) || String(a.start_time || '').localeCompare(String(b.start_time || '')));
    screenCacheSet('dash_shifts_' + userId, dashboardCurrentShifts);
    populateDashboardMonthFilter(dashboardCurrentShifts);
    dashRenderWorkerMonth();
  } catch (err) {
    console.error("Shift load err:", err);
    cont.innerHTML = `<div class="empty-state" style="color:var(--danger)">Fehler beim Laden der Schichten.</div>`;
  }
}

// Pay and internal cost of a person's shifts, each with the rate for its position → { pay, cost (null = no rate at all),
// payRates, costRates (distinct, sorted), byPos ('MA 6 h · AL 10,5 h' when more than one function), unpaid (shifts without pay rate) }
function dashWorkerMoney(shifts, worker) {
  var pay = 0, cost = 0, anyPay = false, anyCost = false, unpaid = 0, pr = {}, cr = {}, pos = {}, paid = dashDayPaid(shifts);
  (shifts || []).forEach(function(s) {
    var d = dashShiftDate(s), m = dashShiftNetMins(s, paid), p = personPayRate(worker, s.position_role, d), c = personCostRate(worker, s.position_role, d);
    var fn = splitPosition(s.position_role).func || '—';
    pos[fn] = (pos[fn] || 0) + m;
    if (p) { anyPay = true; pay += m / 60 * p; pr[p] = true; } else unpaid++;
    if (c) { anyCost = true; cost += m / 60 * c; cr[c] = true; }
  });
  var nums = function(o) { return Object.keys(o).map(Number).sort(function(a, b) { return a - b; }); };
  var fns = Object.keys(pos);
  return { pay: anyPay ? Math.round(pay * 100) / 100 : null, cost: anyCost ? Math.round(cost * 100) / 100 : null,
    payRates: nums(pr), costRates: nums(cr), unpaid: anyPay ? unpaid : 0,
    byPos: fns.length > 1 ? fns.map(function(f) { return f + ' ' + String(Math.round(pos[f] / 6) / 10).replace('.', ',') + ' h'; }).join(' · ') : '' };
}

// Day a shift belongs to: protocol date → shift_date → creation day
function dashShiftDate(s) {
  return (s.protocols && s.protocols.date) || s.shift_date || (s.created_at || '').slice(0, 10);
}

function dashBillingCutoff() { return (typeof billingCutoff !== 'undefined') ? billingCutoff : 20; }

// Shifts of one billing month (key from getBillingKeyForDate); shifts without any date never match
function dashShiftsInMonth(shifts, key, cutoff) {
  return (shifts || []).filter(function(s) {
    var d = dashShiftDate(s);
    return !!d && getBillingKeyForDate(new Date(d + 'T12:00:00'), cutoff).key === key;
  });
}

// A protocol shift replaces the person's own self-entered shift of that day that overlaps it (dropOverriddenShifts in
// stundenzettel.js, as on the Stundenzettel pages): otherwise "Dein Monat" and "Meine Stunden" count those hours twice
function dashDropOverridden(shifts) {
  var span = function(s) {
    var v = timeToMins((s.start_time || '').slice(0, 5)), b = timeToMins((s.end_time || '').slice(0, 5));
    return v === null || b === null || isNaN(v) || isNaN(b) ? null : [v, b < v ? b + 1440 : b];
  };
  var prot = {};
  (shifts || []).forEach(function(s) {
    var m = s.protocols && span(s), k = s.user_id + '|' + dashShiftDate(s);
    if (m) (prot[k] = prot[k] || []).push(m);
  });
  return (shifts || []).filter(function(s) {
    if (s.protocols) return true;
    var m = span(s), p = prot[s.user_id + '|' + dashShiftDate(s)];
    return !m || !p || !p.some(function(x) { return m[0] < x[1] && x[0] < m[1]; });
  });
}

// Monatsabschluss: hours and pay of everyone with an account for one billing month, as PDF and CSV (Buchhaltung)
// The days a billing month covers: cutoff C → from day C of the month before to the day before C (getBillingKeyForDate)
function dashBillingRange(key, cutoff) {
  var p = String(key).split('-').map(Number), iso = function(d) { return d.toISOString().slice(0, 10); };
  // a period ends on day C-1, or on the month's last day when it is shorter (cutoff 30: February ends on the 28th)
  var end = function(m) { return Math.min(cutoff - 1, new Date(Date.UTC(p[0], m, 0)).getUTCDate()); };
  if (cutoff > 1 && cutoff < 31)
    return { from: iso(new Date(Date.UTC(p[0], p[1] - 2, end(p[1] - 1) + 1))), to: iso(new Date(Date.UTC(p[0], p[1] - 1, end(p[1])))) };
  return { from: iso(new Date(Date.UTC(p[0], p[1] - 1, 1))), to: iso(new Date(Date.UTC(p[0], p[1], 0))) };
}

// shifts (user_id, shift_date or protocols.date, times, pause, status), users (id, full_name, role, hourly_rate_conni, income_limit).
// Agency and other people without an account are invoiced elsewhere and stay out. Hours follow dashShiftNetMins
// (the same numbers as the person's month in the dashboard). → { rows: [{ id, name, role, shifts, open, mins, rate, pay, limit, limitPct }], total }
function dashMonthSummary(shifts, users, key, cutoff) {
  var byId = {}, rows = {};
  (users || []).forEach(function(u) { byId[u.id] = u; });
  var month = dashDropOverridden(dashShiftsInMonth((shifts || []).filter(function(s) { return s.user_id; }), key, cutoff)), paid = dashDayPaid(month);
  month.forEach(function(s) {
    var u = byId[s.user_id];
    var r = rows[s.user_id] = rows[s.user_id] || { id: s.user_id, name: u ? u.full_name : 'Unbekannt (' + s.user_id + ')', role: u ? u.role || '' : '',
      shifts: 0, open: 0, mins: 0, rate: null, payAcc: 0, rated: false,
      limit: u && parseFloat(u.income_limit) > 0 ? parseFloat(u.income_limit) : null };
    var m = dashShiftNetMins(s, paid), rate = u ? personPayRate(u, s.position_role, dashShiftDate(s)) : null; // MA and AL hours can have different pay
    r.shifts++;
    if (s.status !== 'eingetragen') r.open++;
    r.mins += m;
    if (rate) { r.rated = true; r.payAcc += m / 60 * rate; }
  });
  var list = Object.keys(rows).map(function(k) {
    var r = rows[k];
    // Average pay per hour of the month (one number when all shifts share a rate)
    r.rate = r.rated && r.mins ? Math.round(r.payAcc / r.mins * 60 * 10000) / 10000 : null;
    delete r.payAcc; delete r.rated;
    r.pay = r.rate !== null ? Math.round(r.mins / 60 * r.rate * 100) / 100 : null;
    var share = incomeLimitShare(r.pay, r.limit);
    r.limitPct = share ? share.pct : null;
    return r;
  }).sort(function(a, b) { return a.name.localeCompare(b.name, 'de'); });
  var total = { shifts: 0, open: 0, mins: 0, pay: 0 };
  list.forEach(function(r) { total.shifts += r.shifts; total.open += r.open; total.mins += r.mins; total.pay += r.pay || 0; });
  total.pay = Math.round(total.pay * 100) / 100;
  return { rows: list, total: total };
}

function dashDe(n) { return (Number(n) || 0).toFixed(2).replace('.', ','); }

// CSV for Excel in German: semicolons, decimal commas, UTF-8 with BOM; a cell starting with = + - @ gets a ' so it is never a formula
function dashMonthCsv(sum, label) {
  var cell = function(v) {
    var t = v == null ? '' : String(v);
    if (/^[=+\-@]/.test(t)) t = "'" + t;
    return /[;"\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
  };
  var lines = [['Name', 'Rolle', 'Schichten', 'davon offen', 'Stunden', 'Stundenlohn', 'Lohn', 'Verdienstgrenze', 'Anteil Grenze']];
  sum.rows.forEach(function(r) {
    lines.push([r.name, r.role, r.shifts, r.open, dashDe(r.mins / 60), r.rate !== null ? dashDe(r.rate) : '', r.pay !== null ? dashDe(r.pay) : '',
      r.limit !== null ? dashDe(r.limit) : '', r.limitPct !== null ? r.limitPct + ' %' : '']);
  });
  lines.push(['Summe ' + label, '', sum.total.shifts, sum.total.open, dashDe(sum.total.mins / 60), '', dashDe(sum.total.pay), '', '']);
  return '\uFEFF' + lines.map(function(l) { return l.map(cell).join(';'); }).join('\r\n') + '\r\n';
}

function dashCloseKeys(now, cutoff, n) {
  var out = [], d = new Date(now.getTime());
  var cur = getBillingKeyForDate(d, cutoff).key, p = cur.split('-').map(Number);
  for (var i = 0; i < n; i++) {
    var y = p[0], m = p[1] - i;
    while (m < 1) { m += 12; y--; }
    out.push(y + '-' + ('0' + m).slice(-2));
  }
  return out;
}

function renderDashClosePanel() {
  var box = document.getElementById('dash-close-panel');
  if (!box) return;
  var allowed = dashMayBook(typeof userRole !== 'undefined' ? userRole : null);
  box.hidden = !allowed;
  var sel = document.getElementById('dash-close-month');
  if (!allowed || !sel || sel.options.length) return;
  // The month that just ended is what the Buchhaltung closes: preselected; the current one is still running
  var keys = dashCloseKeys(new Date(), dashBillingCutoff(), 7);
  sel.innerHTML = keys.map(function(k, i) { return '<option value="' + k + '"' + (i === 1 ? ' selected' : '') + '>' + monthLabelFromKey(k) + (i === 0 ? ' (läuft noch)' : '') + '</option>'; }).join('');
}

async function dashLoadMonthSummary() {
  var key = (document.getElementById('dash-close-month') || {}).value, cutoff = dashBillingCutoff();
  if (!key) return null;
  var r = dashBillingRange(key, cutoff);
  // A margin of a few days each side; dashShiftsInMonth does the exact cut. Shifts without their own date carry the protocol's.
  var from = new Date(r.from + 'T12:00:00Z'); from.setUTCDate(from.getUTCDate() - 3);
  var to = new Date(r.to + 'T12:00:00Z'); to.setUTCDate(to.getUTCDate() + 3);
  var f = from.toISOString().slice(0, 10), t = to.toISOString().slice(0, 10);
  // Everything the Stundenzettel pages need: times, place, AL and the signature of the protocol
  var prot = '(date, al_name_fallback, pl_name_fallback, signature_text, projects(name, location))';
  var load = function() {
    var base = 'id, user_id, start_time, end_time, pause_mins, position_role, status, shift_date, created_at, ort, self_entered, approved_at, ';
    return Promise.all([
      // PostgREST cuts at 1000 rows without an error: page through, or hours and pay of a busy month come out too low
      sbFetchAll(function() { return supabaseClient.from('shifts').select(base + 'protocols' + prot).not('user_id', 'is', null).gte('shift_date', f).lte('shift_date', t).order('id'); }),
      sbFetchAll(function() { return supabaseClient.from('shifts').select(base + 'protocols!inner' + prot)
        .not('user_id', 'is', null).is('shift_date', null).gte('protocols.date', f).lte('protocols.date', t).order('id'); }),
      // Pay rate and earnings limit live in app_user_private; the old columns in app_users are empty
      supabaseClient.from('app_users').select('id, full_name, role, employment_type, is_fest, role_rates, app_user_private(hourly_rate_conni, income_limit)')
    ]);
  };
  var res = await load();
  var err = res[0].error || res[1].error || res[2].error;
  if (err) throw err;
  var seen = {}, shifts = [], users = (res[2].data || []).map(flattenPrivate), userById = {};
  users.forEach(function(u) { userById[u.id] = u; });
  (res[0].data || []).concat(res[1].data || []).forEach(function(s) { if (!seen[s.id]) { seen[s.id] = true; shifts.push(s); } });
  var sum = dashMonthSummary(shifts, users, key, cutoff), months = {};
  // Each person's Stundenzettel, built like the single PDF in the dashboard; its hours are the ones in the overview
  // (a protocol shift replaces a self-entered one at the same time there), so overview, CSV and pages agree
  sum.rows.forEach(function(r) {
    months[r.id] = dashBuildMonthWeeks(shifts.filter(function(s) { return s.user_id === r.id; }), key, r.name);
  });
  dashSummaryFromMonths(sum, months);
  return { key: key, label: monthLabelFromKey(key), range: r, sum: sum, months: months, users: userById, shifts: shifts };
}

// "Monat verbuchen": ids of the month's shifts (people with an account) that are not booked yet, and how many people they belong to
function dashUnbookedInMonth(shifts, key, cutoff) {
  var people = {}, ids = dashShiftsInMonth((shifts || []).filter(function(s) { return s.user_id && s.status !== 'eingetragen' && !dashNeedsApproval(s); }), key, cutoff)
    .map(function(s) { people[s.user_id] = true; return s.id; });
  return { ids: ids, people: Object.keys(people).length };
}

// Books every open shift of the chosen billing month in one go (Buchhaltung/Admin), in chunks; counts only rows the database changed
async function dashBookMonth() {
  if (!dashMayBook(typeof userRole !== 'undefined' ? userRole : null)) return;
  var data;
  try { data = await dashLoadMonthSummary(); } catch (err) { console.error('Monat verbuchen:', err); showToast('Daten konnten nicht geladen werden.', 'danger'); return; }
  if (!data) return;
  var open = dashUnbookedInMonth(data.shifts, data.key, dashBillingCutoff());
  var pending = dashShiftsInMonth((data.shifts || []).filter(function(s) { return s.user_id && s.status !== 'eingetragen' && dashNeedsApproval(s); }), data.key, dashBillingCutoff()).length;
  var waitNote = pending ? '\n\n' + pending + (pending === 1 ? ' nachgetragene Schicht wartet' : ' nachgetragene Schichten warten') + ' noch auf die Freigabe und bleiben offen.' : '';
  if (!open.ids.length) { showToast(pending ? pending + ' nachgetragene Schicht(en) warten noch auf die Freigabe.' : 'In ' + data.label + ' ist schon alles verbucht.'); return; }
  if (!confirm(open.ids.length + (open.ids.length === 1 ? ' offene Schicht' : ' offene Schichten') + ' von ' + open.people + (open.people === 1 ? ' Person' : ' Personen') +
    ' in ' + data.label + ' als „eingetragen“ verbuchen?' + waitNote)) return;
  var done = 0;
  for (var i = 0; i < open.ids.length; i += 200) {
    var r = await supabaseClient.from('shifts').update({ status: 'eingetragen' }).in('id', open.ids.slice(i, i + 200)).select('id');
    if (r.error) { console.warn('Monat verbuchen:', r.error); break; }
    done += (r.data || []).length;
  }
  if (done < open.ids.length) showToast(done + ' von ' + open.ids.length + ' verbucht. Der Rest ging nicht, versuch es nochmal.', 'danger');
  else showToast(data.label + ': ' + done + (done === 1 ? ' Schicht' : ' Schichten') + ' verbucht.');
  loadDashboardWorkers(); // the "neue Stunden" badges
}

// Overview hours (and pay, share of the limit, totals) from the built Stundenzettel months
function dashSummaryFromMonths(sum, months) {
  sum.total.mins = 0; sum.total.pay = 0;
  sum.rows.forEach(function(r) {
    var m = months[r.id];
    if (m) r.mins = Math.round((m.mTot || 0) * 60);
    r.pay = r.rate !== null ? Math.round(r.mins / 60 * r.rate * 100) / 100 : null;
    var share = incomeLimitShare(r.pay, r.limit);
    r.limitPct = share ? share.pct : null;
    sum.total.mins += r.mins;
    sum.total.pay += r.pay || 0;
  });
  sum.total.pay = Math.round(sum.total.pay * 100) / 100;
  return sum;
}

function dashDownload(blob, name) {
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(function() { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

async function exportDashMonthClose(kind) {
  if (!dashMayBook(typeof userRole !== 'undefined' ? userRole : null)) return;
  var data;
  try { data = await dashLoadMonthSummary(); } catch (err) { console.error('Monatsabschluss:', err); showToast('Daten konnten nicht geladen werden.', 'danger'); return; }
  if (!data) return;
  if (!data.sum.rows.length) { showToast('In ' + data.label + ' gibt es keine Schichten.', 'info'); return; }
  var file = 'Monatsabschluss_' + data.key;
  if (kind === 'csv') { dashDownload(new Blob([dashMonthCsv(data.sum, data.label)], { type: 'text/csv;charset=utf-8' }), file + '.csv'); return; }
  if (!(await needLib('jspdf'))) return;
  showToast('PDF wird erstellt, das dauert bei vielen Unterschriften einen Moment…');
  var doc = pdfPatch(new jspdf.jsPDF({ orientation: 'l', unit: 'mm', format: 'a4' })), ml = 14, y = 18;
  var day = function(iso) { return iso.slice(8, 10) + '.' + iso.slice(5, 7) + '.' + iso.slice(0, 4); };
  if (typeof LOGO_BASE64 !== 'undefined') {
    try { var lw = 30, lh = Math.round(lw * (LOGO_H / LOGO_W) * 100) / 100; doc.addImage(LOGO_BASE64, 'PNG', 253, 10, lw, lh); } catch (e) { /* no logo */ }
  }
  var people = data.sum.rows.filter(function(r) { return data.months[r.id] && data.months[r.id].monthW.length; }).length;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.text('Monatsabschluss ' + data.label + ' · Übersicht', ml, y);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(110);
  doc.text('Abrechnungszeitraum ' + day(data.range.from) + ' bis ' + day(data.range.to) + ' · erstellt am ' + new Date().toLocaleDateString('de-DE') +
    ' · Stunden wie in den Stundenzetteln dahinter (mit Mindeststunden)', ml, y + 7);
  doc.setTextColor(0); doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
  doc.text('Ab Seite 2: ' + people + ' Stundenzettel mit Zeiten, Ort, AL und Unterschriften', ml, y + 14);
  doc.setFont('helvetica', 'normal'); y += 6;
  var cols = [['Name', 70], ['Rolle', 28], ['Schichten', 22], ['offen', 18], ['Stunden', 24], ['€/h', 22], ['Lohn', 30], ['Grenze', 26], ['Anteil', 20]];
  var x0 = ml, rowH = 7;
  y += 18;
  var head = function() {
    doc.setFillColor(240, 239, 236); doc.rect(ml, y - 5, 260, rowH, 'F');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
    var x = x0;
    cols.forEach(function(c, i) { doc.text(c[0], i >= 2 ? x + c[1] - 2 : x + 1, y, i >= 2 ? { align: 'right' } : undefined); x += c[1]; });
    doc.setFont('helvetica', 'normal'); y += rowH;
  };
  head();
  var line = function(vals, bold) {
    if (y > 195) { doc.addPage(); y = 18; head(); }
    doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(9);
    var x = x0;
    vals.forEach(function(v, i) {
      var t = String(v == null ? '' : v);
      if (i === 0) t = doc.splitTextToSize(t, cols[0][1] - 2)[0];
      doc.text(t, i >= 2 ? x + cols[i][1] - 2 : x + 1, y, i >= 2 ? { align: 'right' } : undefined);
      x += cols[i][1];
    });
    doc.setDrawColor(225); doc.line(ml, y + 2, ml + 260, y + 2);
    y += rowH;
  };
  data.sum.rows.forEach(function(r) {
    line([r.name, r.role, r.shifts, r.open || '', dashDe(r.mins / 60), r.rate !== null ? dashDe(r.rate) : '', r.pay !== null ? dashDe(r.pay) + ' €' : '',
      r.limit !== null ? dashDe(r.limit) + ' €' : '', r.limitPct !== null ? r.limitPct + ' %' : '']);
  });
  line(['Summe', '', data.sum.total.shifts, data.sum.total.open || '', dashDe(data.sum.total.mins / 60), '', dashDe(data.sum.total.pay) + ' €', '', ''], true);
  y += 4;
  doc.setFontSize(9); doc.setTextColor(110);
  if (data.sum.total.open) { doc.text(data.sum.total.open + (data.sum.total.open === 1 ? ' Schicht ist' : ' Schichten sind') + ' noch nicht verbucht (Spalte „offen“).', ml, y); y += 5; }
  doc.text('Danach folgt für jede Person ihr Stundenzettel des Monats mit Zeiten, Ort, AL und Unterschrift, in der Reihenfolge dieser Liste.', ml, y);
  doc.setTextColor(0);
  for (var i = 0; i < data.sum.rows.length; i++) {
    var r = data.sum.rows[i], m = data.months[r.id];
    if (!m || !m.monthW.length) continue;
    await dashCompressSigs(m.monthW);
    dashDrawMonth(doc, m, data.key, r.name, r.rate || 0, false, data.users[r.id]);
  }
  doc.save(file + '.pdf');
  showToast('Gespeichert: Übersicht und ' + people + ' Stundenzettel (' + doc.getNumberOfPages() + ' Seiten).', 'success');
}

// "Do 5.11." for the shift rows
function dashShortDay(iso) {
  if (!iso) return 'Ohne Datum';
  var p = iso.split('-').map(Number), d = new Date(p[0], p[1] - 1, p[2]);
  return ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][d.getDay()] + ' ' + p[2] + '.' + p[1] + '.';
}

function dashShiftRowHtml(s, canEdit, paid) {
  const booked = s.status === 'eingetragen';
  const st = s.start_time ? s.start_time.substring(0, 5) : '';
  const en = s.end_time ? s.end_time.substring(0, 5) : '';
  const netMins = dashShiftNetMins(s, paid);
  const place = s.protocols ? ((s.protocols.projects && s.protocols.projects.name) || 'Protokoll') : (s.ort || 'Manuell erfasst');
  const meta = [st ? st + '–' + (en || '?') : 'ohne Zeiten', s.pause_mins ? s.pause_mins + ' min Pause' : '',
    netMins > 0 ? (netMins / 60).toFixed(2).replace('.', ',') + ' h' : '', s.position_role || ''].filter(Boolean).join(' · ');
  const night = dashIsNightShift(s) ? ' <span class="ui-pill ui-pill-info" title="Mehr als 2 h zwischen 22 und 6 Uhr">Nacht</span>' : '';
  const late = !s.self_entered ? '' : dashNeedsApproval(s)
    ? ' <span class="ui-pill ui-pill-warn" title="Selbst nachgetragen, braucht eine Freigabe">nachgetragen</span>'
    : ' <span class="ui-pill" title="Selbst nachgetragen und freigegeben">nachgetragen · frei</span>';
  const body = `<span class="dash-shift-top"><b>${escapeHtml(dashShortDay(dashShiftDate(s)))}</b> · ${escapeHtml(place)}</span>` +
    `<span class="ui-sub">${escapeHtml(meta)}${night}${late}</span>`;
  const main = canEdit
    ? `<button type="button" class="dash-shift-main" onclick="openShiftEdit('${escapeHtml(s.id)}')" aria-label="Schicht ${escapeHtml(dashShortDay(dashShiftDate(s)))} bearbeiten">${body}</button>`
    : `<div class="dash-shift-main">${body}</div>`;
  const driverDay = s.self_entered && splitPosition(s.position_role).func === 'Fahrer'; // Fahrertag: only „Gibt Fahrertage frei“ approves (on Heute)
  const approve = dashNeedsApproval(s) && !driverDay && dashMayApprove(typeof userRole !== 'undefined' ? userRole : null)
    ? `<button type="button" class="ui-btn dash-small-btn" onclick="approveShifts(['${escapeHtml(s.id)}'])">Freigeben</button>` : '';
  return `<div class="dash-shift${s.status === 'eingetragen' ? ' dash-shift-booked' : ''}">${main}${approve}` +
    (canEdit && dashNeedsApproval(s) ? `<span class="ui-pill ui-pill-warn">erst freigeben</span>` : canEdit
      ? `<input type="checkbox" ${booked ? 'checked' : ''} data-shift-id="${escapeHtml(s.id)}" class="shift-booked-cb ui-switch" aria-label="Verbucht">`
      : `<span class="ui-pill${booked ? ' ui-pill-ok' : ''}">${booked ? 'verbucht' : 'offen'}</span>`) + '</div>';
}

// Stats, actions and shift rows of the month picked in #dash-month-filter (re-rendered from cache, no reload)
function dashRenderWorkerMonth() {
  const cont = document.getElementById('worker-shifts-container');
  const worker = dashboardCurrentWorker;
  if (!cont || !worker) return;
  const canEdit = dashMayBook(typeof userRole !== 'undefined' ? userRole : null);
  const cutoff = dashBillingCutoff();
  const sel = document.getElementById('dash-month-filter');
  const key = (sel && sel.value) || getBillingKeyForDate(new Date(), cutoff).key;
  const label = sel && sel.selectedIndex >= 0 && sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].textContent : '';
  const list = dashShiftsInMonth(dashboardCurrentShifts, key, cutoff);
  const open = list.filter(s => s.status !== 'eingetragen' && !dashNeedsApproval(s)).length;
  const pending = list.filter(dashNeedsApproval);

  // Totals like the Monatsabschluss: self-entered hours a protocol replaced are listed but not counted
  const counted = dashDropOverridden(list);
  const paid = dashDayPaid(counted);
  const mins = counted.reduce((n, s) => n + dashShiftNetMins(s, paid), 0);
  const hrs = mins / 60;
  const eur = n => n.toFixed(2).replace('.', ',') + ' €';
  // Pay and cost per shift with the rate for its function (MA / AL / Fahrer can differ)
  const money = dashWorkerMoney(counted, worker);
  const rateLabel = r => !r.length ? '' : ' (' + (r.length === 1 ? r[0].toFixed(2).replace('.', ',') : r.map(x => String(x).replace('.', ',')).join(' / ')) + ' €/h)';
  const share = incomeLimitShare(money.pay, worker.income_limit ? parseFloat(worker.income_limit) : null);
  let html = '<div class="ui-stats">' +
    `<div class="ui-stat"><span>Netto-Stunden</span><b>${mins > 0 ? hrs.toFixed(2).replace('.', ',') + ' h' : '—'}</b></div>` +
    `<div class="ui-stat"><span>Schichten</span><b>${list.length}</b><div class="ui-sub">${[open ? open + ' offen' : '', pending.length ? pending.length + ' nachgetragen' : ''].filter(Boolean).join(' · ') || (list.length ? 'alle verbucht' : '')}</div></div>` +
    (money.pay !== null ? `<div class="ui-stat cost-only"><span>Lohn${rateLabel(money.payRates)}</span><b>${hrs > 0 ? eur(money.pay) : '—'}</b>${money.byPos ? '<div class="ui-sub">' + escapeHtml(money.byPos) + '</div>' : ''}${money.unpaid ? '<div class="ui-sub">' + money.unpaid + ' Schicht(en) ohne Lohnsatz</div>' : ''}</div>` : '') +
    (money.cost !== null ? `<div class="ui-stat cost-only"><span>Intern${rateLabel(money.costRates)}</span><b>${hrs > 0 ? eur(money.cost) : '—'}</b></div>` : '') +
    (share ? `<div class="ui-stat cost-only"><span>Grenze ${eur(parseFloat(worker.income_limit))}</span><b>${share.pct} %</b>` +
      `<div class="ui-bar${share.over ? ' ui-bar-over' : share.pct >= 80 ? ' ui-bar-warn' : ''}"><i style="width:${Math.min(100, share.pct)}%"></i></div></div>` : '') +
    dashProgressStats(worker, dashboardCurrentShifts) +
    '</div>';

  // Export right next to the other actions (Wunsch 03.12.2026); the top bar menu keeps it as well
  const actions = (list.length ? `<button type="button" class="ui-btn dash-small-btn" onclick="exportDashboardMonthlyPDF()">Monat als PDF</button>` : '') +
    (canEdit ? `<button type="button" class="ui-btn dash-small-btn" onclick="openAddShift()">+ Schicht</button>` : '') +
    (pending.length && dashMayApprove(typeof userRole !== 'undefined' ? userRole : null)
      ? `<button type="button" class="ui-btn dash-small-btn" onclick="approveShifts(${escapeHtml(JSON.stringify(pending.map(s => s.id)))})">${pending.length} nachgetragene freigeben</button>` : '') +
    (open && canEdit ? `<button type="button" class="ui-btn ui-btn-primary dash-small-btn" onclick="markAllShiftsBooked('${escapeHtml(worker.id)}')">${open} offene verbuchen</button>` : '');
  if (actions) html += `<div class="dash-shift-actions">${actions}</div>`;

  html += list.length
    ? `<div class="dash-shift-list">${list.map(s => dashShiftRowHtml(s, canEdit, paid)).join('')}</div>`
    : uiEmptyHtml('Keine Schichten', label ? 'Im Abrechnungsmonat ' + label + ' ist nichts erfasst.' : 'Für diese Person sind noch keine Schichten erfasst.');
  cont.innerHTML = html;

  cont.querySelectorAll('.shift-booked-cb').forEach(function(cb) {
    cb.addEventListener('change', function() { toggleShiftBooked(this.dataset.shiftId, this.checked); });
  });
}

// Tracking pro Person, nur intern: Einsatztage, letzter Einsatz, Anwesenheit, interne Bewertungen.
// dates: Einsatz days; att: protocol_attendance rows (labels: DASH_ATT_LABELS); ratings: staff_ratings rows → lines of text
function dashTrackLines(dates, att, ratings, today) {
  var days = {};
  (dates || []).forEach(function(d) { if (d && d <= today) days[d] = true; });
  var list = Object.keys(days).sort(), month = today.slice(0, 7);
  var lines = [list.length + (list.length === 1 ? ' Einsatztag' : ' Einsatztage') + ' gesamt, ' +
    list.filter(function(d) { return d.slice(0, 7) === month; }).length + ' diesen Monat' + (list.length ? ', zuletzt ' + list[list.length - 1].split('-').reverse().join('.') : '')];
  var n = {};
  (att || []).forEach(function(a) { n[a.status] = (n[a.status] || 0) + 1; });
  var a = Object.keys(DASH_ATT_LABELS).filter(function(k) { return n[k]; }).map(function(k) { return n[k] + '× ' + DASH_ATT_LABELS[k]; });
  if (att) lines.push(a.length ? a.join(', ') : 'Keine Auffälligkeiten bei der Anwesenheit');
  if (ratings && ratings.length) {
    var r = { star: 0, up: 0, down: 0 };
    ratings.forEach(function(x) { if (x.rating in r) r[x.rating]++; });
    lines.push('Bewertungen: ' + r.star + ' ⭐ · ' + r.up + ' 👍 · ' + r.down + ' 👎');
  }
  return lines;
}
var _dashTrack = {};
// Loads attendance and ratings once per person (both tables only after their migrations; a failure leaves them out)
async function dashLoadTracking(userId) {
  if (_dashTrack[userId] || typeof supabaseClient === 'undefined') return;
  var res = await Promise.all([
    supabaseClient.from('protocol_attendance').select('status').eq('user_id', userId).limit(1000),
    supabaseClient.from('staff_ratings').select('rating').eq('user_id', userId).limit(1000)
  ]).catch(function() { return [{ error: true }, { error: true }]; });
  _dashTrack[userId] = { att: res[0].error ? null : res[0].data || [], ratings: res[1].error ? null : res[1].data || [] };
  var sel = document.getElementById('dash-worker-select');
  if (sel && sel.value === userId) dashRenderWorkerMonth();
}

// Nachtabbauten im Kalenderjahr gegen das Soll, Einsatztage in der (nächsten) Hochphase (js/mitarbeiter.js)
function dashProgressStats(worker, shifts) {
  if (typeof mitNightCount !== 'function' || !worker) return '';
  var today = localDateStr(), year = +today.slice(0, 4);
  var list = (shifts || []).map(function(s) { return { date: dashShiftDate(s), start_time: s.start_time, end_time: s.end_time }; });
  var minor = typeof isMinorUser === 'function' && isMinorUser(worker.id), target = mitNightTarget(worker, year, minor);
  var nights = mitNightCount(list, year), out = '';
  if (target !== null) {
    var pct = target ? Math.min(100, Math.round(nights / target * 100)) : 100;
    out += '<div class="ui-stat"><span>Nachtabbauten ' + year + ' (22–6 Uhr)</span><b>' + nights + ' von ' + target + '</b>' +
      '<div class="ui-bar"><i style="width:' + pct + '%"></i></div></div>';
  }
  var prob = mitProbation(list.map(function(s) { return s.date; }), today);
  if (prob) out += '<div class="ui-stat"><span>Probezeit · Tag</span><b>' + prob.day + ' von ' + prob.of + '</b>' +
    '<div class="ui-sub">' + prob.done + ' von mind. ' + prob.goal + ' Einsätzen</div></div>';
  // Verdienst im Kalenderjahr gegen 12 × Monatsgrenze (Minijob 7.596 € bei 633 €), Warnung ab 80 %
  var limit = parseFloat(worker.income_limit) || (typeof mitDefaultLimit === 'function' ? mitDefaultLimit(worker) : null);
  var yearPay = limit && (typeof mitType !== 'function' || mitType(worker) === 'Minijob') ? dashWorkerMoney((shifts || []).filter(function(s) { return dashShiftDate(s).slice(0, 4) === String(year); }), worker).pay : null;
  var yShare = yearPay !== null ? incomeLimitShare(yearPay, limit * 12) : null;
  if (yShare) out += '<div class="ui-stat cost-only"><span>Jahr ' + year + ' · Grenze ' + (limit * 12).toFixed(0) + ' €</span><b>' + yShare.pct + ' %</b>' +
    '<div class="ui-bar' + (yShare.over ? ' ui-bar-over' : yShare.pct >= 80 ? ' ui-bar-warn' : '') + '"><i style="width:' + Math.min(100, yShare.pct) + '%"></i></div></div>';
  var t = _dashTrack[worker.id];
  out += '<div class="ui-stat"><span>Verlauf (intern)</span>' + dashTrackLines(list.map(function(s) { return s.date; }), t && t.att, t && t.ratings, today)
    .map(function(l) { return '<div class="ui-sub">' + escapeHtml(l) + '</div>'; }).join('') + '</div>';
  if (!t) dashLoadTracking(worker.id);
  var peak = mitPeakFor(today);
  if (peak) {
    var n = mitPeakCount(list, peak), de = function(d) { return d.slice(8, 10) + '.' + d.slice(5, 7) + '.'; };
    out += '<div class="ui-stat"><span>Hochphase ' + de(peak.from) + '–' + de(peak.to) + (peak.now ? '' : ' (kommt)') + '</span><b>' + n + ' von ' + MIT_PEAK_GOAL + '</b>' +
      '<div class="ui-sub">Einsatztage, Ziel mind. ' + MIT_PEAK_GOAL + '</div></div>';
  }
  return out;
}

async function toggleShiftBooked(shiftId, checked) {
  const newStat = checked ? 'eingetragen' : 'offen';
  try {
    const { data: rows, error } = await supabaseClient
      .from('shifts')
      .update({ status: newStat })
      .eq('id', shiftId)
      .select('id');
      
    if (error) throw error;
    // RLS answers with 0 rows instead of an error
    if (!rows || rows.length === 0) throw new Error('Update abgelehnt – keine Berechtigung');
    if (typeof showToast === 'function') showToast(checked ? "Schicht verbucht!" : "Verbuchung aufgehoben");
    
    // Update local state without full rerender to avoid jumpiness
    const st = dashboardCurrentShifts.find(x => x.id === shiftId);
    if (st) st.status = newStat;
    dashRenderWorkerMonth(); // counts and "offene verbuchen" follow
    loadDashboardWorkers(); // Update dropdown highlights silently
  } catch (err) {
    console.error("Update shift err", err);
    if (typeof showToast === 'function') showToast("Fehler: " + (err.message || "Speichern fehlgeschlagen"), "danger");
    renderWorkerShifts(); // Revert on failure
  }
}

async function markAllShiftsBooked(userId) {
  const sel = document.getElementById('dash-month-filter');
  const key = (sel && sel.value) || getBillingKeyForDate(new Date(), dashBillingCutoff()).key;
  const ids = dashShiftsInMonth(dashboardCurrentShifts, key, dashBillingCutoff())
    .filter(function(s) { return s.user_id === userId && s.status !== 'eingetragen' && !dashNeedsApproval(s); }).map(function(s) { return s.id; });
  if (!ids.length) { if (typeof showToast === 'function') showToast('Keine offenen Schichten zum Verbuchen.', 'info'); return; }
  const label = sel && sel.selectedIndex >= 0 && sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].textContent : 'diesem Monat';
  if (!confirm(ids.length + ' offene Schicht' + (ids.length === 1 ? '' : 'en') + ' im Abrechnungsmonat ' + label + ' als eingetragen markieren?')) return;
  try {
    const { data: rows, error } = await supabaseClient
      .from('shifts')
      .update({ status: 'eingetragen' })
      .in('id', ids)
      .eq('user_id', userId)
      .neq('status', 'eingetragen')
      .select('id');
      
    if (error) throw error;
    // RLS answers with 0 rows instead of an error
    // 0 rows: nothing was open, or RLS refused – both mean nothing changed, which is not a failure the user caused
    if (!rows || rows.length === 0) { if (typeof showToast === 'function') showToast('Keine offenen Schichten zum Verbuchen.', 'info'); return; }
    if (typeof showToast === 'function') showToast("Alle Schichten erfolgreich gebucht!");
    renderWorkerShifts();
  } catch(e) {
    console.error("Update All Err:", e);
    if (typeof showToast === 'function') showToast("Fehler: " + (e.message || "Speichern fehlgeschlagen"), "danger");
  }
}

// Freigabe of nachgetragene shifts (Admin/PL); the server stamps approved_by
async function approveShifts(ids) {
  if (!ids || !ids.length) return;
  try {
    const { data: rows, error } = await supabaseClient.from('shifts').update({ approved_at: new Date().toISOString() }).in('id', ids).select('id');
    if (error) throw error;
    if (!rows || rows.length === 0) throw new Error('Freigabe abgelehnt – keine Berechtigung');
    showToast(rows.length === 1 ? 'Schicht freigegeben' : rows.length + ' Schichten freigegeben');
    renderWorkerShifts();
  } catch (e) {
    console.error('Freigabe:', e);
    showToast('Fehler: ' + (e.message || 'Freigabe fehlgeschlagen'), 'danger');
  }
}

// Schicht bearbeiten / hinzufügen

let _shiftEditId = null; // null = neuer Eintrag, sonst Supabase-ID
function openShiftEdit(shiftId) {
  const shift = dashboardCurrentShifts.find(s => s.id === shiftId);
  if (!shift) return;
  _shiftEditId = shiftId;
  document.getElementById('shift-edit-title').textContent = 'Schicht bearbeiten';
  const dateVal = shift.protocols?.date || shift.shift_date || '';
  document.getElementById('shift-edit-date').value  = dateVal;
  // a protocol shift takes its day from the protocol: change the date there
  document.getElementById('shift-edit-date').disabled = !!shift.protocols?.date;
  document.getElementById('shift-edit-ort').value   = shift.ort || '';
  var sp = splitPosition(shift.position_role || 'MA');
  var selRole = (sp.type || sp.legacy) ? sp.func : (shift.position_role || 'MA');
  dashShiftRoleOption(selRole);
  document.getElementById('shift-edit-role').value  = selRole;
  document.getElementById('shift-edit-start').value = (shift.start_time || '').substring(0, 5);
  document.getElementById('shift-edit-end').value   = (shift.end_time   || '').substring(0, 5);
  document.getElementById('shift-edit-delete-row').style.display = 'block';
  document.getElementById('shift-edit-modal').classList.add('open');
}

// A stored role the select does not offer (legacy "MA" without fest/frei) gets a temporary option,
// otherwise saving would blank it. Options added earlier are removed first.
function dashShiftRoleOption(role) {
  var sel = document.getElementById('shift-edit-role');
  if (!sel || !sel.options) return;
  for (var i = sel.options.length - 1; i >= 0; i--) if (sel.options[i].dataset && sel.options[i].dataset.extra) sel.removeChild(sel.options[i]);
  if (!role) return;
  for (var j = 0; j < sel.options.length; j++) if (sel.options[j].value === role) return;
  var opt = document.createElement('option');
  opt.value = role; opt.textContent = role; opt.dataset.extra = '1';
  sel.appendChild(opt);
}

// Break for a saved shift: the stored one stays unless start/end changed (then the automatic break applies again)
function dashEditPause(old, startVal, endVal, autoVal) {
  if (!old || old.pause_mins === null || old.pause_mins === undefined) return autoVal;
  var timesChanged = (old.start_time || '').substring(0, 5) !== startVal || (old.end_time || '').substring(0, 5) !== endVal;
  return timesChanged ? autoVal : (parseInt(old.pause_mins, 10) || 0);
}

function openAddShift() {
  _shiftEditId = null;
  document.getElementById('shift-edit-title').textContent = 'Schicht hinzufügen';
  document.getElementById('shift-edit-date').value  = localDateStr();
  document.getElementById('shift-edit-date').disabled = false;
  document.getElementById('shift-edit-ort').value   = '';
  dashShiftRoleOption(null);
  document.getElementById('shift-edit-role').value  = 'MA';
  document.getElementById('shift-edit-start').value = '';
  document.getElementById('shift-edit-end').value   = '';
  document.getElementById('shift-edit-delete-row').style.display = 'none';
  document.getElementById('shift-edit-modal').classList.add('open');
}

function closeShiftEditModal() {
  document.getElementById('shift-edit-modal').classList.remove('open');
  _shiftEditId = null;
}

async function saveShiftEdit() {
  const dateVal  = document.getElementById('shift-edit-date').value;
  const editedShift = _shiftEditId ? dashboardCurrentShifts.find(function(x) { return x.id === _shiftEditId; }) : null;
  const role     = dashShiftSaveRole(document.getElementById('shift-edit-role').value, editedShift ? editedShift.position_role : null,
    dashboardCurrentWorker && dashboardCurrentWorker.employment_type);
  const startVal = document.getElementById('shift-edit-start').value;
  const endVal   = document.getElementById('shift-edit-end').value;
  const ortVal   = (document.getElementById('shift-edit-ort') || {}).value || '';
  const rawMins  = (timeToMins(endVal) || 0) - (timeToMins(startVal) || 0);
  let pause      = autoPause(rawMins < 0 ? rawMins + 1440 : rawMins, typeof isMinorUser === 'function' && !!dashboardCurrentWorker && isMinorUser(dashboardCurrentWorker.id));

  if (!dateVal || !startVal || !endVal) {
    if (typeof showToast === 'function') showToast('Bitte Datum, Von und Bis ausfüllen.', 'danger');
    return;
  }

  try {
    if (_shiftEditId) {
      // Edit existing shift (a manually set break stays unless the times changed)
      pause = dashEditPause(dashboardCurrentShifts.find(function(x) { return x.id === _shiftEditId; }), startVal, endVal, pause);
      const { data: uRows, error } = await supabaseClient.from('shifts').update({
        shift_date:    dateVal,
        position_role: role,
        start_time:    startVal,
        end_time:      endVal,
        pause_mins:    pause,
        ort:           ortVal || null,
      }).eq('id', _shiftEditId).select('id');
      if (error) throw error;
      // RLS answers with 0 rows instead of an error
      if (!uRows || uRows.length === 0) throw new Error('Update abgelehnt – keine Berechtigung');
      if (typeof showToast === 'function') showToast('Schicht gespeichert!');
    } else {
      // New shift linked to a worker (existing worker-dashboard flow)
      const userId = document.getElementById('dash-worker-select').value;
      if (!userId) { if (typeof showToast === 'function') showToast('Kein Mitarbeiter ausgewählt.', 'danger'); return; }
      const { data: iRows, error } = await supabaseClient.from('shifts').insert({
        user_id:       userId,
        shift_date:    dateVal,
        position_role: role,
        start_time:    startVal,
        end_time:      endVal,
        pause_mins:    pause,
        ort:           ortVal || null,
        status:        'offen',
      }).select('id');
      if (error) throw error;
      if (!iRows || iRows.length === 0) throw new Error('Einfügen abgelehnt – keine Berechtigung');
      if (typeof showToast === 'function') showToast('Schicht hinzugefügt!');
    }

    closeShiftEditModal();
    renderWorkerShifts();
  } catch (err) {
    console.error('saveShiftEdit error:', err);
    if (typeof showToast === 'function') showToast('Fehler: ' + (err.message || 'Speichern fehlgeschlagen'), 'danger');
  }
}

async function deleteShiftFromModal() {
  if (!_shiftEditId) return;
  if (!confirm('Schicht wirklich löschen?')) return;
  try {
    const { data: rows, error } = await supabaseClient.from('shifts').delete().eq('id', _shiftEditId).select('id');
    if (error) throw error;
    // RLS answers with 0 rows instead of an error
    if (!rows || rows.length === 0) throw new Error('Löschen abgelehnt – keine Berechtigung');
    if (typeof showToast === 'function') showToast('Schicht gelöscht.');
    closeShiftEditModal();
    renderWorkerShifts();
  } catch (err) {
    console.error('deleteShift error:', err);
    if (typeof showToast === 'function') showToast('Fehler beim Löschen: ' + (err.message || 'unbekannt'), 'danger');
  }
}

// Protocol cost recalculation

// All employees incl. deactivated ones by id – appUsers (protokoll.js) only holds the active ones
var _dashRateUsers = {};
var _dashRateUsersLoaded = false;

// Same lookup as getEffectivePersonnelRate (role rate, then base rate) on a user object; undefined = none
function dashUserRate(user, basePos, date) {
  if (!user) return undefined;
  if (Array.isArray(user.role_rates)) {
    var match = user.role_rates.find(function(r) { return r.role === basePos; }) ||
      user.role_rates.find(function(r) { return roleRateMatches(r.role, basePos); });
    if (match && parseFloat(match.rate_internal) > 0) return parseFloat(match.rate_internal);
  }
  var lv = levelCostRate(user, basePos, date); // from 2027 by level (same order as getEffectivePersonnelRate)
  if (lv) return lv;
  if (parseFloat(user.hourly_rate_internal) > 0) return parseFloat(user.hourly_rate_internal);
  return undefined;
}

async function dashRefreshRateUsers() {
  if (typeof supabaseClient === 'undefined') return;
  try {
    // appUsers drives the pickers and the rates of new work: reload it as well (rates may just have changed)
    var r = await Promise.all([typeof fetchAppUsers === 'function' ? fetchAppUsers() : null,
      supabaseClient.from('app_users').select('id, role, role_rates, hourly_rate_internal, is_active')]);
    var { data, error } = r[1];
    if (error) throw error;
    var map = {};
    (data || []).forEach(function(u) { map[u.id] = u; });
    _dashRateUsers = map;
    _dashRateUsersLoaded = true;
  } catch (e) { console.warn('Stundensätze nicht geladen:', e); }
}

// Cost lines of one stored shift, with the employee's own rate like the app (getEffectivePersonnelRate)
function dashShiftCosts(date, isHoliday, s) {
  var von = (s.start_time || '').substring(0, 5);
  var bis = (s.end_time || '').substring(0, 5);
  if (!von || !bis || typeof calcSplitShiftCosts !== 'function') return [];
  var sp = von.split(':').map(Number), ep = bis.split(':').map(Number);
  if (sp.length !== 2 || ep.length !== 2 || isNaN(sp[0]) || isNaN(ep[0])) return [];
  var v = sp[0] * 60 + (sp[1] || 0);
  var b = ep[0] * 60 + (ep[1] || 0);
  if (b < v) b += 1440;
  if (b <= v) return [];
  var basePos = s.position_role || 'MA frei';
  var customRate = (s.user_id && typeof getEffectivePersonnelRate === 'function')
    ? getEffectivePersonnelRate(basePos, s.user_id, date) : undefined;
  // Not among the active app users (deactivated, or not loaded yet): the dashboard's own copy has the rates
  if (customRate === undefined && s.user_id) customRate = dashUserRate(_dashRateUsers[s.user_id], basePos, date);
  return calcSplitShiftCosts(basePos, date, !!isHoliday, v, b, parseInt(s.pause_mins) || 0, customRate);
}

// protocol_transports rows → { type, hours, driverUserId, driver } (the shape of the app's transports)
function dashTransportsFromRows(rows) {
  return (rows || []).map(function(t) {
    return { type: t.vehicle_type, driver: t.driver_name || '', hours: t.driver_hours == null ? null : Number(t.driver_hours),
      driverUserId: t.driver_user_id || '', cost: t.cost == null ? null : Number(t.cost), night: !!t.night };
  });
}

// Protocol total with the same formula as calcProtCosts in the app; transports = [{ type, hours, driverUserId, driver }]
// (rows without hours cost no driver, so totals of old protocols stay as they were)
function calcDashProtTotal(date, isHoliday, transports, shifts) {
  var total = 0;
  (transports || []).forEach(function(t) {
    total += (typeof calcTransportCost === 'function') ? calcTransportCost(t.type, date, t.cost, t.night) : 0;
    var drv = (typeof protDriverCost === 'function') ? protDriverCost(t, typeof appUsers !== 'undefined' ? appUsers : []) : null;
    if (drv) total += drv.amount;
  });
  (shifts || []).forEach(function(s) {
    dashShiftCosts(date, isHoliday, s).forEach(function(c) { total += c.hrs * c.rate; });
  });
  return isNaN(total) ? 0 : Math.round(total * 100) / 100;
}

// AL/PL typed in the edit modal → { id, fallback }. Unchanged name keeps the id; a changed name
// gets an id only on a unique exact (case-insensitive) match, else it stays free text.
function dashResolvePerson(typed, currentName, currentId, users) {
  var name = (typed || '').trim();
  if (!name) return { id: null, fallback: null };
  if (name === (currentName || '').trim()) return { id: currentId || null, fallback: name };
  var lower = name.toLowerCase();
  var hits = (users || []).filter(function(u) { return (u.full_name || '').trim().toLowerCase() === lower; });
  return { id: hits.length === 1 ? hits[0].id : null, fallback: name };
}

// Protokoll bearbeiten: personnel rows
// Editor row: { id?, userId, name, pos (AL/MA/Fahrer/Zenjob/…), fest, start, end, pause }

function dashShiftToRow(s) {
  var role = s.position_role || '';
  return {
    id: s.id,
    userId: s.user_id || '',
    name: (s.app_users && s.app_users.full_name) || s.temp_worker_name || ((typeof appUsers !== 'undefined' ? appUsers : []).find(function(u) { return u.id === s.user_id; }) || {}).full_name || '',
    pos: splitPosition(role).func,
    fest: / fest$/.test(role),
    type: splitPosition(role).type,
    legacy: splitPosition(role).legacy,
    start: (s.start_time || '').substring(0, 5),
    end: (s.end_time || '').substring(0, 5),
    pause: s.pause_mins || 0
  };
}

// Editor row → the writable shift fields (fest/frei via protBasePos like the Protokoll form)
function dashShiftRowToDb(row, users) {
  var userId = row.userId || null;
  var name = (row.name || '').trim();
  return {
    user_id: userId,
    temp_worker_name: userId ? null : (name || null),
    position_role: protBasePos({ pos: row.pos, isTemp: !userId, userId: userId, fest: row.fest, type: row.type, legacy: row.legacy }, users),
    start_time: row.start || null,
    end_time: row.end || null,
    pause_mins: parseInt(row.pause, 10) || 0
  };
}

// Diff of the stored shifts against the edited rows. Existing shifts are only ever updated in place
// (patch = changed fields), so status ('verbucht') and ids survive; ids missing from the rows are deleted.
function dashShiftChanges(oldShifts, editedRows, users) {
  var kept = {}, updates = [], inserts = [], deletes = [];
  (editedRows || []).forEach(function(row) {
    var old = row.id ? (oldShifts || []).find(function(s) { return s.id === row.id; }) : null;
    var next = dashShiftRowToDb(row, users);
    if (!old) { inserts.push(Object.assign(next, { status: 'offen' })); return; }
    kept[old.id] = true;
    var patch = {};
    var oldBase = splitPosition(old.position_role).func;
    if ((old.user_id || null) !== next.user_id || (old.temp_worker_name || null) !== next.temp_worker_name) {
      patch.user_id = next.user_id;
      patch.temp_worker_name = next.temp_worker_name;
    }
    // Same base position and person: keep the stored role as it is (fest/frei, legacy values)
    if (!(row.pos === oldBase && (old.user_id || null) === next.user_id) && old.position_role !== next.position_role) patch.position_role = next.position_role;
    if ((old.start_time || '').substring(0, 5) !== (next.start_time || '')) patch.start_time = next.start_time;
    if ((old.end_time || '').substring(0, 5) !== (next.end_time || '')) patch.end_time = next.end_time;
    if ((parseInt(old.pause_mins, 10) || 0) !== next.pause_mins) patch.pause_mins = next.pause_mins;
    // Hours that were already booked for someone else / for other times are open again for the accounting
    if (old.status && old.status !== 'offen' && ['user_id', 'start_time', 'end_time', 'pause_mins', 'position_role'].some(function(k) { return k in patch; })) patch.status = 'offen'; // same rule as the Protokoll
    if (Object.keys(patch).length) updates.push({ id: old.id, patch: patch });
  });
  (oldShifts || []).forEach(function(s) { if (!kept[s.id]) deletes.push(s.id); });
  return { updates: updates, inserts: inserts, deletes: deletes };
}

// Dashboard protocol row → archive entry for buildProtPdfDoc (one PDF builder for app and dashboard)
function dashProtToEntry(p, signature) {
  var entry = protRowToEntry(p);
  entry.signature = signature || null;
  return entry;
}

// Employee rates live in appUsers (protokoll.js); load them when the dashboard opens first
async function ensureRateUsers() {
  // dashRefreshRateUsers loads appUsers too: don't load it twice in a row
  if (!_dashRateUsersLoaded && typeof supabaseClient !== 'undefined') return dashRefreshRateUsers();
  if (typeof appUsers !== 'undefined' && appUsers.length === 0 && typeof fetchAppUsers === 'function') {
    try { await fetchAppUsers(); } catch (e) { console.warn('app_users für Stundensätze nicht geladen:', e); }
  }
}

var _recalcRunning = false; // the menu item has no button to disable → guard against a second tap
async function recalcAllProtocolCosts() {
  if (_recalcRunning) return;
  _recalcRunning = true;
  try { await recalcAllProtocolCostsRun(); } finally { _recalcRunning = false; }
}

async function recalcAllProtocolCostsRun() {
  if (!dashboardProtocols || dashboardProtocols.length === 0) {
    if (typeof showToast === 'function') showToast('Keine Protokolle geladen.', 'danger');
    return;
  }
  const btn = document.getElementById('btn-recalc-costs');
  if (btn) { btn.disabled = true; btn.textContent = '↻ Berechne...'; }

  let updated = 0, errors = 0;

  await ensureRateUsers();
  for (const p of dashboardProtocols) {
    const rounded = calcDashProtTotal(p.date, p.is_holiday,
      dashTransportsFromRows(p.protocol_transports), p.shifts || []);

    try {
      const { data: upd, error } = await supabaseClient
        .from('protocols')
        .update({ total_cost: rounded })
        .eq('id', p.id)
        .select('id');
      if (error) throw error;
      // RLS answers with 0 rows instead of an error
      if (!upd || upd.length === 0) throw new Error('Update abgelehnt (keine Berechtigung)');
      p.total_cost = rounded;
      updated++;
    } catch (e) {
      console.error('recalc error for', p.id, e);
      errors++;
    }
  }

  if (btn) { btn.disabled = false; btn.textContent = '↻ Kosten neu berechnen'; }
  const msg = `${updated} Protokoll${updated !== 1 ? 'e' : ''} aktualisiert` + (errors ? `, ${errors} Fehler` : '');
  if (typeof showToast === 'function') showToast(msg, errors ? 'danger' : 'success');
  await refreshDashboard(); // a refresh still running (realtime) is queued to load once more, never run twice at once
}

// Protocol details & export

// Zenjob/Rockit ratings are stored per protocol by worker name (shift_id is never set)
function ratingForShift(p, s) {
  const key = ratingKeyForShift(s);
  if (!key) return null;
  return (p.worker_ratings || []).find(r => (r.temp_worker_name || '').trim().toLowerCase() === key) || null;
}

function isAgencyShift(s) {
  return /^(Zenjob|Rockit)/.test(s.position_role || '');
}

function openDashDetail(id) {
  const p = dashboardProtocols.find(x => x.id === id);
  if (!p) return;
  _editProtId = id;

  const modal = document.getElementById('dash-detail-modal');
  if (!modal) return;

  const hist = document.getElementById('det-history');
  if (hist) hist.innerHTML = (p.changed_after_mail_at ? '<div class="ui-pill ui-pill-warn" style="margin-bottom:8px;">nach Versand geändert, zuletzt ' +
      escapeHtml(new Date(p.changed_after_mail_at).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })) + '</div>' : '') +
    '<button type="button" class="ui-btn dash-small-btn" onclick="dashLoadHistory(\'' + escapeHtml(id) + '\')">Verlauf anzeigen</button>';

  // Header
  document.getElementById('det-title').textContent = p.projects ? p.projects.name : 'Protokoll';
  const holidayBadge = p.is_holiday
    ? ' <span style="display:inline-block;font-size:11px;background:#f59e0b;color:#fff;padding:2px 7px;border-radius:10px;vertical-align:middle;margin-left:6px;">Feiertag</span>'
    : '';
  document.getElementById('det-subtitle').innerHTML =
    escapeHtml(new Date(p.date).toLocaleDateString('de-DE')) + ' · ' + escapeHtml(p.action) + holidayBadge;

  // Meta grid
  const alName = p.al ? p.al.full_name : (p.al_name_fallback || '—');
  const plName = p.pl ? p.pl.full_name : (p.pl_name_fallback || '—');
  document.getElementById('det-meta').innerHTML = `
    <div>
      <div class="stat-label">Ort</div>
      <div style="font-weight:600;">${escapeHtml(p.location || p.projects?.location || '—')}</div>
    </div>
    <div>
      <div class="stat-label">Leitung (AL)</div>
      <div style="font-weight:600;">${escapeHtml(alName)}</div>
    </div>
    <div>
      <div class="stat-label">Projektleiter (PL)</div>
      <div style="font-weight:600;">${escapeHtml(plName)}</div>
    </div>${dashEditedHtml(p)}${p.job_no ? `
    <div>
      <div class="stat-label">Projektnummer</div>
      <div style="font-weight:600;">${escapeHtml(p.job_no)}</div>
    </div>` : ''}
    <div class="cost-only">
      <div class="stat-label">Gesamtkosten (Schätzung)</div>
      <div style="font-weight:600; color:var(--accent);">${escapeHtml((p.total_cost || 0).toLocaleString('de-DE', { minimumFractionDigits: 2 }))} €</div>
    </div>
    <div>
      <div class="stat-label">Mail an PL</div>
      ${p.mailed_at
        ? `<div style="font-weight:600;">📧 ${escapeHtml(new Date(p.mailed_at).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }))}</div>`
        : '<div style="color:var(--text3);">noch nicht gemailt</div>'}
    </div>
    <div>
      <div class="stat-label">Interne ID</div>
      <div style="font-family:monospace; font-size:11px; opacity:0.6;">${escapeHtml(p.id.substring(0,8))}</div>
    </div>
  `;

  // Transports
  const transports = p.protocol_transports || [];
  let transHtml = '';
  if (transports.length === 0) {
    transHtml = '<div style="font-size:13px; color:var(--text3); padding:8px 0;">Keine Transportdaten erfasst</div>';
  } else {
    transHtml = '<table class="compact-table"><thead><tr><th>Fahrzeug</th><th>Fahrer</th><th>Pünktlichkeit</th><th>Verspätung</th></tr></thead><tbody>';
    transports.forEach(t => {
      const delay = t.delay_mins ? `${escapeHtml(String(t.delay_mins))} Min` : '—';
      const punctStyle = t.punctuality === 'verspätet'
        ? 'color:#ef4444;font-weight:600;'
        : 'color:#22c55e;font-weight:600;';
      transHtml += `<tr>
        <td>${escapeHtml(t.vehicle_type || '—')}</td>
        <td>${escapeHtml(t.driver_name || '—')}${t.driver_hours > 0 ? ' · ' + escapeHtml(String(Number(t.driver_hours)).replace('.', ',')) + ' h' : ''}</td>
        <td style="${punctStyle}">${escapeHtml(t.punctuality || '—')}</td>
        <td>${delay}</td>
      </tr>`;
    });
    transHtml += '</tbody></table>';
  }
  document.getElementById('det-transports').innerHTML = transHtml;

  // Equipment / Gewerke
  const GEWERKE_LABELS = { mobiliar: 'Mobiliar', stoffe: 'Stoffe & Hussen', floristik: 'Floristik', tischlerei: 'Tischlerei', logistik: 'Logistik' };
  const STATUS_COLORS = { okay: '#22c55e', unsauber: '#f59e0b', beschädigt: '#ef4444', unvollständig: '#f97316' };
  const equipments = p.protocol_equipments || [];
  let equipHtml = '';
  if (equipments.length === 0) {
    equipHtml = '<div style="font-size:13px; color:var(--text3); padding:8px 0;">Keine Gewerke-Daten erfasst</div>';
  } else {
    equipHtml = '<div style="display:flex; flex-direction:column; gap:8px;">';
    equipments.forEach(eq => {
      const label = GEWERKE_LABELS[eq.category_id] || eq.category_id;
      const color = STATUS_COLORS[eq.status] || '#888'; // color comes from safe lookup dict
      let extra = '';
      if (eq.category_id === 'stoffe' && (eq.hussen_delivered != null || eq.hussen_returned != null)) {
        extra = `<div style="font-size:11px; color:var(--text3); margin-top:3px;">Estrel-Hussen: geliefert ${escapeHtml(String(eq.hussen_delivered ?? '—'))} / zurück ${escapeHtml(String(eq.hussen_returned ?? '—'))}</div>`;
      }
      const note = eq.note ? `<div style="font-size:12px; color:var(--text2); margin-top:2px;">${escapeHtml(eq.note)}</div>` : '';
      equipHtml += `<div style="display:flex; align-items:flex-start; gap:12px; padding:10px 12px; background:var(--bg2); border-radius:10px;">
        <div style="flex:1;">
          <div style="font-weight:600; font-size:13px;">${escapeHtml(label)}</div>
          ${note}${extra}
        </div>
        <span style="display:inline-block; padding:3px 10px; border-radius:20px; font-size:11px; font-weight:700; background:${color}20; color:${color}; border:1px solid ${color}40; white-space:nowrap;">${escapeHtml(eq.status || 'okay')}</span>
      </div>`;
    });
    equipHtml += '</div>';
  }
  document.getElementById('det-equipment').innerHTML = equipHtml;

  // Shifts / Personnel (fixed Netto)
  let shiftsHtml = '<table class="compact-table"><thead><tr><th>Person / Rolle</th><th>Zeit</th><th>Netto</th></tr></thead><tbody>';
  if (p.shifts && p.shifts.length > 0) {
    p.shifts.forEach(s => {
      const name = s.temp_worker_name || (s.app_users ? s.app_users.full_name : 'Mitarbeiter');
      const role = s.position_role || 'Personal';
      const von = (s.start_time || '').substring(0, 5);
      const bis = (s.end_time || '').substring(0, 5);

      let netStr = '—';
      if (von && bis) {
        const [sh, sm] = von.split(':').map(Number);
        const [eh, em] = bis.split(':').map(Number);
        if (!isNaN(sh) && !isNaN(eh)) {
          let startMins = sh * 60 + sm;
          let endMins = eh * 60 + em;
          if (endMins < startMins) endMins += 1440;
          const netMins = endMins - startMins - (s.pause_mins || 0);
          if (netMins > 0) {
            const effectiveMins = BUCHHALTUNG_MIN_HOURS_ENABLED ? Math.max(BUCHHALTUNG_MIN_HOURS * 60, netMins) : netMins;
            const h = Math.floor(effectiveMins / 60);
            const m = effectiveMins % 60;
            netStr = m > 0 ? `${h}h ${m}m` : `${h}h`;
          }
        }
      }

      let ratingHtml = '';
      const staff = !isAgencyShift(s) && s.user_id ? (p.staff_ratings || []).filter(r => r.user_id === s.user_id) : [];
      if (staff.length) ratingHtml = staff.map(r => '<div style="font-size:11px; font-weight:600;" title="Nur intern sichtbar">' +
        ({ star: '⭐ Senior-Hand-Potenzial', up: '👍 gut', down: '👎 schlecht' }[r.rating] || '') + (r.comment ? ': ' + escapeHtml(r.comment) : '') + '</div>').join('');
      if (isAgencyShift(s)) {
        const r = ratingForShift(p, s);
        ratingHtml = !r
          ? '<div style="font-size:11px; color:var(--text3);">keine Bewertung</div>'
          : '<div style="font-size:11px; font-weight:600; color:' + (r.rating === 'up' ? '#22c55e' : '#ef4444') + ';">'
            + (r.rating === 'up' ? '👍 gut' : '👎 schlecht') + (r.is_star ? ' ⭐' : '') + '</div>';
      }

      const att = dashAttendanceOf(p, s);
      if (att) ratingHtml = '<span class="ui-pill ui-pill-warn" style="margin-top:2px;">' + escapeHtml(DASH_ATT_LABELS[att] || att) + '</span>' + ratingHtml;
      shiftsHtml += `<tr>
        <td><div style="font-weight:600;">${escapeHtml(name)}</div><div style="font-size:10px; opacity:0.6;">${escapeHtml(role)}</div>${ratingHtml}</td>
        <td>${escapeHtml(von)} – ${escapeHtml(bis)}</td>
        <td style="font-weight:600; color:var(--accent);">${escapeHtml(netStr)}</td>
      </tr>`;
    });
  }
  // People who did not work have no shift: listed with their status, without hours
  dashAbsentRows(p).forEach(function(a) {
    shiftsHtml += '<tr><td><div style="font-weight:600;">' + escapeHtml(a.name) + '</div><span class="ui-pill ui-pill-danger" style="margin-top:2px;">' +
      escapeHtml(DASH_ATT_LABELS[a.status] || a.status) + '</span></td><td>—</td><td>—</td></tr>';
  });
  if (!(p.shifts || []).length && !dashAbsentRows(p).length) {
    shiftsHtml += '<tr><td colspan="3">Keine Personal-Daten vorhanden</td></tr>';
  }
  shiftsHtml += '</tbody></table>';
  document.getElementById('det-shifts').innerHTML = shiftsHtml;

  // Nebenkalkulation (itemisiert)
  (function() {
    var rows = [];
    var logTotal = 0, persTotal = 0;

    // Transport costs
    (p.protocol_transports || []).forEach(function(t) {
      var r = (typeof calcTransportCost !== 'undefined') ? calcTransportCost(t.vehicle_type, p.date, t.cost, t.night) : 0;
      var label = escapeHtml(t.vehicle_type || '—') + (t.night ? ' (Nacht)' : '');
      if (t.vehicle_type === 'Spedition' && t.cost == null) {
        rows.push({ section: 'transport', label: label, detail: escapeHtml(t.driver_name || '') + ' (siehe Rechnung)', cost: 0 });
      } else if (r > 0) {
        logTotal += r;
        rows.push({ section: 'transport', label: label, detail: escapeHtml(t.driver_name || ''), cost: r });
      }
      var drv = (typeof protDriverCost === 'function') ? protDriverCost(dashTransportsFromRows([t])[0], typeof appUsers !== 'undefined' ? appUsers : []) : null;
      if (drv) {
        logTotal += drv.amount;
        rows.push({ section: 'transport', label: 'Fahrer ' + escapeHtml(t.driver_name || ''), detail: drv.hrs.toFixed(2) + 'h × ' + drv.rate.toFixed(2) + ' €', cost: drv.amount });
      }
    });

    // Personnel costs
    (p.shifts || []).forEach(function(s) {
      var name = s.temp_worker_name || (s.app_users ? s.app_users.full_name : 'Mitarbeiter');
      dashShiftCosts(p.date, p.is_holiday, s).forEach(function(c) {
        var sub = c.hrs * c.rate;
        persTotal += sub;
        rows.push({ section: 'personal', label: escapeHtml(name), detail: escapeHtml(c.desc), hrs: c.hrs, rate: c.rate, cost: sub });
      });
    });

    var grandTotal = logTotal + persTotal;

    if (rows.length === 0) {
      document.getElementById('det-nebenkalkulation').innerHTML =
        '<div style="font-size:13px; color:var(--text3); padding:8px 0;">Keine Kostendaten verfügbar</div>';
      return;
    }

    var html = '<table class="compact-table"><thead><tr><th>Position</th><th>Detail</th><th style="text-align:right;">Kosten</th></tr></thead><tbody>';

    var lastSection = null;
    rows.forEach(function(row) {
      if (row.section !== lastSection) {
        var sectionLabel = row.section === 'transport' ? '🚚 Logistik / Transport' : '👤 Personal';
        html += '<tr><td colspan="3" style="padding:6px 8px; font-size:11px; font-weight:700; text-transform:uppercase; color:var(--text3); background:var(--bg2);">' + sectionLabel + '</td></tr>';
        lastSection = row.section;
      }
      if (row.section === 'transport') {
        html += '<tr><td style="font-weight:600;">' + row.label + '</td><td style="color:var(--text2); font-size:12px;">' + row.detail + '</td><td style="text-align:right; font-weight:600; color:var(--accent);">' + row.cost.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €</td></tr>';
      } else {
        html += '<tr><td style="font-weight:600;">' + row.label + '<div style="font-size:10px; opacity:0.6;">' + row.detail + '</div></td>'
          + '<td style="font-size:12px; color:var(--text2);">' + row.hrs.toFixed(2) + 'h × ' + row.rate.toFixed(2) + ' €</td>'
          + '<td style="text-align:right; font-weight:600; color:var(--accent);">' + row.cost.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €</td></tr>';
      }
    });

    // Subtotals + grand total
    html += '<tr><td colspan="3" style="padding:0;"></td></tr>';
    if (logTotal > 0) {
      html += '<tr style="background:var(--bg2);"><td colspan="2" style="font-size:12px; color:var(--text2);">Logistik gesamt</td><td style="text-align:right; font-size:12px; color:var(--text2);">' + logTotal.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €</td></tr>';
    }
    if (persTotal > 0) {
      html += '<tr style="background:var(--bg2);"><td colspan="2" style="font-size:12px; color:var(--text2);">Personal gesamt</td><td style="text-align:right; font-size:12px; color:var(--text2);">' + persTotal.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €</td></tr>';
    }
    html += '<tr style="border-top:2px solid var(--accent);"><td colspan="2" style="font-weight:700;">Gesamtkosten (geschätzt)</td><td style="text-align:right; font-weight:700; font-size:15px; color:var(--accent);">' + grandTotal.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €</td></tr>';
    html += '</tbody></table>';

    document.getElementById('det-nebenkalkulation').innerHTML = html;
  })();

  // Notes
  document.getElementById('det-notes').innerHTML = `
    <div style="margin-bottom:12px;"><strong>Mängel / Schäden:</strong><br/>${safeNote(p.notes_damages)}</div>
    <div style="margin-bottom:12px;"><strong>Besondere Vorkommnisse:</strong><br/>${safeNote(p.notes_incidents)}</div>
    <div><strong>Feedback Location:</strong><br/>${safeNote(p.notes_feedback)}</div>
    ${(p.photos || []).length ? '<div style="margin-top:12px;"><strong>Fotos:</strong><div class="prot-photos" id="det-photos" style="margin-top:6px;"></div></div>' : ''}
  `;
  dashPaintPhotos(p);

  modal.classList.add('open');
}

// Protocol photos (private bucket protocol-photos): signed links, a tap opens the full picture
async function dashPaintPhotos(p) {
  const list = (p && p.photos) || [], box = document.getElementById('det-photos');
  if (!list.length || !box) return;
  let urls = [];
  try {
    const s = await supabaseClient.storage.from('protocol-photos').createSignedUrls(list, 3600);
    urls = (s.data || []).map(d => d && d.signedUrl);
  } catch (e) { console.warn('Fotos laden:', e); }
  if (_editProtId !== p.id) return; // another protocol was opened meanwhile
  box.innerHTML = list.map((path, i) => urls[i]
    ? `<div class="prot-photo"><a href="${escapeHtml(urls[i])}" target="_blank" rel="noopener"><img src="${escapeHtml(urls[i])}" alt="Foto ${i + 1}" loading="lazy"></a></div>`
    : '<div class="prot-photo"><span class="ui-sub">nicht geladen</span></div>').join('');
}

function closeDashDetail() {
  const modal = document.getElementById('dash-detail-modal');
  if (modal) modal.classList.remove('open');
}

// Protocol edit

var _editProtId = null;
var _editProtTransports = [];
var _editProtShifts = []; // editor rows, see dashShiftToRow

var _PE_CATEGORIES = [
  { id: 'mobiliar',  label: 'Mobiliar' },
  { id: 'stoffe',    label: 'Stoffe & Hussen' },
  { id: 'floristik', label: 'Floristik' },
  { id: 'tischlerei',label: 'Tischlerei' },
  { id: 'logistik',  label: 'Lager / Logistik' }
];

var _PE_ACTIONS = ['Aufbau', 'Teilaufbau', 'Umbau', 'Teilabbau', 'Abbau'];
var _PE_POSITIONS = ['AL', 'MA', 'Fahrer', 'Zenjob', 'Rockit'];

// Aktion as a segmented control (like the Protokoll form); the hidden #pe-action is the data source.
// A stored action outside the list (older protocols) stays selectable.
function renderDashPeActionSeg() {
  var inp = document.getElementById('pe-action'), seg = document.getElementById('pe-action-seg');
  if (!inp || !seg) return;
  var cur = inp.value;
  var acts = (cur && _PE_ACTIONS.indexOf(cur) === -1) ? _PE_ACTIONS.concat([cur]) : _PE_ACTIONS;
  seg.innerHTML = acts.map(function(a) {
    return '<button type="button" class="' + (a === cur ? 'active' : '') + '" onclick="setDashPeAction(' + uiArg(a) + ')">' + escapeHtml(a) + '</button>';
  }).join('');
}

function setDashPeAction(v) {
  document.getElementById('pe-action').value = v;
  renderDashPeActionSeg();
}

// Anwesenheit (protocol_attendance) of a shift's person: by user id, else by the free-text name
function dashAttKey(userId, name) { return userId || ('n:' + String(name || '').trim().toLowerCase()); }
function dashAttendanceOf(p, s) {
  var k = dashAttKey(s.user_id, s.temp_worker_name);
  var a = (p.protocol_attendance || []).find(function(x) { return dashAttKey(x.user_id, x.temp_worker_name) === k; });
  return a ? a.status : null;
}
// Attendance rows without a shift (krank, abgesagt, nicht erschienen) → [{name, status}]
function dashAbsentRows(p) {
  var have = {};
  (p.shifts || []).forEach(function(s) { have[dashAttKey(s.user_id, s.temp_worker_name)] = true; });
  return (p.protocol_attendance || []).filter(function(a) { return !have[dashAttKey(a.user_id, a.temp_worker_name)]; }).map(function(a) {
    var u = a.user_id && typeof appUsers !== 'undefined' ? (appUsers || []).find(function(x) { return x.id === a.user_id; }) : null;
    return { name: (u && u.full_name) || a.temp_worker_name || 'Ohne Name', status: a.status };
  });
}

// Verlauf (protocol_changes, migration 20261211): who changed what, when, old → new
var DASH_CHANGE_FIELDS = { start_time: 'Start', end_time: 'Ende', pause_mins: 'Pause', position_role: 'Rolle', user_id: 'Person',
  temp_worker_name: 'Name', shift_date: 'Datum', date: 'Datum', action: 'Aktion', total_cost: 'Kosten', is_holiday: 'Feiertag',
  notes_damages: 'Mängel', notes_incidents: 'Vorkommnisse', notes_feedback: 'Feedback', job_no: 'Projektnummer', project_id: 'Projekt',
  al_id: 'AL', pl_id: 'PL', al_name_fallback: 'AL', pl_name_fallback: 'PL', side_of: 'Zusatz zu', shortages: 'Fehlmengen', photos: 'Fotos',
  vehicle_type: 'Fahrzeug', driver_name: 'Fahrer', driver_user_id: 'Fahrer', punctuality: 'Pünktlichkeit', delay_mins: 'Verspätung',
  driver_hours: 'Fahrerstunden', cost: 'Kosten', night: 'Nachtfahrt', category_id: 'Bereich', note: 'Notiz',
  hussen_delivered: 'Hussen geliefert', hussen_returned: 'Hussen zurück', ort: 'Ort' };
var DASH_ATT_LABELS = { verspaetet: 'verspätet', abgesagt: 'kurzfristig abgesagt', krank: 'krank', nicht_erschienen: 'nicht erschienen' };

function dashChangeVal(k, v, users) {
  if (v === null || v === undefined || v === '') return '—';
  if ((k === 'user_id' || k === 'al_id' || k === 'pl_id' || k === 'driver_user_id') && users) {
    var u = users.find(function(x) { return x.id === v; });
    return u ? u.full_name : 'jemand anderes';
  }
  if (k === 'start_time' || k === 'end_time') return String(v).substring(0, 5);
  if (k === 'pause_mins' || k === 'delay_mins') return v + ' min';
  if (k === 'status') return DASH_ATT_LABELS[v] || v;
  if (typeof v === 'boolean') return v ? 'ja' : 'nein';
  if (typeof v === 'object') return Array.isArray(v) ? v.length + ' Einträge' : 'geändert';
  var s = String(v);
  return s.length > 60 ? s.slice(0, 57) + '…' : s;
}

// Who a row is about: person of a shift / Anwesenheit, vehicle, equipment area
function dashChangeSubject(c, users) {
  if (c.subject) return c.subject; // set by the server (person name, vehicle, area)
  var r = Object.assign({}, c.old_values || {}, c.new_values || {});
  if (c.table_name === 'shifts' || c.table_name === 'protocol_attendance') return r.user_id ? dashChangeVal('user_id', r.user_id, users) : (r.temp_worker_name || 'Person');
  if (c.table_name === 'protocol_transports') return r.vehicle_type || 'Fahrzeug';
  if (c.table_name === 'protocol_equipments') return r.category_id || 'Equipment';
  return '';
}

// Lines for the Verlauf, newest first. A delete and an insert with the same content by the same person within two minutes
// is the protocol form rewriting its vehicles/equipment, not a change, and is left out.
function dashChangeLines(changes, users) {
  var list = (changes || []).slice().sort(function(a, b) { return String(b.changed_at).localeCompare(String(a.changed_at)); });
  var same = function(a, b) { return JSON.stringify(a || {}) === JSON.stringify(b || {}); };
  var dropped = {};
  list.forEach(function(d, i) {
    if (d.action !== 'delete' || dropped[i]) return;
    var j = list.findIndex(function(x, k) {
      return !dropped[k] && k !== i && x.action === 'insert' && x.table_name === d.table_name && x.changed_by === d.changed_by &&
        Math.abs(new Date(x.changed_at) - new Date(d.changed_at)) < 120000 && same(x.new_values, d.old_values);
    });
    if (j !== -1) { dropped[i] = true; dropped[j] = true; }
  });
  return list.filter(function(_, i) { return !dropped[i]; }).map(function(c) {
    var who = c.changed_by && users ? (users.find(function(u) { return u.id === c.changed_by; }) || {}).full_name : null;
    var subj = dashChangeSubject(c, users), text;
    var what = { shifts: 'Schicht', protocol_attendance: 'Anwesenheit', protocol_transports: 'Fahrzeug', protocol_equipments: 'Equipment', protocols: 'Protokoll' }[c.table_name] || c.table_name;
    if (c.action === 'insert') text = what + ' hinzugefügt' + (subj ? ': ' + subj : '') + (c.table_name === 'protocol_attendance' ? ' (' + dashChangeVal('status', (c.new_values || {}).status) + ')' : '');
    else if (c.action === 'delete') text = what + ' entfernt' + (subj ? ': ' + subj : '');
    else text = (subj ? subj + ': ' : '') + Object.keys(c.new_values || {}).map(function(k) {
      return (DASH_CHANGE_FIELDS[k] || (k === 'status' ? 'Anwesenheit' : k)) + ' ' + dashChangeVal(k, (c.old_values || {})[k], users) + ' → ' + dashChangeVal(k, c.new_values[k], users);
    }).join(', ');
    return { at: c.changed_at, who: who || 'Unbekannt', text: text };
  });
}

async function dashLoadHistory(protId) {
  var box = document.getElementById('det-history');
  if (!box) return;
  box.innerHTML = '<div class="ui-sub">Lädt…</div>';
  var r = await supabaseClient.from('protocol_changes').select('table_name, subject, action, old_values, new_values, changed_by, changed_at')
    .eq('protocol_id', protId).order('changed_at', { ascending: false }).limit(300);
  if (_editProtId !== protId) return;
  if (r.error) { box.innerHTML = '<div class="ui-sub">Verlauf ist noch nicht verfügbar.</div>'; return; }
  var lines = dashChangeLines(r.data, typeof appUsers !== 'undefined' ? appUsers : []);
  box.innerHTML = lines.length ? '<div class="dash-history">' + lines.map(function(l) {
    return '<div class="ui-row"><div class="ui-row-main"><div class="ui-row-title">' + escapeHtml(l.text) + '</div><div class="ui-sub">' +
      escapeHtml(l.who + ' · ' + new Date(l.at).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })) + '</div></div></div>';
  }).join('') + '</div>' : '<div class="ui-sub">Seit dem ersten Speichern nicht geändert.</div>';
}

// "Zuletzt bearbeitet von … am …" (protocols.edited_by / edited_at, set by the database on every change by a person)
function dashEditedHtml(p) {
  if (!p || !p.edited_at) return '';
  var u = p.edited_by && typeof appUsers !== 'undefined' ? (appUsers || []).find(function(x) { return x.id === p.edited_by; }) : null;
  var when = new Date(p.edited_at).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return '<div><div class="stat-label">Zuletzt bearbeitet</div><div style="font-weight:600;">' + escapeHtml((u ? u.full_name + ', ' : '') + when) + '</div></div>';
}

function openDashProtEdit() {
  const p = dashboardProtocols.find(x => x.id === _editProtId);
  if (!p) return;

  document.getElementById('pe-date').value    = p.date || '';
  document.getElementById('pe-action').value  = p.action || 'Aufbau';
  renderDashPeActionSeg();
  document.getElementById('pe-holiday').checked = !!p.is_holiday;
  // AL/PL: picking a name from the list resolves to the user id on save (dashResolvePerson); free text stays a name
  document.getElementById('pe-al-wrap').innerHTML = uiComboHtml('pe-al', p.al ? p.al.full_name : (p.al_name_fallback || ''), 'Name wählen oder eingeben', '', '');
  document.getElementById('pe-pl-wrap').innerHTML = uiComboHtml('pe-pl', p.pl ? p.pl.full_name : (p.pl_name_fallback || ''), 'Name wählen oder eingeben', '', '');
  if (document.getElementById('pe-job')) document.getElementById('pe-job').value = p.job_no || '';
  document.getElementById('pe-side-on').checked = !!p.side_of;
  document.getElementById('pe-damages').value  = p.notes_damages || '';
  document.getElementById('pe-incidents').value = p.notes_incidents || '';
  document.getElementById('pe-feedback').value  = p.notes_feedback || '';

  _editProtTransports = (p.protocol_transports || []).map(t => ({
    type: t.vehicle_type || 'Sprinter',
    driver: t.driver_name || '',
    driverUserId: t.driver_user_id || '',
    hours: t.driver_hours == null ? null : Number(t.driver_hours),
    punctuality: t.punctuality || 'pünktlich',
    delay: t.delay_mins || '',
    cost: t.cost == null ? null : Number(t.cost),
    night: !!t.night
  }));
  _editProtShifts = (p.shifts || []).map(dashShiftToRow);

  ensureRateUsers(); // the name comboboxes list appUsers
  renderDashProtTransports();
  renderDashProtEquipment(p.protocol_equipments || []);
  renderDashPeShifts();
  renderDashPeSide();

  document.getElementById('dash-prot-edit-modal').classList.add('open');
}

// Zusatzauftrag switch in the edit sheet: main protocols are those of the same date that are no Zusatz themselves
// (same rule as the protocol form); a protocol that already has Zusatz of its own cannot become one.
function renderDashPeSide() {
  const p = dashboardProtocols.find(x => x.id === _editProtId);
  if (!p) return;
  const sw = document.getElementById('pe-side-on'), sel = document.getElementById('pe-side-of'), hint = document.getElementById('pe-side-hint');
  const date = document.getElementById('pe-date').value || p.date;
  const hasOwnZusatz = dashboardProtocols.some(function(x) { return x.side_of === p.id; });
  sw.disabled = hasOwnZusatz;
  if (hasOwnZusatz) sw.checked = false;
  const cands = dashboardProtocols.filter(function(x) { return x.id !== p.id && x.date === date && !x.side_of; });
  const keep = sel.value || p.side_of || '';
  sel.innerHTML = '<option value="">Hauptprotokoll wählen…</option>' + cands.map(function(x) {
    const name = (x.projects && x.projects.name) || 'Protokoll';
    return '<option value="' + x.id + '">' + escapeHtml(name + (x.job_no ? ' (' + x.job_no + ')' : '') + ' · ' + (x.action || '')) + '</option>';
  }).join('');
  sel.value = cands.some(function(x) { return x.id === keep; }) ? keep : '';
  const on = sw.checked;
  sel.hidden = !on;
  hint.hidden = !(hasOwnZusatz || (on && !cands.length));
  hint.textContent = hasOwnZusatz ? 'Zu diesem Protokoll gibt es selbst Zusatzaufträge, es kann keins werden.'
    : 'Kein Hauptprotokoll an diesem Datum gefunden.';
  document.getElementById('pe-sec-transports').hidden = on;
  document.getElementById('pe-sec-shifts').hidden = on;
}

function closeDashProtEdit() {
  document.getElementById('dash-prot-edit-modal').classList.remove('open');
}

function renderDashProtTransports() {
  var c = document.getElementById('pe-transports');
  if (!c) return;
  if (!_editProtTransports.length) {
    c.innerHTML = '<div class="ui-sub" style="margin-bottom:8px;">Kein Transport erfasst.</div>';
    return;
  }
  c.innerHTML = _editProtTransports.map(function(t, i) {
    var vehicles = protVehicleTypes();
    if (t.type && vehicles.indexOf(t.type) === -1) vehicles.push(t.type);
    var selOpts = vehicles.map(function(v) {
      return '<option value="' + escapeHtml(v) + '"' + (t.type === v ? ' selected' : '') + '>' + escapeHtml(v) + '</option>';
    }).join('');
    var delayField = t.punctuality === 'verspätet'
      ? '<label class="ui-field"><span>Verspätung (Min)</span><input type="number" inputmode="numeric" placeholder="Min" value="' + escapeHtml(t.delay || '') + '" oninput="_editProtTransports[' + i + '].delay=this.value"></label>'
      : '';
    return '<div class="ui-card">' +
      '<div class="stunden-grid">' +
        '<label class="ui-field"><span>Fahrzeug</span><select onchange="_editProtTransports[' + i + '].type=this.value;renderDashProtTransports()">' + selOpts + '</select></label>' +
        '<div class="ui-field"><span>Fahrer</span>' + uiComboHtml('pe-drv-' + i, t.driver || '', 'Name', 'onDashDriverName', i) + '</div>' +
      '</div>' +
      '<div class="stunden-grid">' +
        '<label class="ui-field"><span>Fahrerstunden</span><input type="number" step="0.5" min="0" inputmode="decimal" placeholder="Std" value="' + escapeHtml(t.hours == null ? '' : t.hours) + '" oninput="_editProtTransports[' + i + '].hours=this.value"></label>' +
        '<label class="ui-field"><span>Pünktlichkeit</span><select onchange="_editProtTransports[' + i + '].punctuality=this.value;renderDashProtTransports()">' +
          '<option value="pünktlich"' + (t.punctuality === 'pünktlich' ? ' selected' : '') + '>Pünktlich</option>' +
          '<option value="verspätet"' + (t.punctuality === 'verspätet' ? ' selected' : '') + '>Verspätet</option>' +
        '</select></label>' +
      '</div>' +
      delayField +
      (t.type === 'Spedition' ? '<label class="ui-field"><span>Kosten Spedition (€)</span><input type="number" step="0.01" min="0" inputmode="decimal" placeholder="laut Rechnung" value="' + escapeHtml(t.cost == null ? '' : t.cost) + '" oninput="_editProtTransports[' + i + '].cost=this.value"></label>' : '') +
      '<button type="button" class="ui-btn ui-btn-danger prot-remove" onclick="_editProtTransports.splice(' + i + ',1);renderDashProtTransports()">Transport entfernen</button>' +
    '</div>';
  }).join('');
}

// Driver picked from the combobox or typed: a registered user sets the user id (rate lookup), free text clears it
function onDashDriverName(idx, val) {
  var t = _editProtTransports[idx];
  if (!t) return;
  var typed = (val || '').trim();
  if (typed === (t.driver || '') && (t.driverUserId || !typed)) return; // untouched (keeps the id of duplicate names)
  var hits = (typeof appUsers !== 'undefined' ? appUsers : []).filter(function(u) { return (u.full_name || '').trim().toLowerCase() === typed.toLowerCase(); });
  t.driver = typed;
  t.driverUserId = hits.length === 1 ? hits[0].id : '';
}

function addDashProtTransport() {
  _editProtTransports.push({ type: 'Hängerzug', driver: '', driverUserId: '', hours: 5, punctuality: 'pünktlich', delay: '' });
  renderDashProtTransports();
}

// Personnel rows (edited in place, see dashShiftChanges)

function renderDashPeShifts() {
  var c = document.getElementById('pe-shifts');
  if (!c) return;
  if (!_editProtShifts.length) {
    c.innerHTML = '<div class="ui-sub" style="margin-bottom:8px;">Keine Personen erfasst.</div>';
    return;
  }
  c.innerHTML = _editProtShifts.map(function(r, i) {
    var positions = _PE_POSITIONS.indexOf(r.pos) === -1 && r.pos ? _PE_POSITIONS.concat([r.pos]) : _PE_POSITIONS;
    var opts = positions.map(function(o) {
      return '<option value="' + escapeHtml(o) + '"' + (r.pos === o ? ' selected' : '') + '>' + escapeHtml(o) + '</option>';
    }).join('');
    return '<div class="ui-card">' +
      '<div class="stunden-grid">' +
        '<div class="ui-field"><span>Name</span>' + uiComboHtml('pe-sh-' + i, r.name || '', 'Name wählen oder eingeben', 'onDashShiftName', i) + '</div>' +
        '<label class="ui-field"><span>Position</span><select onchange="updateDashPeShift(' + i + ',\'pos\',this.value)">' + opts + '</select></label>' +
      '</div>' +
      '<div class="prot-time-grid">' +
        '<label class="ui-field"><span>Start</span><input type="time" id="pe-sh-start-' + i + '" value="' + escapeHtml(r.start || '') + '" oninput="updateDashPeShift(' + i + ',\'start\',this.value)"></label>' +
        '<label class="ui-field"><span>Ende</span><input type="time" id="pe-sh-end-' + i + '" value="' + escapeHtml(r.end || '') + '" oninput="updateDashPeShift(' + i + ',\'end\',this.value)"></label>' +
        '<label class="ui-field"><span>Pause</span><input type="number" inputmode="numeric" id="pe-sh-pause-' + i + '" placeholder="Min" value="' + escapeHtml(r.pause || 0) + '" oninput="updateDashPeShift(' + i + ',\'pause\',this.value)" onchange="dashClampPause(' + i + ', this)"></label>' +
      '</div>' +
      '<div class="prot-pause-warn" id="pe-sh-pwarn-' + i + '"' + (typeof protShortBreaks === 'function' && protShortBreaks([r]).length ? '' : ' hidden') + '>' +
        (typeof protPauseHintText === 'function' ? escapeHtml(protPauseHintText(r).replace('beim Senden', 'beim Speichern')) : '') + '</div>' +
      '<button type="button" class="ui-btn ui-btn-danger prot-remove" onclick="removeDashPeShift(' + i + ')">Person entfernen</button>' +
    '</div>';
  }).join('');
}

// Name picked from the combobox or typed: a registered user sets the id (and fest/frei), free text becomes an Externe(r)
function onDashShiftName(idx, val) {
  var r = _editProtShifts[idx];
  if (!r) return;
  var typed = (val || '').trim();
  if (typed === (r.name || '')) return; // untouched (keeps the id of duplicate names)
  var hits = (typeof appUsers !== 'undefined' ? appUsers : []).filter(function(u) { return (u.full_name || '').trim().toLowerCase() === typed.toLowerCase(); });
  r.name = typed;
  if (hits.length === 1) { r.userId = hits[0].id; r.fest = !!hits[0].is_fest; r.type = hits[0].employment_type || null; }
  else { r.userId = ''; r.fest = false; r.type = null; }
  r.legacy = false; // another person: their own type applies
}

function updateDashPeShift(idx, field, val) {
  var r = _editProtShifts[idx];
  if (!r) return;
  r[field] = val;
  if (field === 'pos') { r.legacy = false; r.type = null; } // another function: the person's current type applies
  if (field === 'pause') r.pauseTouched = true;
  // Changed times suggest the break from the new length (also for people already in the protocol: an old
  // 0-min break must not survive a correction from 10–14 to 10–18) until the break is typed by hand here
  if ((field === 'start' || field === 'end') && !r.pauseTouched && r.start && r.end) {
    var raw = (timeToMins(r.end) || 0) - (timeToMins(r.start) || 0);
    r.pause = autoPause(raw < 0 ? raw + 1440 : raw, typeof isMinorUser === 'function' && isMinorUser(r.userId));
    var el = document.getElementById('pe-sh-pause-' + idx);
    if (el) el.value = r.pause;
  }
  dashPePauseHint(idx);
}

// Same rule as the protocol form (protClampPause): the break can only be made longer, below the minimum it goes back to it
function dashClampPause(idx, el) {
  var r = _editProtShifts[idx];
  if (!r || typeof protPauseMin !== 'function') return;
  var min = protPauseMin(r);
  if ((parseInt(r.pause, 10) || 0) < min) {
    updateDashPeShift(idx, 'pause', String(min));
    if (el) el.value = min;
    if (typeof showToast === 'function') showToast('Pause mind. ' + min + ' min. Länger geht, kürzer nicht.', 'info');
  }
}

// Break under the legal minimum in the editor: same hint and rule as the protocol form (protokoll.js protShortBreaks)
function dashPePauseHint(idx) {
  var el = document.getElementById('pe-sh-pwarn-' + idx), r = _editProtShifts[idx];
  if (!el || !r || typeof protShortBreaks !== 'function') return;
  var short = protShortBreaks([r]).length > 0;
  el.hidden = !short;
  if (short) el.textContent = protPauseHintText(r).replace('beim Senden', 'beim Speichern');
}

// Rows this edit gives too little break: new people, or changed times / break. Old protocols that already had a
// short break can still be edited (notes, AL …) without being asked; only what is changed now needs a reason.
function dashPeNewShortBreaks(oldShifts, rows) {
  if (typeof protShortBreaks !== 'function') return [];
  var hhmm = function(t) { return (t || '').substring(0, 5); };
  return protShortBreaks((rows || []).filter(function(r) {
    var o = r.id ? (oldShifts || []).find(function(s) { return s.id === r.id; }) : null;
    return !o || hhmm(o.start_time) !== r.start || hhmm(o.end_time) !== r.end || (parseInt(o.pause_mins, 10) || 0) !== (parseInt(r.pause, 10) || 0);
  }));
}

function addDashPeShift() {
  _editProtShifts.push({ userId: '', name: '', pos: 'MA', fest: false, start: '', end: '', pause: 0 });
  renderDashPeShifts();
}

function removeDashPeShift(idx) {
  var r = _editProtShifts[idx];
  if (!r) return;
  if (!confirm('Person' + (r.name ? ' „' + r.name + '“' : '') + ' aus dem Protokoll entfernen?')) return;
  _editProtShifts.splice(idx, 1);
  renderDashPeShifts();
}

function renderDashProtEquipment(existing) {
  var c = document.getElementById('pe-equipment');
  if (!c) return;
  var existMap = {};
  existing.forEach(function(e) { existMap[e.category_id] = e; });

  c.innerHTML = _PE_CATEGORIES.map(function(cat) {
    var e = existMap[cat.id] || {};
    // Categories not stored with the protocol were switched off by the AL → keep them off
    var status = existMap[cat.id] ? (e.status || 'okay') : '';
    var note   = e.note   || '';
    var hDel   = e.hussen_delivered || '';
    var hRet   = e.hussen_returned  || '';
    var hussenHtml = cat.id === 'stoffe'
      ? '<div class="stunden-grid">' +
          '<label class="ui-field"><span>Hussen geliefert</span><input type="number" inputmode="numeric" id="pe-hd-' + cat.id + '" value="' + hDel + '"></label>' +
          '<label class="ui-field"><span>Hussen zurück</span><input type="number" inputmode="numeric" id="pe-hr-' + cat.id + '" value="' + hRet + '"></label>' +
        '</div>'
      : '';
    return '<div class="ui-card">' +
      '<label class="ui-field"><span>' + escapeHtml(cat.label) + '</span>' +
        '<select id="pe-st-' + cat.id + '">' +
          '<option value=""' + (status === '' ? ' selected' : '') + '>Ausgeblendet</option>' +
          ['okay','unsauber','beschädigt','unvollständig'].map(function(s) {
            return '<option value="' + s + '"' + (status === s ? ' selected' : '') + '>' + s.charAt(0).toUpperCase() + s.slice(1) + '</option>';
          }).join('') +
        '</select></label>' +
      '<label class="ui-field"><span>Notiz</span><input type="text" id="pe-nt-' + cat.id + '" value="' + escapeHtml(note) + '" placeholder="Notiz (optional)"></label>' +
      hussenHtml +
    '</div>';
  }).join('');
}

// Replace the child rows of a protocol: insert the new rows first, then delete the old ones by id.
// Every write must touch the expected number of rows (RLS answers with 0 rows instead of an error).
// prot[prop] follows what is really stored, so a retry after a failure deletes exactly what exists.
async function dashReplaceRows(table, prot, prop, newRows) {
  const oldRows = prot[prop] || [];
  let inserted = [];
  if (newRows.length) {
    const { data, error } = await supabaseClient.from(table).insert(newRows).select('id');
    if (error) throw error;
    if (!data || data.length !== newRows.length) throw new Error('Einfügen abgelehnt – keine Berechtigung (' + table + ')');
    inserted = newRows.map(function(r, k) { return Object.assign({}, r, { id: data[k].id }); });
    prot[prop] = oldRows.concat(inserted);
  }
  const ids = oldRows.map(function(r) { return r.id; }).filter(Boolean);
  if (ids.length) {
    const { data, error } = await supabaseClient.from(table).delete().in('id', ids).select('id');
    if (error) throw error;
    if (!data || data.length !== ids.length) throw new Error('Löschen abgelehnt – keine Berechtigung (' + table + ')');
  }
  prot[prop] = inserted;
}

// Editor transport → protocol_transports row. The delay field only exists for "verspätet": a value left there
// after switching back to "pünktlich" must not be stored.
function dashTransportToDb(protocolId, t) {
  return { protocol_id: protocolId, vehicle_type: t.type, driver_name: t.driver || null,
           punctuality: t.punctuality, delay_mins: t.punctuality === 'verspätet' && t.delay ? (parseInt(t.delay, 10) || 0) : 0,
           driver_hours: parseFloat(t.hours) >= 0 ? parseFloat(t.hours) : null, driver_user_id: t.driverUserId || null,
           cost: t.type === 'Spedition' && parseFloat(t.cost) >= 0 ? parseFloat(t.cost) : null, ...(t.night ? { night: true } : {}) };
}

// Did the transports (type, driver, driver hours – the cost-relevant parts) change against the stored rows?
function dashTransportsChanged(storedRows, edited) {
  const key = function(t) {
    const h = parseFloat(t.hours);
    const c = t.type === 'Spedition' ? parseFloat(t.cost) : NaN;
    return [t.type || '', (t.driver || '').trim(), t.driverUserId || '', h >= 0 ? h : '', c >= 0 ? c : ''].join('|');
  };
  const a = dashTransportsFromRows(storedRows).map(key), b = (edited || []).map(key);
  return a.length !== b.length || a.some(function(k, i) { return k !== b[i]; });
}

async function saveDashProtEdit() {
  const p = dashboardProtocols.find(x => x.id === _editProtId);
  if (!p) return;
  const saveBtn = document.getElementById('pe-save-btn');
  if (saveBtn && saveBtn.disabled) return;

  // Zusatzauftrag: no crew, no vehicles, no cost (their hours count in the main protocol)
  const sideOn = document.getElementById('pe-side-on').checked;
  const sideOf = sideOn ? document.getElementById('pe-side-of').value : '';
  if (sideOn && !sideOf) { showToast('Bitte das Hauptprotokoll auswählen, bei dem dieser Zusatzauftrag mitlief.', 'danger'); return; }
  if (sideOn && !p.side_of && ((p.shifts || []).length || (p.protocol_transports || []).length)
    && !confirm('Als Zusatzauftrag werden Personal (' + (p.shifts || []).length + ') und Transporte (' + (p.protocol_transports || []).length +
      ') dieses Protokolls gelöscht und die Kosten auf 0 gesetzt. Sie zählen im Hauptprotokoll. Fortfahren?')) return;
  if (sideOn) { _editProtShifts = []; _editProtTransports = []; }

  // A name typed but not yet committed (no blur before the tap) still counts
  _editProtShifts.forEach(function(r, i) { const el = document.getElementById('pe-sh-' + i); if (el) onDashShiftName(i, el.value); });
  _editProtTransports.forEach(function(t, i) { const el = document.getElementById('pe-drv-' + i); if (el) onDashDriverName(i, el.value); });
  if (_editProtShifts.some(function(r) { return !r.userId && !(r.name || '').trim(); })) {
    showToast('Bitte bei jeder Person einen Namen angeben.', 'danger');
    return;
  }

  // Too little break created by this edit → reason into "Besondere Vorkommnisse" (like the protocol form); asked once
  const incEl = document.getElementById('pe-incidents');
  const shortNow = dashPeNewShortBreaks(p.shifts || [], _editProtShifts);
  if (shortNow.length && incEl && (incEl.value || '').indexOf(PROT_SHORT_BREAK) === -1) {
    const why = prompt('Weniger Pause als gesetzlich vorgeschrieben (über 6 Std. mind. 30 min, über 9 Std. mind. 45 min):\n' + shortNow.join('\n') +
      '\n\nWarum war keine oder weniger Pause möglich? (Pflicht)', '');
    if (!why || !why.trim()) { showToast('Ohne Begründung wird nicht gespeichert. Oder trag die Pause ein.', 'danger'); return; }
    incEl.value = PROT_SHORT_BREAK + ' (' + shortNow.join(', ') + '): ' + why.trim() +
      (incEl.value.trim() && incEl.value.trim() !== 'nein' ? '\n' + incEl.value.trim() : '');
  }

  const alVal = document.getElementById('pe-al').value.trim();
  const plVal = document.getElementById('pe-pl').value.trim();
  const newDate = document.getElementById('pe-date').value || p.date;
  const isHoliday = document.getElementById('pe-holiday').checked;

  // A changed AL/PL name must not be hidden behind the old al_id/pl_id (the join wins in the display)
  await ensureRateUsers();
  const users = (typeof dashboardWorkers !== 'undefined' && dashboardWorkers.length) ? dashboardWorkers
    : (typeof appUsers !== 'undefined' ? appUsers : []);
  const al = dashResolvePerson(alVal, p.al ? p.al.full_name : (p.al_name_fallback || ''), p.al_id, users);
  const pl = dashResolvePerson(plVal, p.pl ? p.pl.full_name : (p.pl_name_fallback || ''), p.pl_id, users);
  const rateUsers = typeof appUsers !== 'undefined' ? appUsers : [];
  // p.shifts is kept in step with what is already written (see below), so a second Speichern after a partial failure continues cleanly
  const ch = dashShiftChanges(p.shifts || [], _editProtShifts, rateUsers);
  // Old totals must not drift with today's rates: recompute only if something that costs money changed
  const costChanged = newDate !== p.date || isHoliday !== !!p.is_holiday
    || dashTransportsChanged(p.protocol_transports, _editProtTransports)
    || ch.updates.length > 0 || ch.inserts.length > 0 || ch.deletes.length > 0;

  const protPayload = {
    date:            newDate,
    action:          document.getElementById('pe-action').value,
    is_holiday:      isHoliday,
    al_id:           al.id,
    pl_id:           pl.id,
    al_name_fallback: al.fallback,
    pl_name_fallback: pl.fallback,
    notes_damages:   document.getElementById('pe-damages').value.trim()   || null,
    notes_incidents: document.getElementById('pe-incidents').value.trim() || null,
    notes_feedback:  document.getElementById('pe-feedback').value.trim()  || null,
  };
  if (sideOn || p.side_of) protPayload.side_of = sideOn ? sideOf : null;
  const jobEl = document.getElementById('pe-job');
  if (jobEl) {
    if (!protJobNoValid(jobEl.value)) { showToast('Die Projektnummer sieht so aus: 26-0447 (oder mit Auftrag: 26-0447.01). Bitte korrigieren oder leer lassen.', 'danger'); return; }
    protPayload.job_no = protJobNo(jobEl.value) || null;
  }
  // Same formula as the app, from the edited transports and the edited personnel (not the stored ones)
  if (costChanged) protPayload.total_cost = calcDashProtTotal(newDate, isHoliday, _editProtTransports,
    _editProtShifts.map(function(r) { return dashShiftRowToDb(r, rateUsers); }));
  if (sideOn) protPayload.total_cost = 0;

  if (saveBtn) saveBtn.disabled = true;
  try {
    const { data: pRows, error: pErr } = await supabaseClient.from('protocols').update(protPayload).eq('id', _editProtId).select('id');
    if (pErr) throw pErr;
    // RLS answers with 0 rows instead of an error
    if (!pRows || pRows.length === 0) throw new Error('Update abgelehnt – keine Berechtigung (protocols)');

    // Shifts carry their own date (Buchhaltung) → follow a date change
    if (newDate && newDate !== p.date && (p.shifts || []).length) {
      const { data: sdRows, error: sdErr } = await supabaseClient.from('shifts').update({ shift_date: newDate }).eq('protocol_id', _editProtId).select('id');
      if (sdErr) throw sdErr;
      if (!sdRows || sdRows.length === 0) throw new Error('Update abgelehnt – keine Berechtigung (shifts)');
    }

    // Personnel: update existing shifts in place (status and ids survive), insert new rows, delete removed ones
    const stored = p.shifts || (p.shifts = []);
    for (const u of ch.updates) {
      const { data: uRows, error: uErr } = await supabaseClient.from('shifts').update(u.patch).eq('id', u.id).select('id');
      if (uErr) throw uErr;
      if (!uRows || uRows.length === 0) throw new Error('Update abgelehnt – keine Berechtigung (shifts)');
      Object.assign(stored.find(function(s) { return s.id === u.id; }) || {}, u.patch);
    }
    if (ch.inserts.length) {
      const ort = (p.projects && p.projects.location) || null;
      const rows = ch.inserts.map(function(r) { return Object.assign({ protocol_id: _editProtId, shift_date: newDate, ort: ort }, r); });
      const { data: iRows, error: iErr } = await supabaseClient.from('shifts').insert(rows).select('id');
      if (iErr) throw iErr;
      if (!iRows || iRows.length !== rows.length) throw new Error('Einfügen abgelehnt – keine Berechtigung (shifts)');
      // Remember the new ids right away: a second Speichern after a later failure must not insert (and pay) them again
      const fresh = _editProtShifts.filter(function(r) { return !(r.id && stored.some(function(s) { return s.id === r.id; })); });
      rows.forEach(function(row, k) {
        if (fresh[k]) fresh[k].id = iRows[k].id;
        stored.push(Object.assign({}, row, { id: iRows[k].id }));
      });
    }
    if (ch.deletes.length) {
      const { data: dRows, error: dErr } = await supabaseClient.from('shifts').delete().in('id', ch.deletes).select('id');
      if (dErr) throw dErr;
      if (!dRows || dRows.length !== ch.deletes.length) throw new Error('Löschen abgelehnt – keine Berechtigung (shifts)');
      p.shifts = stored.filter(function(s) { return ch.deletes.indexOf(s.id) === -1; });
    }

    // Transports: write the new rows first, then remove the old ones by id (a failure never leaves the protocol without them)
    const tInserts = _editProtTransports.map(function(t) { return dashTransportToDb(_editProtId, t); });
    await dashReplaceRows('protocol_transports', p, 'protocol_transports', tInserts);

    // Equipment: same order
    const eInserts = _PE_CATEGORIES.filter(function(cat) {
      return (document.getElementById('pe-st-' + cat.id) || {}).value !== '';
    }).map(function(cat) {
      return {
        protocol_id:      _editProtId,
        category_id:      cat.id,
        status:           (document.getElementById('pe-st-' + cat.id) || {}).value || 'okay',
        note:             (document.getElementById('pe-nt-' + cat.id) || {}).value.trim() || null,
        hussen_delivered: cat.id === 'stoffe' ? (parseInt((document.getElementById('pe-hd-stoffe') || {}).value) || null) : null,
        hussen_returned:  cat.id === 'stoffe' ? (parseInt((document.getElementById('pe-hr-stoffe') || {}).value) || null) : null,
      };
    });
    // Unique (protocol_id, category_id) forbids insert-before-delete: upsert per category, then drop removed ones
    let eRows = [];
    if (eInserts.length) {
      const { data, error } = await supabaseClient.from('protocol_equipments').upsert(eInserts, { onConflict: 'protocol_id,category_id' }).select('*');
      if (error) throw error;
      if (!data || data.length !== eInserts.length) throw new Error('Speichern abgelehnt – keine Berechtigung (protocol_equipments)');
      eRows = data;
    }
    const keepCats = eInserts.map(function(r) { return r.category_id; });
    const dropIds = (p.protocol_equipments || []).filter(function(r) { return keepCats.indexOf(r.category_id) === -1; })
      .map(function(r) { return r.id; }).filter(Boolean);
    if (dropIds.length) {
      const { data, error } = await supabaseClient.from('protocol_equipments').delete().in('id', dropIds).select('id');
      if (error) throw error;
      if (!data || data.length !== dropIds.length) throw new Error('Löschen abgelehnt – keine Berechtigung (protocol_equipments)');
    }
    p.protocol_equipments = eRows;

    showToast('✅ Protokoll gespeichert!');
    closeDashProtEdit();
    await refreshDashboard();
    // Re-open detail with updated data
    openDashDetail(_editProtId);
  } catch (err) {
    console.error('saveDashProtEdit error:', err);
    showToast('Fehler: ' + (err.message || 'Speichern fehlgeschlagen'), 'danger');
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
}

// PDF export from dashboard
// Same builder as the app (buildProtPdfDoc): holiday, date-based transport rates, employee rates,
// category labels and minimum hours all match the PDF the AL mails.
async function exportDashProtPDF(pId) {
  const p = dashboardProtocols.find(x => x.id === pId);
  if (!p) return;
  if (!(await needLib('jspdf'))) return;

  if (typeof showToast === 'function') showToast('Generiere Protokoll-PDF...');
  try {
    await ensureRateUsers();
    // The signature is only fetched here, so the dashboard list doesn't load every base64 image
    let signature = null;
    const { data: sigRow, error: sigErr } = await supabaseClient
      .from('protocols').select('signature_text').eq('id', pId).maybeSingle();
    if (sigErr) console.warn('Unterschrift nicht geladen:', sigErr);
    else if (sigRow) signature = sigRow.signature_text || null;

    const entry = dashProtToEntry(p, signature);
    buildProtPdfDoc(entry, { costs: canSeeCosts(currentUser), sideLabel: entry.sideOf ? dashSideLabel(entry.sideOf) : '' }).save(protPdfFileName(entry));
  } catch (err) {
    console.error('exportDashProtPDF error:', err);
    if (typeof showToast === 'function') showToast('PDF konnte nicht erstellt werden', 'danger');
  }
}

// Expose shift-edit functions globally (belt-and-suspenders for inline onclick handlers)
window.openShiftEdit = openShiftEdit;
window.openAddShift  = openAddShift;
window.closeShiftEditModal = closeShiftEditModal;
window.saveShiftEdit = saveShiftEdit;
window.deleteShiftFromModal = deleteShiftFromModal;

// Personal monthly PDF export

function populateDashboardMonthFilter(shifts) {
  const sel = document.getElementById('dash-month-filter');
  const btn = document.getElementById('dash-export-month-btn');
  if (!sel || !btn) return;

  const months = {};
  const cur = getBillingKeyForDate(new Date(), billingCutoff);
  if ((shifts || []).length) months[cur.key] = cur.label;
  (shifts || []).forEach(function(s) {
    const dStr = (s.protocols && s.protocols.date) || s.shift_date;
    if (!dStr) return;
    const dObj = new Date(dStr + 'T12:00:00');
    const m = getBillingKeyForDate(dObj, billingCutoff);
    months[m.key] = m.label;
  });

  const sortedKeys = Object.keys(months).sort().reverse();
  const keep = sel.value;
  sel.innerHTML = sortedKeys.map(function(k) { return '<option value="' + k + '">' + months[k] + '</option>'; }).join('');

  if (sortedKeys.length > 0) {
    sel.value = sortedKeys.indexOf(keep) !== -1 ? keep : cur.key;
    sel.style.display = '';
    btn.style.display = '';
  } else {
    sel.style.display = 'none';
    btn.style.display = 'none';
  }
}

async function exportDashboardMonthlyPDF() {
  try {
    await exportDashboardMonthlyPDFRun();
  } catch (err) {
    console.error('exportDashboardMonthlyPDF error:', err);
    showToast('PDF konnte nicht erstellt werden', 'danger');
  }
}

// One person's month as week buckets (the Stundenzettel of the dashboard): shifts with protocols(date, al/pl fallback,
// signature_text, projects(name, location)) and ort. → { monthW, mTot, mLab }; monthW empty when nothing falls in the month.
function dashBuildMonthWeeks(shifts, mKey, workerName) {
  // Group shifts into week buckets, keeping only the selected month
  const userWeeks = {};
  shifts.forEach(function(s) {
    const dStr = (s.protocols && s.protocols.date) || s.shift_date;
    if (!dStr) return;
    const dObj = new Date(dStr + 'T12:00:00');
    // Day-precise cutoff assignment: the shift's own date decides the billing
    // period, not the week it happens to sit in
    if (getBillingKeyForDate(dObj, billingCutoff).key !== mKey) return;
    const wStr = getWeekString(dObj);

    if (!userWeeks[wStr]) {
      userWeeks[wStr] = {
        name: workerName,
        abt: s.position_role || 'MA',
        weekStart: wStr,
        weekLabel: weekLabelFromVal(wStr),
        days: [],
        total: '0'
      };
      const mon = getMondayFromWeekVal(wStr);
      for (var i = 0; i < 7; i++) {
        const iterD = new Date(mon.getTime() + i * 86400000);
        userWeeks[wStr].days.push({
          day: DAYS[i],
          date: fmtDateFull(iterD),
          isoDate: iterD.getFullYear() + '-' + pad(iterD.getMonth() + 1) + '-' + pad(iterD.getDate()),
          shifts: []
        });
      }
    }

    const dayMatch = userWeeks[wStr].days.find(function(d) { return d.isoDate === dStr; });
    if (dayMatch) {
      const prot = s.protocols || {};
      const ortParts = prot.projects ? [prot.projects.location, prot.projects.name].filter(Boolean) : [];
      dayMatch.shifts.push({
        von: (s.start_time || '').substring(0, 5),
        bis: (s.end_time || '').substring(0, 5),
        pause: s.pause_mins ? String(s.pause_mins) : '0',
        ort: ortParts.length ? ortParts.join(', ') : (s.ort || ''),
        al: prot.al_name_fallback || prot.pl_name_fallback || '',
        dept: s.position_role || 'MA',
        sig: prot.signature_text || null,
        isProtocol: !!s.protocols
      });
    }
  });
  // Same rule as the worker's Stundenzettel: a protocol shift replaces an overlapping self-entered one
  Object.keys(userWeeks).forEach(function(wStr) {
    userWeeks[wStr].days.forEach(function(dd) { dd.shifts = dropOverriddenShifts(dd.shifts); });
  });

  // Calculate weekly and monthly totals
  var mTot = 0, mLab = '';
  const monthW = Object.keys(userWeeks).sort().map(function(wStr) {
    const w = userWeeks[wStr];
    var wMins = 0;
    w.days.forEach(function(dd) {
      wMins += sumMins(dayPaidMins(dd.shifts.map(function(sh) { return { start: sh.von, end: sh.bis, pause: sh.pause }; }), dashDayOpts()).paid);
    });
    const wTot = wMins / 60;
    w.total = wTot % 1 === 0 ? wTot.toFixed(0) : wTot.toFixed(2);
    mTot += wTot;
    if (!mLab) mLab = monthLabelFromKey(mKey);
    return w;
  });

  return { monthW: monthW, mTot: mTot, mLab: mLab || monthLabelFromKey(mKey) };
}

async function dashCompressSigs(monthW) {
  // Compress signatures before embedding
  const sigComprP = [];
  monthW.forEach(function(w) {
    w.days.forEach(function(dd) {
      (dd.shifts || []).forEach(function(sh) {
        if (sh.sig) sigComprP.push(new Promise(function(res) {
          compressSignature(sh.sig, function(c) { sh.sig = c; res(); });
        }));
      });
    });
  });
  await Promise.all(sigComprP);
}

// Draws one person's Monatsübersicht plus a page per week (with times and signatures) into doc.
// first = the person starts on the doc's first page; everyone after starts on a new page.
function dashDrawMonth(doc, m, mKey, workerName, rateConni, first, rateUser) {
  var monthW = m.monthW, mTot = m.mTot, mLab = m.mLab;
  // Build PDF — same layout as exportMonthlyPDF
  if (!first) doc.addPage('a4', 'p');
  doc.setTextColor(0); doc.setDrawColor(0); doc.setFont('helvetica', 'normal'); // the page before may have left grey text
  const ml = 20, cw = 170;

  if (typeof LOGO_BASE64 !== 'undefined') {
    try { const lw = 30, lh = Math.round(lw * (LOGO_H / LOGO_W) * 100) / 100; doc.addImage(LOGO_BASE64, 'PNG', 160, 10, lw, lh); } catch(e) {}
  }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.text('Monatsübersicht', ml, 25);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(120); doc.text('Lübbert Event Interiors', ml, 32); doc.setTextColor(0);
  doc.setFontSize(11);
  doc.text('Monat:', ml, 48); doc.setFont('helvetica', 'bold'); doc.text(mLab, ml + 25, 48);
  doc.setFont('helvetica', 'normal'); doc.text('Zeitraum:', ml, 56); doc.setFont('helvetica', 'bold'); doc.text(getBillingPeriodLabel(mKey, billingCutoff), ml + 25, 56);
  doc.setFont('helvetica', 'normal'); doc.text('Name:', ml, 64); doc.setFont('helvetica', 'bold'); doc.text(workerName, ml + 25, 64);

  // Rate per row for Conni's Buchhaltung (Jenni 03.12.2026): same pay as each department page below
  const prevRate = window.currentUserRateConni;
  window.currentUserRateConni = rateConni || 0;
  window._pdfRateUser = rateUser || null; // each department page uses the person's pay for that function
  try {
    const colKW = ml, colZR = ml + 28, colAbt = ml + 72, colSt = ml + 112, colRate = ml + 132, colEarn = ml + 150;
    const eur = function(v) { return v.toFixed(2).replace('.', ',') + ' €'; };
    var y = 80, earnTot = 0;
    doc.setFillColor(30, 30, 28); doc.rect(ml, y, cw, 10, 'F'); doc.setTextColor(255); doc.setFontSize(9); doc.setFont('helvetica', 'bold');
    doc.text('Kalenderwoche', colKW + 3, y + 6.5);
    doc.text('Zeitraum', colZR, y + 6.5);
    doc.text('Abteilung', colAbt, y + 6.5);
    doc.text('Stunden', colSt, y + 6.5);
    doc.text('€/h', colRate, y + 6.5);
    doc.text('Verdienst', colEarn, y + 6.5);
    doc.setTextColor(0); y += 10;

    var rowIdx = 0;
    monthW.forEach(function(w) {
      var pages = splitWeekByDepts(w);
      pages.forEach(function(pw, pi) {
        if (rowIdx % 2 === 0) { doc.setFillColor(248, 248, 246); doc.rect(ml, y, cw, 10, 'F'); }
        doc.setFont('helvetica', 'bold');
        doc.text(pi === 0 ? 'KW ' + parseInt(pw.weekStart.split('-W')[1]) : '', colKW + 3, y + 6.5);
        doc.setFont('helvetica', 'normal');
        const rangeLabel = (pw.weekLabel || '').split('·');
        doc.text(pi === 0 ? (rangeLabel[1] || rangeLabel[0] || '').trim() : '', colZR, y + 6.5);
        doc.text(editorDept(pw.abt) || '—', colAbt, y + 6.5); // "AL Midijob" → "AL", as in split weeks
        doc.setFont('helvetica', 'bold'); doc.text(pw.total + ' h', colSt, y + 6.5);
        var rate = pdfPageRate(pw), earn = rate * (parseFloat(pw.total) || 0);
        earnTot += earn;
        doc.setFont('helvetica', 'normal'); doc.text(rate > 0 ? eur(rate) : '—', colRate, y + 6.5);
        doc.setFont('helvetica', 'bold'); doc.text(rate > 0 ? eur(earn) : '—', colEarn, y + 6.5);
        doc.setDrawColor(220); doc.line(ml, y + 10, ml + cw, y + 10);
        y += 10; rowIdx++;
      });
    });

    y += 10; doc.setFontSize(14); doc.text('Gesamtstunden:', ml, y);
    doc.setTextColor(24, 95, 165); doc.text((mTot % 1 === 0 ? mTot.toFixed(0) : mTot.toFixed(2)) + ' h', ml + 50, y); doc.setTextColor(0);
    if (earnTot > 0) {
      y += 9; doc.text('Verdienst gesamt:', ml, y);
      doc.setTextColor(24, 95, 165); doc.text(eur(earnTot), ml + 50, y); doc.setTextColor(0);
    }

    monthW.forEach(function(w) {
      splitWeekByDepts(w).forEach(function(pageData) { doc.addPage(); drawPDFContent(doc, pageData, ml, cw); });
    });
  } finally {
    window.currentUserRateConni = prevRate;
    window._pdfRateUser = null;
  }
}

async function exportDashboardMonthlyPDFRun() {
  const mKey = (document.getElementById('dash-month-filter') || {}).value;
  if (!mKey || !dashboardCurrentWorker) return;
  if (!(await needLib('jspdf'))) return;

  const workerName = dashboardCurrentWorker.full_name || 'Mitarbeiter';
  showToast('PDF wird erstellt…');

  const { data: shifts, error } = await sbFetchAll(() => supabaseClient
    .from('shifts')
    .select(`
      id, start_time, end_time, pause_mins, position_role, status, shift_date, ort,
      protocols(date, al_name_fallback, pl_name_fallback, signature_text, projects(name, location))
    `)
    .eq('user_id', dashboardCurrentWorker.id)
    .order('id'));

  if (error || !shifts || !shifts.length) { showToast('Keine Daten gefunden.'); return; }
  const m = dashBuildMonthWeeks(shifts, mKey, workerName);
  if (!m.monthW.length) { showToast('Keine Schichten in diesem Monat.'); return; }
  await dashCompressSigs(m.monthW);
  const doc = pdfPatch(new jspdf.jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' }));
  dashDrawMonth(doc, m, mKey, workerName, dashboardCurrentWorker.hourly_rate_conni ? parseFloat(dashboardCurrentWorker.hourly_rate_conni) : 0, true, dashboardCurrentWorker);
  const fN = 'stundennachweis_' + mKey.replace('-', '_') + '_' + workerName.replace(/\s+/g, '_') + '.pdf';
  doc.save(fN); showToast('📄 Monats-PDF gespeichert!');
}
