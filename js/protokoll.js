/**
 * Protokoll Module Logic
 */

// Config & rates
// Config
// Rates are now in formulas.js

var PROT_CATEGORIES_CONFIG = [
  { id: 'mobiliar', label: 'Mobiliar', icon: '' },
  { id: 'stoffe', label: 'Stoffe', icon: '' },
  { id: 'floristik', label: 'Floristik', icon: '' },
  { id: 'tischlerei', label: 'Tischlerei', icon: '' },
  { id: 'logistik', label: 'Lager / Logistik', icon: '' }
];

// State
var protState = {
  transports: [],
  personnel: [],
  categories: {}, // { id: { active: true, status: 'okay', note: '' } }
  alId: null,           // UUID of selected AL user
  plId: null,           // UUID of selected PL user
  editingId: null,      // Supabase UUID for updates
  editingLocalId: null  // History ID (timestamp string)
};

var appUsers = [];
var protNameAliases = {}; // Unbekannte Namen: free-text spelling (lower, trimmed) → user id, set by Admin in the Office Dashboard
async function fetchAppUsers() {
  if (typeof supabaseClient === 'undefined') return;
  // MA/Gast may only read their own row (RLS): the pickers and rates are office-only
  if (typeof userRole === 'undefined' || !['AL', 'PL', 'Buchhaltung', 'Admin'].includes(userRole)) return;
  supabaseClient.from('worker_name_aliases').select('alias, user_id').then(function(r) {
    if (r.error) return; // table not there yet / offline: names stay free text
    protNameAliases = {};
    (r.data || []).forEach(function(a) { if (a.user_id) protNameAliases[a.alias] = a.user_id; });
  });
  var { data, error } = await supabaseClient.from('app_users').select('id, full_name, role, role_rates, hourly_rate_internal, is_fest, employment_type').or('is_active.is.null,is_active.eq.true');
  if (error) console.error("Error fetching app_users:", error);
  if (data) {
    // The guest login never works shifts → keep it out of AL/PL/staff pickers
    appUsers = data.filter(function(u) { return u.role !== 'Gast'; });
    // Rows resolved before the list was available get their fest flag now
    protState.personnel.forEach(function(p) {
      if (p.userId && (p.fest === undefined || p.fest === null)) {
        var u = appUsers.find(function(x) { return x.id === p.userId; });
        if (u) p.fest = !!u.is_fest;
      }
    });
    renderProtPersonnel();
    populateAlPlSelects();
    if (typeof loadMinorIds === 'function') loadMinorIds(appUsers.map(function(u) { return u.id; }));
    // A restored draft was calculated before the rates were known
    calcProtCosts();
  }
}

// Returns the effective internal hourly rate for a registered employee in a given position.
// Priority: role-specific rate_internal → (from 2027, with date) by level → general hourly_rate_internal → undefined (template)
function getEffectivePersonnelRate(basePos, userId, date) {
  if (!userId) return undefined;
  var user = appUsers.find(function(u) { return u.id === userId; });
  if (!user) return undefined;
  if (Array.isArray(user.role_rates)) {
    var match = user.role_rates.find(function(r) { return r.role === basePos; }) ||
      user.role_rates.find(function(r) { return roleRateMatches(r.role, basePos); });
    if (match && parseFloat(match.rate_internal) > 0) return parseFloat(match.rate_internal);
  }
  var lv = typeof levelCostRate === 'function' ? levelCostRate(user, basePos, date) : null;
  if (lv) return lv;
  if (parseFloat(user.hourly_rate_internal) > 0) return parseFloat(user.hourly_rate_internal);
  return undefined;
}

// Value for jsPDF doc.text, which throws on numbers and null
function pdfStr(v, fallback) {
  if (v === null || v === undefined || v === '') return fallback === undefined ? '' : fallback;
  return String(v);
}

// Billing position incl. fest/frei for AL/MA/Fahrer. The fest flag stored on the row wins
// (set when the name is resolved, or from the server), so an offline start before the
// user list has loaded doesn't bill fest staff as frei.
// Stored position "<Funktion> <Typ>" (e.g. "MA Minijob"): type of the row → the person's employment type →
// legacy fest flag (old drafts, old cached user lists) → Minijob. Temp/agency workers are Minijob.
// Default function for a person picked into a row: AL or Fahrer when that is all they do (no Hand / Senior Hand), else null
function protDefaultFunction(u) {
  var f = typeof personFunctions === 'function' ? personFunctions(u) : [];
  if (f.indexOf('Hand') !== -1 || f.indexOf('Senior Hand') !== -1) return null;
  return f.indexOf('AL') !== -1 ? 'AL' : f.indexOf('Fahrer') !== -1 ? 'Fahrer' : null;
}

function protBasePos(p, users) {
  if (['AL', 'MA', 'Fahrer'].indexOf(p.pos) === -1) return p.pos;
  if (p.isTemp || !p.userId) return positionKey(p.pos, 'Minijob');
  if (p.legacy === 'frei' || p.legacy === 'fest') return p.pos + ' ' + p.legacy; // old saved shift: keep how it was priced
  var u = (users || []).find(function(x) { return x.id === p.userId; });
  var type = p.type || (u && u.employment_type);
  if (!type) {
    var fest = (p.fest === undefined || p.fest === null) ? !!(u && u.is_fest) : p.fest;
    type = fest ? 'Fest' : 'Minijob';
  }
  return positionKey(p.pos, type);
}

// AL/PL id from its <select>: before the user list has loaded the select is empty → keep the known id
function protSelectedId(selValue, stateId, usersLoaded) {
  if (selValue) return selValue;
  return usersLoaded ? null : (stateId || null);
}

// A draft belongs to the user who wrote it (shared devices); legacy drafts without owner are kept
function protDraftBelongsTo(draft, userId) {
  return !draft || !draft.ownerId || !userId || draft.ownerId === userId;
}

// "Meine Protokolle": written by the user, or the user is its AL/PL (old rows have no created_by).
// Takes history entries (createdBy/alId/plId) as well as dashboard rows (created_by/al_id/pl_id).
function protIsMine(e, userId) {
  if (!userId || !e) return false;
  return (e.createdBy || e.created_by) === userId || (e.alId || e.al_id) === userId || (e.plId || e.pl_id) === userId;
}

function protFilterScope(list, scope, userId) {
  return scope === 'all' ? (list || []) : (list || []).filter(function(e) { return protIsMine(e, userId); });
}

// Remembered per device and list; anything unknown falls back to "mine"
// Nothing chosen yet: Admin and Buchhaltung start on "Alle" (they write no protocols, "Meine" would always be empty)
function protScopeGet(key) {
  var dflt = typeof userRole !== 'undefined' && (userRole === 'Admin' || userRole === 'Buchhaltung') ? 'all' : 'mine';
  try { var v = localStorage.getItem(key); return v === 'all' || v === 'mine' ? v : dflt; } catch (e) { return dflt; }
}

function protScopeSet(key, scope) {
  try { localStorage.setItem(key, scope === 'all' ? 'all' : 'mine'); } catch (e) { /* storage unavailable */ }
}

// "Meine · Alle" switch above a list; setFn(scope) is a global function
function protScopeSegHtml(scope, setFn) {
  return '<div class="ui-seg prot-scope-seg" role="group" aria-label="Anzeige">' +
    '<button type="button" class="' + (scope === 'mine' ? 'active' : '') + '" onclick="' + setFn + '(\'mine\')">Meine</button>' +
    '<button type="button" class="' + (scope === 'all' ? 'active' : '') + '" onclick="' + setFn + '(\'all\')">Alle</button></div>';
}

// Server protocol row (with joins) → history entry shape. Shared by the history re-sync and the dashboard PDF.
// Zusatzauftrag
// A small job the crew does alongside a bigger one ("im Zuge Aufbau Breko"): its own protocol for the PL and the
// trades, but without personnel, transport and costs, so nobody's hours count twice. protocols.side_of = main protocol.
function protSideLabel(sideOf, list) {
  if (!sideOf) return '';
  var m = (list || []).find(function(e) { return e && (e.supabaseId === sideOf || e.id === sideOf); });
  return m ? (m.event && m.event !== '—' ? m.event : 'Hauptprotokoll') : 'Hauptprotokoll';
}
// Main protocols to choose from: same date, not a Zusatz itself, not the one being edited
function protSideCandidates(list, date, editingId) {
  var seen = {};
  return (list || []).filter(function(e) {
    if (!e || !e.supabaseId || e.date !== date || e.sideOf || e.supabaseId === editingId || seen[e.supabaseId]) return false;
    seen[e.supabaseId] = true;
    return true;
  });
}
// What a Zusatz saves: no crew, no vehicles, no cost
function protApplySide(data, sideOf) {
  // AppDev hides transport/equipment, so whatever the form still holds there (default Hängerzug, statuses, Fehlmengen) is not saved or charged
  if (!sideOf && protIsAppDev(data.action)) return Object.assign({}, data, { sideOf: null, transports: [], categories: {}, shortages: [] });
  if (!sideOf) return Object.assign({}, data, { sideOf: null });
  return Object.assign({}, data, { sideOf: sideOf, personnel: [], transports: [], totalCost: '0,00 €' });
}

function protSideOn() { var el = document.getElementById('prot-side-on'); return !!(el && el.checked); }

// Shows the switch state: picker visible, Personal/Transport/Kosten hidden on a Zusatz
function renderProtSide() {
  var on = !!protState.sideOf || protSideOn();
  var sw = document.getElementById('prot-side-on');
  if (sw) sw.checked = on;
  var pick = document.getElementById('prot-side-pick');
  if (pick) pick.hidden = !on;
  var page = document.getElementById('page-protokoll');
  if (page) page.classList.toggle('prot-side-mode', on);
  if (on) protRefreshSide();
  renderProtSectionNav();
}

function toggleProtSide(on) {
  if (!on) protState.sideOf = null;
  var sw = document.getElementById('prot-side-on');
  if (sw) sw.checked = !!on;
  renderProtSide();
  saveProtDraft();
  calcProtCosts();
}

function setProtSideOf(id) {
  protState.sideOf = id || null;
  saveProtDraft();
}

// Fills the "Läuft mit bei" picker: protocols of the form's date from the history and the server
var _protSideList = [];
async function protRefreshSide() {
  var sel = document.getElementById('prot-side-of');
  if (!sel) return;
  var date = (document.getElementById('prot-date') || {}).value || '';
  var archive = JSON.parse(localStorage.getItem('luebbert_protokoll_history') || '[]');
  var list = archive.slice();
  if (date && typeof supabaseClient !== 'undefined' && navigator.onLine !== false) {
    try {
      var res = await supabaseClient.from('protocols').select('*, projects(name), al:app_users!protocols_al_id_fkey(full_name)').eq('date', date);
      if (!res.error) (res.data || []).forEach(function(r) {
        list.push({ supabaseId: r.id, date: r.date, sideOf: r.side_of || null, event: (r.projects && r.projects.name) || '—', al: (r.al && r.al.full_name) || r.al_name_fallback || '' });
      });
    } catch (e) { console.warn('Hauptprotokolle nicht geladen:', e); }
  }
  _protSideList = list;
  var cands = protSideCandidates(list, date, protState.editingId);
  var cur = protState.sideOf;
  if (cur && !cands.some(function(c) { return c.supabaseId === cur; }))
    cands.unshift({ supabaseId: cur, event: protSideLabel(cur, list), al: '' });
  sel.innerHTML = '<option value="">' + (date ? (cands.length ? '— Hauptprotokoll wählen —' : 'Kein Protokoll an diesem Tag') : 'Erst das Datum eintragen') + '</option>' +
    cands.map(function(c) {
      return '<option value="' + escapeHtml(c.supabaseId) + '"' + (c.supabaseId === cur ? ' selected' : '') + '>' +
        escapeHtml(c.event || '—') + (c.al ? ' · AL ' + escapeHtml(c.al) : '') + '</option>';
    }).join('');
}

function protRowToEntry(r) {
  var catMap = {};
  (r.protocol_equipments || []).forEach(function(eq) {
    catMap[eq.category_id] = { active: true, status: eq.status || 'okay', note: eq.note || '',
      hussenDelivered: eq.hussen_delivered || null, hussenReturned: eq.hussen_returned || null };
  });
  // Deduplicate identical shifts (same user + times + role) caused by prior save bugs
  var seen = {};
  var personnel = (r.shifts || []).filter(function(s) {
    var key = (s.user_id || s.temp_worker_name || '') + '|' + s.position_role + '|' + s.start_time + '|' + s.end_time;
    if (seen[key]) return false;
    seen[key] = true;
    return true;
  }).map(function(s) {
    var rKey = ratingKeyForShift(s);
    var rat = rKey ? (r.worker_ratings || []).find(function(w) {
      return (w.temp_worker_name || '').trim().toLowerCase() === rKey;
    }) : null;
    return {
      rating: rat ? rat.rating : null,
      isStar: rat ? !!rat.is_star : false,
      shiftId: s.id || null,
      name: (s.app_users && s.app_users.full_name) || s.temp_worker_name || '—',
      userId: s.user_id || null,
      isTemp: !s.user_id,
      tempName: s.user_id ? null : (s.temp_worker_name || null),
      pos: splitPosition(s.position_role).func,
      fest: / fest$/.test(s.position_role || ''),
      type: splitPosition(s.position_role).type,
      legacy: splitPosition(s.position_role).legacy,
      start: (s.start_time || '').substring(0, 5),
      end: (s.end_time || '').substring(0, 5),
      pause: s.pause_mins || 0
    };
  });
  // Own ratings of the people (others' ratings are not edited here: set_staff_ratings replaces only the caller's)
  var meId = typeof currentUser !== 'undefined' && currentUser ? currentUser.id : null;
  (r.staff_ratings || []).forEach(function(sr) {
    if (sr.rated_by !== meId) return;
    var row = personnel.find(function(p) { return p.userId === sr.user_id; });
    if (row) { row.srating = sr.rating; if (sr.comment) row.scomment = sr.comment; }
  });
  // Anwesenheit: status onto the person's row; people who did not work have no shift → a row without times
  (r.protocol_attendance || []).forEach(function(a) {
    var key = a.user_id || ('n:' + String(a.temp_worker_name || '').trim().toLowerCase());
    var row = personnel.find(function(p) { return (p.userId || ('n:' + String(p.tempName || '').trim().toLowerCase())) === key; });
    if (row) { row.att = a.status; return; }
    var u = a.user_id && typeof appUsers !== 'undefined' ? appUsers.find(function(x) { return x.id === a.user_id; }) : null;
    personnel.push({ att: a.status, shiftId: null, userId: a.user_id || null, isTemp: !a.user_id, tempName: a.user_id ? null : a.temp_worker_name,
      name: (u && u.full_name) || a.temp_worker_name || '—', pos: a.user_id ? 'MA' : 'Zenjob', start: '', end: '', pause: 0, rating: null, isStar: false });
  });
  return {
    id: r.id,
    supabaseId: r.id,
    savedAt: r.created_at || r.date,
    event: (r.projects && r.projects.name) || '—',
    location: (r.projects && r.projects.location) || '—',
    date: r.date || '—',
    action: r.action || '—',
    al: (r.al && r.al.full_name) || r.al_name_fallback || '—',
    pl: (r.pl && r.pl.full_name) || r.pl_name_fallback || '—',
    alId: r.al_id || null,
    plId: r.pl_id || null,
    createdBy: r.created_by || null,
    jobNo: r.job_no || '',
    sideOf: r.side_of || null,
    shortages: Array.isArray(r.shortages) ? r.shortages : null,
    photos: Array.isArray(r.photos) ? r.photos : [],
    totalCost: (Number(r.total_cost) || 0).toFixed(2).replace('.', ',') + ' €',
    transports: (r.protocol_transports || []).map(function(t) {
      // hours stays null for rows saved before driver hours existed → no driver cost on recalc
      return { type: t.vehicle_type, driver: t.driver_name, punctuality: t.punctuality, delay: t.delay_mins,
        hours: t.driver_hours == null ? null : Number(t.driver_hours), driverUserId: t.driver_user_id || '',
        cost: t.cost == null ? null : Number(t.cost), night: !!t.night, nightSet: true };
    }),
    personnel: personnel,
    categories: catMap,
    damages: r.notes_damages || 'nein',
    incidents: r.notes_incidents || 'nein',
    feedback: r.notes_feedback || '—',
    holiday: !!r.is_holiday,
    signature: r.signature_text || null,
    synced: true
  };
}

// Merges fresh server entries into the local archive (in place). A local entry that is still
// unsynced holds an edit the server doesn't have yet → it is kept until the retry pushes it.
// limit = row limit of the fetch: fewer rows than that means the server sent everything, so synced entries
// it doesn't have were deleted there → dropped. With a full window only entries newer than the oldest
// fetched date can be judged. Unsynced entries are never dropped.
function mergeProtHistory(archive, freshList, limit) {
  if (limit && freshList.length) {
    var onServer = {}, minDate = null;
    freshList.forEach(function(f) {
      onServer[f.supabaseId] = true;
      if (f.date && (minDate === null || f.date < minDate)) minDate = f.date;
    });
    var complete = freshList.length < limit;
    for (var i = archive.length - 1; i >= 0; i--) {
      var old = archive[i];
      if (old.synced !== true || !old.supabaseId || onServer[old.supabaseId]) continue;
      if (complete || (minDate !== null && /^\d{4}-\d{2}-\d{2}/.test(old.date || '') && old.date.slice(0, 10) > minDate)) archive.splice(i, 1);
    }
  }
  freshList.forEach(function(fresh) {
    var idx = archive.findIndex(function(e) { return e.supabaseId === fresh.supabaseId; });
    // Server signatures stay out of localStorage (quota); only a locally drawn one is kept
    if (idx === -1) {
      fresh.signature = null;
      fresh.mailed = true; // never mail older protocols retroactively
      archive.push(fresh);
      return;
    }
    var old = archive[idx];
    if (old.synced === false) return;
    fresh.signature = old.signature || null;
    // Keep a pending mail retry; older entries without the flag never get mailed retroactively
    fresh.mailed = old.mailed !== false;
    fresh.isUpdate = !!old.isUpdate;
    archive[idx] = fresh;
  });
  return archive;
}

// <option>s of the AL/PL select. A stored person who isn't in the list any more (deactivated, role changed)
// stays selectable under the stored name, otherwise editing an old protocol would drop AL/PL on Senden.
function protPersonOptionsHtml(users, placeholder, selectedId, storedName) {
  var known = false;
  var html = '<option value="">' + placeholder + '</option>' + users.map(function(u) {
    if (u.id === selectedId) known = true;
    return '<option value="' + escapeHtml(u.id) + '">' + escapeHtml(u.full_name || u.email) + '</option>';
  }).join('');
  if (selectedId && !known) {
    var u = appUsers.find(function(x) { return x.id === selectedId; });
    var name = (u && (u.full_name || u.email)) || (storedName && storedName !== '—' ? storedName : 'Bisherige Person');
    html += '<option value="' + escapeHtml(selectedId) + '">' + escapeHtml(name) + '</option>';
  }
  return html;
}

function populateAlPlSelects() {
  var alSel = document.getElementById('prot-al');
  var plSel = document.getElementById('prot-pl');

  if (alSel) {
    var alUsers = appUsers.filter(function(u) { return userHasRole(u, 'AL') || u.role === 'Admin'; });
    alSel.innerHTML = protPersonOptionsHtml(alUsers, '— AL auswählen —', protState.alId, protState.alName);
    if (protState.alId) alSel.value = protState.alId;
  }

  if (plSel) {
    var plUsers = appUsers.filter(function(u) { return userHasRole(u, 'PL') || u.role === 'Admin'; });
    plSel.innerHTML = protPersonOptionsHtml(plUsers, '— PL auswählen —', protState.plId, protState.plName);
    if (protState.plId) plSel.value = protState.plId;
  }
}

function initProtokoll() {
  var hadDraft = loadProtDraft();
  if (!protState.alId && typeof currentUser !== 'undefined' && currentUser) {
    protState.alId = currentUser.id;
    saveProtDraft();
  }
  // Default transport (Hängerzug) only for a brand-new form; a draft whose transports were removed stays without
  if (!hadDraft && protState.transports.length === 0) addProtTransport();
  if (protState.personnel.length === 0) addProtPersonnel();

  fillMissingCategories(protState.categories, PROT_CATEGORIES_CONFIG, true);

  renderProtTransport();
  renderProtPersonnel();
  renderProtCategories();
  calcProtCosts();
  protApplyCheckins();
  setTimeout(redrawProtSig, 50);
  // Restored draft: action segment, section checks and textarea heights follow the loaded values
  syncProtActionSeg();
  renderProtSectionNav();
  ['prot-damages', 'prot-incidents', 'prot-feedback'].forEach(function(id) { var t = document.getElementById(id); if (t && t.style) growProtText(t); });
  protRenderPick();
  // appUsers is loaded after the login (handleSession): the database answers only logged-in users
}

// "Für welchen Einsatz?": own plan shifts of the last days as one-tap starts (same prefill as the Wochenplan)
// Only on an empty form; once a job is picked or typed, the list goes away.
function protPickWindow(todayStr) {
  var d = function(n) { var p = todayStr.split('-').map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n, 12)).toISOString().slice(0, 10); };
  return { from: d(-3), to: d(1) };
}
// shifts = own plan shifts in the window → newest relevant first: today, then yesterday …, tomorrow last
function protPickOrder(shifts, todayStr) {
  var seen = {};
  return (shifts || []).filter(function(s) { if (!s || !s.id || seen[s.id]) return false; seen[s.id] = true; return true; })
    .sort(function(a, b) {
      var fa = a.date > todayStr ? 1 : 0, fb = b.date > todayStr ? 1 : 0;
      if (fa !== fb) return fa - fb;
      return a.date < b.date ? 1 : a.date > b.date ? -1 : (a.sort || 0) - (b.sort || 0);
    });
}
var _protPickShifts = {}, _protPickSkipped = false;
function protIsBlank() { return !((document.getElementById('prot-event') || {}).value || '').trim() && !protState.sideOf; }
// While the list is up, the rest of the Basis step waits: pick a job, or "Einsatz nicht im Plan" for the empty form
function protSetPicking(on) {
  var sec = document.getElementById('prot-sec-basis');
  if (sec && sec.classList) sec.classList.toggle('prot-picking', !!on);
}
async function protRenderPick() {
  var box = document.getElementById('prot-pick');
  protRenderRestart();
  if (!box) return;
  if (!protIsBlank() || _protPickSkipped || typeof supabaseClient === 'undefined' || typeof currentUser === 'undefined' || !currentUser) { box.innerHTML = ''; protSetPicking(false); return; }
  var today = localDateStr(), win = protPickWindow(today), res;
  try {
    res = await supabaseClient.from('plan_assignments').select('shift:plan_shifts!inner(*, plan_assignments(*))')
      .eq('user_id', currentUser.id).gte('shift.date', win.from).lte('shift.date', win.to);
  } catch (e) { return; }
  if (!res || res.error) return;
  var list = protPickOrder((res.data || []).map(function(r) { return r.shift; }), today);
  if (!list.length || !protIsBlank() || _protPickSkipped) { box.innerHTML = ''; protSetPicking(false); return; }
  _protPickShifts = {};
  box.innerHTML = '<div class="prot-pick-title">Für welchen Einsatz?</div>' + list.map(function(s) {
    _protPickShifts[s.id] = s;
    var when = s.date === today ? 'Heute' : s.date > today ? 'Morgen' : s.date.slice(8, 10) + '.' + s.date.slice(5, 7) + '.';
    return '<button type="button" class="prot-pick-row" onclick="protPickShift(\'' + s.id + '\')"><span class="prot-pick-when">' + when + '</span>' +
      '<span class="prot-pick-main"><b>' + escapeHtml(s.venue || s.title || 'Einsatz') + '</b><small>' + escapeHtml([s.title, s.wann].filter(Boolean).join(' · ')) + '</small></span></button>';
  }).join('') +
  '<button type="button" class="ui-btn ui-btn-block prot-pick-manual" onclick="protPickManual()">Einsatz nicht im Plan – selbst ausfüllen</button>';
  protSetPicking(true);
}
function protPickManual() {
  _protPickSkipped = true;
  var box = document.getElementById('prot-pick');
  if (box) box.innerHTML = '';
  protSetPicking(false);
  protRenderRestart(); // "Neu anfangen" leads back to the list
  var ev = document.getElementById('prot-event');
  if (ev && ev.focus) ev.focus();
}
// "Neu anfangen": empties the form (after asking) and goes back to the job list, from any step
function protRestart() {
  var started = !protIsBlank() || (protState.personnel || []).some(function(p) { return p.name || p.start; }) || !!protState.signature;
  if (started && !confirm('Protokoll leeren und neu anfangen? Was du eingetragen hast, geht verloren.')) return;
  clearProtForm(true);
  _protPickSkipped = false;
  renderProtSectionNav();
  var scroll = document.getElementById('prot-scroll');
  if (scroll) scroll.scrollTop = 0;
  var chips = document.getElementById('prot-section-nav');
  if (chips) chips.scrollLeft = 0;
  protRenderPick();
}
// Above the step chips: which protocol this is, and the way out
function protRenderRestart() {
  var bar = document.getElementById('prot-restart');
  if (!bar) return;
  var ev = ((document.getElementById('prot-event') || {}).value || '').trim(), d = ((document.getElementById('prot-date') || {}).value || '');
  if (protIsBlank() && !_protPickSkipped) { bar.innerHTML = ''; return; }
  var label = ev ? ev + (d ? ' · ' + d.slice(8, 10) + '.' + d.slice(5, 7) + '.' : '') : 'Neues Protokoll';
  bar.innerHTML = '<span class="prot-restart-name">' + escapeHtml(label) + '</span>' +
    '<button type="button" class="prot-restart-btn" onclick="protRestart()">Neu anfangen</button>';
}
function protPickShift(id) {
  var s = _protPickShifts[id];
  if (!s) return;
  if (typeof _wpShiftCache !== 'undefined') _wpShiftCache[s.id] = s;
  var box = document.getElementById('prot-pick');
  if (box) box.innerHTML = '';
  protSetPicking(false);
  var parsed = planShiftFromDb(s);
  openProtokollPrefilled({ event: planEventName(parsed), date: s.date, action: planGuessAction(parsed.wann),
    alId: currentUser.id, location: planPlace(parsed), shift: parsed });
}

// Protokoll signature
function initProtSig() {
  var canvas = document.getElementById('sigc-prot');
  if (!canvas) return;
  var dpr = window.devicePixelRatio || 1, pw = canvas.parentElement.offsetWidth || 300, ph = 100;
  canvas.width = pw * dpr; canvas.height = ph * dpr;
  canvas.style.width = pw + 'px'; canvas.style.height = ph + 'px';
  var ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr); ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, pw, ph); ctx.strokeStyle = '#1a1a18'; ctx.lineWidth = 2.5; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
}

function redrawProtSig() {
  var canvas = document.getElementById('sigc-prot');
  if (!canvas) return;
  if (!canvas.width || canvas.width < 10) initProtSig();
  var ctx = canvas.getContext('2d');
  var dpr = window.devicePixelRatio || 1;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  var ph = document.getElementById('sigph-prot');
  if (protState.signature) {
    var img = new Image();
    img.onload = function() { ctx.drawImage(img, 0, 0, canvas.width / dpr, canvas.height / dpr); };
    img.src = protState.signature;
    if (ph) ph.style.display = 'none';
  } else {
    if (ph) ph.style.display = '';
  }
  renderProtSectionNav(); // signature check mark + pill
}

function openProtSig() {
  sigModalState.key = 'prot';
  var m = document.getElementById('sig-modal');
  if (m) m.classList.add('open');
  setTimeout(function() {
    initSigModalCanvas();
    if (protState.signature) {
      var c = document.getElementById('sig-modal-canvas');
      var pad = { ctx: c.getContext('2d'), w: c.width / (window.devicePixelRatio||1), h: c.height / (window.devicePixelRatio||1) };
      var img = new Image();
      img.onload = function() { pad.ctx.drawImage(img, 0, 0, pad.w, pad.h); sigModalState.hasInk = true; };
      img.src = protState.signature;
    }
  }, 50);
}

function clearProtSig() {
  protState.signature = null;
  redrawProtSig();
  saveProtDraft();
}



// Transport
// Open/closed rows of the form ('t<i>' transport, 'p<i>' personnel); new entries start open
var protOpenRows = {};

function toggleProtRow(key) {
  protOpenRows[key] = !protOpenRows[key];
  if (key.charAt(0) === 't') { protTransportOpened = true; renderProtTransport(); renderProtSectionNav(); }
  else renderProtPersonnel();
}

// After removing row `idx` of kind 't'/'p', the rows behind it move up one place
function protShiftOpenRows(kind, idx) {
  var next = {};
  Object.keys(protOpenRows).forEach(function(k) {
    if (!protOpenRows[k]) return;
    if (k.charAt(0) !== kind) { next[k] = true; return; }
    var n = parseInt(k.slice(1), 10);
    if (n < idx) next[k] = true;
    else if (n > idx) next[kind + (n - 1)] = true;
  });
  protOpenRows = next;
}

// "Sprinter · Max · 5 h · pünktlich" / "LKW · ohne Fahrer · 20 min Verspätung"
function protTransportSummary(t) {
  var driver = (t.driver || '').trim() || 'ohne Fahrer';
  var hrs = parseFloat(t.hours);
  var when = t.punctuality === 'verspätet' ? ((t.delay ? t.delay + ' min ' : '') + 'Verspätung') : 'pünktlich';
  var eur = t.type === 'Spedition' && parseFloat(t.cost) >= 0 ? ' · ' + parseFloat(t.cost).toFixed(2).replace('.', ',') + ' €' : '';
  return (t.type || 'Fahrzeug') + (t.night ? ' (Nacht)' : '') + eur + ' · ' + driver + (hrs > 0 ? ' · ' + String(hrs).replace('.', ',') + ' h' : '') + ' · ' + when;
}

// Same driver: by user id when both sides have one, else by name (case-insensitive)
function protDriverSame(a, b) {
  if (a.driverUserId && b.driverUserId) return a.driverUserId === b.driverUserId;
  var na = (a.driver || '').trim().toLowerCase();
  return !!na && na === (b.driver || '').trim().toLowerCase();
}

// Other tours of the driver of form row idx: in this form (other rows) and on other protocols of the day
// (others = rows of protocol_transports: { driver_name, driver_user_id })
function protDriverBusyCount(transports, idx, others) {
  var me = transports[idx];
  if (!me || (!me.driverUserId && !(me.driver || '').trim())) return 0;
  var n = 0;
  transports.forEach(function(t, j) { if (j !== idx && protDriverSame(me, t)) n++; });
  (others || []).forEach(function(o) {
    if (protDriverSame(me, { driver: o.driver_name, driverUserId: o.driver_user_id })) n++;
  });
  return n;
}

function protDriverHint(name, n) {
  if (!n) return '';
  return name + ' hat an diesem Tag schon ' + n + ' weitere ' + (n === 1 ? 'Tour' : 'Touren') + ' – Stunden ggf. aufteilen.';
}

// "08:00–16:30 · 30 min"
// Anwesenheit: '' = erschienen (default). The last three mean the person did not work:
// no times, no shift, no cost, and the Personalteam gets a push (notify-attendance). Stored in protocol_attendance.
var PROT_ATTENDANCE = [['', 'erschienen'], ['verspaetet', 'verspätet'], ['abgesagt', 'kurzfristig abgesagt (< 24 h)'], ['krank', 'krank'], ['nicht_erschienen', 'nicht erschienen']];
var PROT_ABSENT = ['abgesagt', 'krank', 'nicht_erschienen'];
function protIsAbsent(p) { return !!p && PROT_ABSENT.indexOf(p.att) !== -1; }
function protAttLabel(att) { var o = PROT_ATTENDANCE.find(function(a) { return a[0] === att; }); return o && att ? o[1].replace(/ \(.*\)$/, '') : ''; }

// Rows for set_protocol_attendance: everyone with a status other than erschienen
function protAttendanceRows(personnel) {
  return (personnel || []).filter(function(p) { return p.att && (p.userId || p.tempName || p.name); }).map(function(p) {
    var asUser = !p.isTemp && p.userId;
    return { user_id: asUser ? p.userId : null, name: asUser ? null : (p.tempName || p.name || '').trim(), status: p.att };
  });
}

// Bewertung eigener Leute: ⭐ Senior-Hand-Potenzial · 👍 · okay (default) · 👎, ⭐/👎 with comment.
// Internal only (staff_ratings, set_staff_ratings): never shown to the person, no push. Agencies keep 👍/👎/⭐ (worker_ratings).
var PROT_STAFF_RATINGS = [['star', '⭐', 'Senior-Hand-Potenzial'], ['up', '👍', 'gut'], ['', 'okay', 'okay'], ['down', '👎', 'schlecht']];
function protCanRateStaff(p) {
  var me = typeof currentUser !== 'undefined' && currentUser ? currentUser.id : null;
  return !!p && !p.isTemp && !!p.userId && p.pos !== 'Zenjob' && p.pos !== 'Rockit' && !protIsAbsent(p) && p.userId !== me;
}
function protStaffRatingNeedsComment(p) { return (p.srating === 'star' || p.srating === 'down') && String(p.scomment || '').trim().length < 3; }
// Names whose ⭐/👎 still lacks a comment (blocks sending)
function protMissingRatingComments(personnel) {
  return (personnel || []).filter(function(p) { return protCanRateStaff(p) && protStaffRatingNeedsComment(p); }).map(function(p) { return p.name || 'Ohne Name'; });
}
function protStaffRatingRows(personnel) {
  return (personnel || []).filter(function(p) { return protCanRateStaff(p) && p.srating; })
    .map(function(p) { return { user_id: p.userId, rating: p.srating, comment: String(p.scomment || '').trim() || null }; });
}
function protStaffRatingHtml(p, i) {
  return '<div class="ui-field"><span>Bewertung (nur intern)</span><div class="prot-rating prot-staff-rating">' + PROT_STAFF_RATINGS.map(function(r) {
    var on = (p.srating || '') === r[0];
    return '<button type="button" class="prot-rate' + (on ? ' on' : '') + '" aria-pressed="' + on + '" title="' + r[2] + '" onclick="updateProtRating(' + i + ',\'srating\',\'' + r[0] + '\')">' + r[1] + '</button>';
  }).join('') + '</div>' +
  (p.srating === 'star' || p.srating === 'down'
    ? '<input type="text" maxlength="500" placeholder="' + (p.srating === 'star' ? 'Warum Senior-Hand-Potenzial? (Pflicht)' : 'Was war nicht gut? (Pflicht)') + '" value="' + escapeHtml(p.scomment || '') + '" oninput="protState.personnel[' + i + '].scomment=this.value; saveProtDraft();" style="margin-top:6px;">'
    : '') + '</div>';
}

function protPersonSummary(p) {
  if (protIsAbsent(p)) return protAttLabel(p.att) + ' · keine Stunden';
  var late = p.att === 'verspaetet' ? ' · verspätet' : '';
  var pause = parseInt(p.pause) || 0;
  if (p.start && p.end) return p.start + '–' + p.end + (pause > 0 ? ' · ' + pause + ' min' : '') + late;
  if (p.start && p.end) return p.start + '–' + p.end + (pause > 0 ? ' · ' + pause + ' min' : '');
  if (p.start) return 'ab ' + p.start + ' · Ende fehlt';
  if (p.end) return 'bis ' + p.end + ' · Start fehlt';
  return 'Zeiten fehlen';
}

function protRowChevron(key) {
  return '<button type="button" class="ui-icon-btn prot-chev" aria-label="Details" aria-expanded="' + (protOpenRows[key] ? 'true' : 'false') + '" onclick="event.stopPropagation();toggleProtRow(\'' + key + '\')">' + uiIcon('chevron-right') + '</button>';
}

function addProtTransport() {
  // Nachtfahrt like the others: from the AL's times when they are already entered (protAutoNight)
  var al = protState.personnel[0], night = !!al && isMostlyNight(timeToMins(al.start), timeToMins(al.end));
  protState.transports.push({ type: 'Hängerzug', driver: '', driverUserId: '', hours: 5, punctuality: 'pünktlich', delay: '', night: night });
  protOpenRows['t' + (protState.transports.length - 1)] = true;
  renderProtTransport();
  saveProtDraft();
}

function removeProtTransport(idx) {
  protState.transports.splice(idx, 1);
  protShiftOpenRows('t', idx);
  renderProtTransport();
  saveProtDraft();
  calcProtCosts();
}

function renderProtTransport() {
  var list = document.getElementById('prot-transport-list');
  if (!list) return;
  list.innerHTML = protState.transports.map(function(t, i) {
    var key = 't' + i;
    var types = protVehicleTypes();
    if (t.type && types.indexOf(t.type) === -1) types.push(t.type); // type removed in Einstellungen stays selectable
    var vehicles = types.map(function(v) {
      return '<option value="' + escapeHtml(v) + '" ' + (t.type === v ? 'selected' : '') + '>' + escapeHtml(v) + '</option>';
    }).join('');
    return '<div class="ui-row ui-row-wrap' + (protOpenRows[key] ? ' ui-row-open' : '') + '">' +
      '<div class="ui-row-main" onclick="toggleProtRow(\'' + key + '\')">' +
        '<div class="ui-row-title">Transport ' + (i + 1) + '</div>' +
        '<div class="ui-sub" id="prot-tsum-' + i + '">' + escapeHtml(protTransportSummary(t)) + '</div>' +
      '</div>' +
      '<div class="ui-row-end">' + protRowChevron(key) + '</div>' +
      '<div class="ui-row-body">' +
        '<div class="stunden-grid">' +
          '<label class="ui-field"><span>Fahrzeugtyp</span><select onchange="updateProtTransport(' + i + ', \'type\', this.value)">' + vehicles + '</select></label>' +
          '<div class="ui-field"><span>Fahrer</span>' + uiComboHtml('prot-drv-' + i, t.driver || '', 'Name tippen…', 'onProtDriverName', i) + '</div>' +
        '</div>' +
        '<label class="prot-switch-label" style="margin:0 2px 12px;"><input type="checkbox" class="ui-switch"' + (t.night ? ' checked' : '') + ' onchange="updateProtTransport(' + i + ', \'night\', this.checked)"> Nachtfahrt (22–6 Uhr)</label>' +
        '<label class="ui-field"><span>Fahrerstunden</span><input type="number" step="0.5" min="0" placeholder="0" value="' + escapeHtml(t.hours == null ? '' : t.hours) + '" oninput="updateProtTransport(' + i + ', \'hours\', this.value)"/></label>' +
        '<div class="ui-sub" id="prot-drvhint-' + i + '" style="margin:-6px 2px 10px;"></div>' +
        (t.type === 'Spedition' ? '<label class="ui-field"><span>Kosten Spedition (€)</span><input type="number" step="0.01" min="0" inputmode="decimal" placeholder="laut Rechnung" value="' + escapeHtml(t.cost == null ? '' : t.cost) + '" oninput="updateProtTransport(' + i + ', \'cost\', this.value)"/></label>' : '') +
        '<div class="stunden-grid">' +
          '<label class="ui-field"><span>Pünktlichkeit</span><select onchange="updateProtTransport(' + i + ', \'punctuality\', this.value)">' +
            '<option value="pünktlich" ' + (t.punctuality === 'pünktlich' ? 'selected' : '') + '>Pünktlich</option>' +
            '<option value="verspätet" ' + (t.punctuality === 'verspätet' ? 'selected' : '') + '>Verspätung</option>' +
          '</select></label>' +
          (t.punctuality === 'verspätet'
            ? '<label class="ui-field"><span>Dauer (Min)</span><input type="number" placeholder="0" value="' + escapeHtml(t.delay || '') + '" oninput="updateProtTransport(' + i + ', \'delay\', this.value)"/></label>'
            : '') +
        '</div>' +
        '<button type="button" class="ui-btn ui-btn-danger prot-remove" onclick="removeProtTransport(' + i + ')">Transport entfernen</button>' +
      '</div>' +
    '</div>';
  }).join('');
  protRefreshDriverHints();
}

function updateProtTransport(idx, field, val) {
  protState.transports[idx][field] = val;
  if (field === 'night') protState.transports[idx].nightSet = true; // set by hand: AL times no longer change it
  if (field === 'punctuality') {
    if (val !== 'verspätet') protState.transports[idx].delay = '';
    renderProtTransport();
  }
  var sum = document.getElementById('prot-tsum-' + idx);
  if (sum) sum.textContent = protTransportSummary(protState.transports[idx]);
  saveProtDraft();
  if (field === 'type') { calcProtCosts(); renderProtTransport(); }
  if (field === 'hours' || field === 'cost' || field === 'night') calcProtCosts();
}

// Nachtfahrt follows the AL's times (mostly 22–6 Uhr) until someone sets it by hand
function protAutoNight() {
  var al = protState.personnel[0], night = !!al && isMostlyNight(timeToMins(al.start), timeToMins(al.end)), changed = false;
  protState.transports.forEach(function(t) { if (!t.nightSet && !!t.night !== night) { t.night = night; changed = true; } });
  if (changed) { renderProtTransport(); calcProtCosts(); }
}

// Transport rows of other protocols on the form's date (read-only), cached per date + edited protocol;
// feeds the "driver already has another tour today" hint
var protDayDrivers = { key: null, rows: [] };
function protRefreshDriverHints() {
  var dateEl = document.getElementById('prot-date');
  var date = dateEl && dateEl.value;
  var apply = function() {
    protState.transports.forEach(function(t, i) {
      var el = document.getElementById('prot-drvhint-' + i);
      if (el) el.textContent = protDriverHint((t.driver || '').trim(), protDriverBusyCount(protState.transports, i, protDayDrivers.rows));
    });
  };
  apply();
  var key = date + '|' + (protState.editingId || '');
  if (!date || protDayDrivers.key === key || typeof supabaseClient === 'undefined' || !navigator.onLine) return;
  protDayDrivers = { key: key, rows: [] };
  var q = supabaseClient.from('protocol_transports').select('driver_name, driver_user_id, protocol_id, protocols!inner(date)').eq('protocols.date', date);
  if (protState.editingId) q = q.neq('protocol_id', protState.editingId);
  q.then(function(res) {
    if (protDayDrivers.key !== key) return;
    if (res.error) { protDayDrivers.key = null; return; }
    protDayDrivers.rows = res.data || [];
    apply();
  }, function() { protDayDrivers.key = null; });
}

// Driver picked from the list or typed: a registered user sets driverUserId, free text clears it
function onProtDriverName(idx, val) {
  var typed = (val || '').trim();
  var lower = typed.toLowerCase();
  var exact = appUsers.filter(function(u) { return (u.full_name || '').toLowerCase() === lower; });
  var t = protState.transports[idx];
  if (!t) return;
  t.driver = typed;
  t.driverUserId = exact.length === 1 ? exact[0].id : '';
  var sum = document.getElementById('prot-tsum-' + idx);
  if (sum) sum.textContent = protTransportSummary(t);
  saveProtDraft();
  calcProtCosts();
  protRefreshDriverHints();
}

// Personnel
function addProtPersonnel() {
  _protPauseSync = null;
  protState.personnel.push({ pos: 'MA', isTemp: false, userId: '', tempName: '', name: '', start: '', end: '', pause: '0', rating: null, isStar: false });
  protOpenRows['p' + (protState.personnel.length - 1)] = true;
  renderProtPersonnel();
  saveProtDraft();
}

// Wochenplan shift (planShiftFromDb shape) → personnel rows for "Protokoll starten": only people the plan
// names, AL first. Start: personal note ("ab 14 Uhr", agency "8.30 - 16.30 Uhr") → else the shift's Wann time.
// End only when the plan states one for that person; the AL fills in the rest.
// Planned start of one person of a plan shift: own note ("ab 14 Uhr") → else the shift's Wann time; '' when none
function protPlanStartOf(shift, p) {
  var own = p && p.note ? planWhen([p.note]) : { time: null };
  if (own.time && own.prefix !== 'bis') return own.time;
  var w = planCrewWhen(shift.wann || []);
  return w.prefix === 'bis' ? '' : (w.time || '');
}

function protPlanPersonnel(shift, users) {
  var shiftWhen = planCrewWhen(shift.wann || []);
  var shiftStart = shiftWhen.prefix === 'bis' ? '' : (shiftWhen.time || '');
  var posOf = function(role) {
    if (role === 'ROCKiT') return 'Rockit';
    return ['AL', 'MA', 'Fahrer', 'Zenjob'].indexOf(role) !== -1 ? role : 'MA';
  };
  var rows = (shift.people || []).map(function(p) {
    var own = p.note ? planWhen([p.note]) : { time: null };
    var start = shiftStart, end = '';
    if (own.time && own.prefix === 'bis') end = own.time;
    else if (own.time) { start = own.time; end = own.end || ''; }
    var pos = posOf(p.role), isAgency = pos === 'Zenjob' || pos === 'Rockit';
    var u = p.userId && !isAgency ? (users || []).find(function(x) { return x.id === p.userId; }) : null;
    var row = { pos: pos, isTemp: isAgency, userId: u ? u.id : '', tempName: isAgency ? p.name : '',
      name: u ? (u.full_name || u.email) : p.name, start: start, end: end, pause: '0', rating: null, isStar: false };
    if (start) row.planStart = start; // „Ich bin da“ never goes before it (checkinStart)
    if (u) row.fest = !!u.is_fest;
    var a = timeToMins(start), b = timeToMins(end);
    if (a !== null && b !== null) row.pause = String(autoPause((b < a ? b + 1440 : b) - a, protMinor(row.userId)));
    return row;
  });
  return rows.filter(function(r) { return r.pos === 'AL'; }).concat(rows.filter(function(r) { return r.pos !== 'AL'; }));
}

// Protocol history → localStorage. When the phone's storage is full (signature images add up), first the signatures of
// entries the server has (synced and mailed; protServerSignature loads them again) are left out, then older such entries.
// Entries the server does not have yet are never dropped. false = not even that fits.
function protArchiveShrink(archive, step) {
  var done = function(e) { return e && e.synced === true && !!e.supabaseId && e.mailed !== false; };
  if (step === 1) return archive.map(function(e) { return done(e) && e.signature ? Object.assign({}, e, { signature: null }) : e; });
  var kept = 0;
  return archive.filter(function(e) { return !done(e) || ++kept <= 10; });
}
function protSaveArchive(archive) {
  var list = archive || [];
  for (var step = 0; step < 3; step++) {
    if (step) list = protArchiveShrink(list, step);
    try { localStorage.setItem('luebbert_protokoll_history', JSON.stringify(list)); return true; } catch (e) { console.warn('Protokoll-Verlauf speichern:', e); }
  }
  return false;
}

// On logout from a shared phone: the protocol history keeps only entries the server does not have yet (not synced,
// or the mail to the PL still pending); everything else is loaded from the server again at the next login
function protKeepOnLogout(archive) {
  return (archive || []).filter(function(e) { return e && (!e.synced || e.mailed === false); });
}
function protLogoutCleanup() {
  try {
    var all = JSON.parse(localStorage.getItem('luebbert_protokoll_history') || '[]'), kept = protKeepOnLogout(all);
    if (kept.length) protSaveArchive(kept);
    else localStorage.removeItem('luebbert_protokoll_history');
    return kept.length;
  } catch (e) { return 0; }
}

// Projektnummer of the Auftragsbestätigung ("26-0447"), optionally with the job in it ("26-0447.01"): optional on a
// protocol, links it to its project (Nachkalkulation). Prefills carry the full job, a hand-typed project number is enough.
var PROT_JOB_RE = /^\d{2}-\d{4}(\.\d{2})?$/;
function protProjectNo(v) { var j = protJobNo(v); return PROT_JOB_RE.test(j) ? j.slice(0, 7) : ''; }
function protJobNo(v) { return String(v == null ? '' : v).replace(/\s+/g, ''); }
function protJobNoValid(v) { var j = protJobNo(v); return !j || PROT_JOB_RE.test(j); }
// Which phase of an Auftrag a protocol covers follows from its action; Umbau and anything else → null
function protPhaseOfAction(action) {
  if (action === 'Aufbau' || action === 'Teilaufbau') return 'setup';
  if (action === 'Abbau' || action === 'Teilabbau') return 'teardown';
  return null;
}

// "BAR PL 550" / "LeihLkw" / "Sprinter 2" → one of the vehicle types of the form; no hit → Hängerzug (the form's default)
// Lübbert's own plates in the Wochenplan: BAR PL 550 is the truck, with the trailer BAR PL 770 it is
// the Hängerzug, alone the Solo; BAR PL 102 is a Solo too, BAR PL 50 the Sprinter. Only used when the type exists in the Fahrzeugsätze.
function protPlateVehicleType(label) {
  var t = String(label || '');
  if (/\bPL\s*550\b/i.test(t)) return /\b770\b/.test(t) ? 'Hängerzug' : 'Solo';
  if (/\bPL\s*770\b/i.test(t)) return 'Hängerzug';
  if (/\bPL\s*102\b/i.test(t)) return 'Solo';
  if (/\bPL\s*50\b/i.test(t)) return 'Sprinter';
  return '';
}

function protGuessVehicleType(label, types) {
  var plate = protPlateVehicleType(label);
  if (plate && (types || []).indexOf(plate) !== -1) return plate;
  var norm = function(t) { return String(t || '').toLowerCase().replace(/[^a-zäöüß]/g, ''); };
  var l = norm(label), best = '';
  (types || []).forEach(function(t) { var n = norm(t); if (n && l.indexOf(n) !== -1 && n.length > norm(best).length) best = t; });
  return best || ((types || []).indexOf('Hängerzug') !== -1 ? 'Hängerzug' : (types || [])[0] || 'Hängerzug');
}

// Is this plan person a driver, and of which vehicle? Role "Fahrer", or a note that starts with one of the
// shift's vehicle lines ("BAR PL 550 | Konrad (AL)" → Konrad, AL, note "BAR PL 550"). → vehicle text ('' if unnamed) or null
function protPlanVehicleOf(person, shift) {
  var note = String(person.note || '').toLowerCase();
  var veh = (shift.notes || []).filter(function(v) { return v && note && note.indexOf(String(v).toLowerCase()) === 0; })[0];
  if (veh) return veh;
  return person.role === 'Fahrer' ? String(person.note || '') : null;
}

// Wochenplan shift → transport rows: one per driver the plan names. A pure driver gets the usual 5 hours; an AL or MA
// who also drives is in the personnel list with their times already, so the driver hours stay empty for the AL to decide.
// An open driver slot only counts when its vehicle is a known type (a Spedition line, say).
function protPlanTransports(shift, users, types) {
  var out = [];
  (shift.people || []).forEach(function(p) {
    var veh = protPlanVehicleOf(p, shift);
    if (veh === null) return;
    var u = p.userId ? (users || []).find(function(x) { return x.id === p.userId; }) : null;
    out.push({ type: protGuessVehicleType(veh, types), driver: u ? (u.full_name || u.email) : p.name, driverUserId: u ? u.id : '',
      hours: p.role === 'Fahrer' ? 5 : null, punctuality: 'pünktlich', delay: '' });
  });
  (shift.open || []).forEach(function(o) {
    if (o.role !== 'Fahrer' || !o.note) return;
    var norm = function(t) { return String(t || '').toLowerCase().replace(/[^a-zäöüß]/g, ''); };
    var hit = (types || []).filter(function(t) { return norm(t) && norm(o.note).indexOf(norm(t)) !== -1; })[0];
    if (hit) out.push({ type: protGuessVehicleType(o.note, types), driver: '', driverUserId: '', hours: 5, punctuality: 'pünktlich', delay: '' });
  });
  return out;
}

// Personnel rows of the plan without the pure drivers: they stand under Transport (else they would be paid twice)
function protPlanCrew(shift, users) {
  var crew = Object.assign({}, shift, { people: (shift.people || []).filter(function(p) { return p.role !== 'Fahrer'; }) });
  return protPlanPersonnel(crew, users);
}

// PL of a plan shift: the linked account, else the name in the PL column if exactly one PL goes by it
function protPlanPl(shift, users) {
  var pls = (users || []).filter(function(u) { return u.is_active !== false && (userHasRole(u, 'PL') || u.role === 'Admin'); });
  if (shift.apUserId && pls.some(function(u) { return u.id === shift.apUserId; })) return shift.apUserId;
  var ap = String(shift.ap || '').trim().toLowerCase();
  if (!ap) return null;
  var hits = pls.filter(function(u) {
    var full = String(u.full_name || '').trim().toLowerCase();
    return full === ap || full.split(' ')[0] === ap;
  });
  return hits.length === 1 ? hits[0].id : null;
}

// Puts the plan's drivers into the form unless the AL already named a driver (then nothing changes)
function protApplyPlanTransports(rows) {
  if (!rows || !rows.length) return false;
  if (protState.transports.some(function(t) { return (t.driver || '').trim() || t.driverUserId; })) return false;
  protState.transports = rows;
  Object.keys(protOpenRows).forEach(function(k) { if (k.charAt(0) === 't') delete protOpenRows[k]; });
  renderProtTransport();
  saveProtDraft();
  calcProtCosts();
  return true;
}

// Puts plan rows into the form unless the AL already entered someone (then nothing changes)
function protApplyPlanPersonnel(rows) {
  if (!rows || !rows.length) return false;
  var touched = protState.personnel.some(function(p) { return p.name || p.tempName || p.start || p.end; });
  if (touched) return false;
  protState.personnel = rows;
  protOpenRows = {};
  renderProtPersonnel();
  saveProtDraft();
  calcProtCosts();
  return true;
}

// „Ich bin da / Ich gehe“ of the crew (checkins, Jenni 03.12.2026) → [{ idx, field, time, flag }] to put in, the AL row first.
// A time goes in once per field (ciStart / ciEnd mark it) and only where it is empty or still the AL's copied time.
// Start: rounded down, never before the row's planned start; end: nearest quarter hour.
function protCheckinPlan(personnel, rows) {
  var by = {}, out = [], al = personnel[0] || {};
  (rows || []).forEach(function(c) { by[c.user_id] = c; });
  personnel.forEach(function(p, idx) {
    var c = p.userId && !protIsAbsent(p) && by[p.userId];
    if (!c) return;
    [['start', 'came_at', 'ciStart'], ['end', 'left_at', 'ciEnd']].forEach(function(f) {
      var t = f[0] === 'start' ? checkinStart(c.came_at, p.planStart) : quarterTime(c.left_at);
      if (t && !p[f[2]] && (!p[f[0]] || (idx > 0 && p[f[0]] === al[f[0]]))) out.push({ idx: idx, field: f[0], time: t, flag: f[2] });
    });
  });
  return out;
}

// Loads the check-ins of the protocol's day and puts them in. A sent protocol being edited is left alone;
// before the migration, offline or without the right to read them nothing happens.
async function protApplyCheckins() {
  var date = (document.getElementById('prot-date') || {}).value;
  var ids = protState.personnel.map(function(p) { return p.userId; }).filter(Boolean);
  if (!date || protState.editingId || !ids.length || typeof supabaseClient === 'undefined') return;
  var r;
  try { r = await supabaseClient.from('checkins').select('user_id, came_at, left_at').eq('day', date).in('user_id', ids); } catch (e) { return; }
  if (!r || r.error || (document.getElementById('prot-date') || {}).value !== date) return;
  var todo = protCheckinPlan(protState.personnel, r.data);
  // the AL row first: its change is copied to the rows that follow it, the others' own check-ins then win
  todo.forEach(function(t) {
    var p = protState.personnel[t.idx];
    if (p && p.userId) { updateProtPersonnel(t.idx, t.field, t.time); p[t.flag] = true; }
  });
  if (todo.length) { renderProtPersonnel(); saveProtDraft(); if (typeof calcProtCosts === 'function') calcProtCosts(); showToast('Zeiten aus „Ich bin da / Ich gehe“ übernommen'); }
}

function updateProtRating(idx, field, val) {
  // a comment written for another rating (e.g. ⭐) must not count as the reason for 👎
  if (field === 'srating' && protState.personnel[idx].srating !== val) delete protState.personnel[idx].scomment;
  protState.personnel[idx][field] = val;
  if (field === 'srating' && !val) { delete protState.personnel[idx].srating; delete protState.personnel[idx].scomment; }
  renderProtPersonnel();
  saveProtDraft();
}

function removeProtPersonnel(idx) {
  // No server delete here: Senden replaces all shifts of the protocol, and abandoning the edit must keep them
  protState.personnel.splice(idx, 1);
  _protPauseSync = null; // row indices shift
  protShiftOpenRows('p', idx);
  renderProtPersonnel();
  saveProtDraft();
  calcProtCosts();
}

// Zenjob has no API: ALs rate the Zenjobber in Zenjob's own company portal (login is Lübbert's Zenjob account)
var PROT_ZENJOB_RATE_URL = 'https://company.zenjob.com/163/homepage';

function protRatingButtons(p, i) {
  return '<span class="prot-rating">' +
    '<button type="button" class="prot-rate' + (p.rating === 'up' ? ' on' : '') + '" onclick="event.stopPropagation();updateProtRating(' + i + ',\'rating\',' + (p.rating === 'up' ? 'null' : '\'up\'') + ')" title="Daumen hoch">👍</button>' +
    '<button type="button" class="prot-rate' + (p.rating === 'down' ? ' on' : '') + '" onclick="event.stopPropagation();updateProtRating(' + i + ',\'rating\',' + (p.rating === 'down' ? 'null' : '\'down\'') + ')" title="Daumen runter">👎</button>' +
    '<button type="button" class="prot-rate' + (p.isStar ? ' on' : '') + '" onclick="event.stopPropagation();updateProtRating(' + i + ',\'isStar\',' + (!p.isStar) + ')" title="Besonders gut">⭐</button>' +
  '</span>';
}

function renderProtPersonnel() {
  var list = document.getElementById('prot-personnel-list');
  if (!list) return;
  list.innerHTML = protState.personnel.map(function(p, i) {
    var key = 'p' + i;
    var opts = ['AL', 'MA', 'Fahrer', 'Zenjob', 'Rockit'].map(function(o) {
      return '<option value="' + o + '" ' + (p.pos === o ? 'selected' : '') + '>' + o + '</option>';
    }).join('');
    var isAgency = (p.pos === 'Zenjob' || p.pos === 'Rockit');
    var unregistered = !p.isTemp && !p.userId && p.name;
    var nameField = p.isTemp
      ? '<input type="text" placeholder="Aushilfe Name" value="' + escapeHtml(p.tempName || '') + '" oninput="updateProtPersonnel(' + i + ', \'tempName\', this.value)"/>'
      : uiComboHtml('prot-pn-' + i, p.name || '', 'Name tippen…', 'onProtPersonnelName', i);
    return '<div class="ui-row ui-row-wrap' + (protOpenRows[key] ? ' ui-row-open' : '') + '">' +
      '<div class="ui-row-main" onclick="toggleProtRow(\'' + key + '\')">' +
        '<div class="ui-row-title"><span id="prot-pname-' + i + '">' + escapeHtml(p.name || p.tempName || 'Ohne Name') + '</span> <span class="ui-pill ui-pill-info">' + escapeHtml(p.pos || '') + '</span>' +
          (p.att ? ' <span class="ui-pill' + (protIsAbsent(p) ? ' ui-pill-danger' : ' ui-pill-warn') + '">' + escapeHtml(protAttLabel(p.att)) + '</span>' : '') + '</div>' +
        '<div class="ui-sub" id="prot-psum-' + i + '">' + escapeHtml(protPersonSummary(p)) + '</div>' +
        // Always present (hidden when registered) so onProtPersonnelName can toggle it without a re-render
        '<span id="prot-punreg-' + i + '" class="ui-pill ui-pill-warn" style="margin-top:4px;' + (unregistered ? '' : 'display:none;') + '" title="Kein registrierter Mitarbeiter – wird als Externe(r) gespeichert">nicht registriert</span>' +
      '</div>' +
      '<div class="ui-row-end">' + (isAgency ? protRatingButtons(p, i) : '') + protRowChevron(key) + '</div>' +
      '<div class="ui-row-body">' +
        '<div class="stunden-grid">' +
          '<label class="ui-field"><span>Position</span><select onchange="updateProtPersonnel(' + i + ', \'pos\', this.value)">' + opts + '</select></label>' +
          '<div class="ui-field"><span>Name</span>' + nameField + '</div>' +
        '</div>' +
        '<label class="prot-switch-label" style="margin:-4px 2px 12px;"><input type="checkbox" class="ui-switch" onchange="updateProtPersonnel(' + i + ',\'isTemp\',this.checked)" ' + (p.isTemp ? 'checked' : '') + ' /> Externe(r) / Aushilfe</label>' +
        '<label class="ui-field"><span>Anwesenheit</span><select onchange="updateProtPersonnel(' + i + ', \'att\', this.value)">' +
          PROT_ATTENDANCE.map(function(a) { return '<option value="' + a[0] + '"' + ((p.att || '') === a[0] ? ' selected' : '') + '>' + a[1] + '</option>'; }).join('') + '</select></label>' +
        (protIsAbsent(p) ? '' : '<div class="prot-time-grid">' +
          '<label class="ui-field"><span>Start</span><input type="time" value="' + (p.start || '') + '" oninput="updateProtPersonnel(' + i + ', \'start\', this.value)"/></label>' +
          '<label class="ui-field"><span>Ende</span><input type="time" value="' + (p.end || '') + '" oninput="updateProtPersonnel(' + i + ', \'end\', this.value)"/></label>' +
          '<label class="ui-field"><span>Pause</span><input type="number" placeholder="Min" min="' + protPauseMin(p) + '" value="' + (p.pause || '0') + '" oninput="updateProtPersonnel(' + i + ', \'pause\', this.value)" onchange="protClampPause(' + i + ', this)"/></label>' +
        '</div>') +
        // Always present (hidden when the break is enough), toggled by protPauseHint without a re-render
        '<div class="prot-pause-warn" id="prot-pwarn-' + i + '"' + (protShortBreaks([p]).length ? '' : ' hidden') + '>' + protPauseHintText(p) + '</div>' +
        (protCanRateStaff(p) ? protStaffRatingHtml(p, i) : '') +
        // A plain link opens reliably in iOS/Android PWAs, a window.open after the save would be popup-blocked
        (p.pos === 'Zenjob' ? '<a class="ui-btn" href="' + PROT_ZENJOB_RATE_URL + '" target="_blank" rel="noopener" style="margin-bottom:8px;">Bei Zenjob bewerten ↗</a>' : '') +
        '<button type="button" class="ui-btn ui-btn-danger prot-remove" onclick="removeProtPersonnel(' + i + ')">Person entfernen</button>' +
      '</div>' +
    '</div>';
  }).join('');
}

// Resolves a typed personnel name to a registered user (exact match first,
// then unique substring match). Unresolved names are kept as free text and
// stored like an Aushilfe (temp_worker_name) — the warning under the field
// makes that visible.
function onProtPersonnelName(idx, val) {
  var typed = (val || '').trim();
  var lower = typed.toLowerCase();
  var exact = appUsers.filter(function(u) { return (u.full_name || '').toLowerCase() === lower; });
  var partial = typed.length >= 3 ? appUsers.filter(function(u) { return (u.full_name || '').toLowerCase().includes(lower); }) : [];
  var match = exact.length === 1 ? exact[0] : (partial.length === 1 ? partial[0] : null);
  if (!match && protNameAliases[lower]) match = appUsers.find(function(u) { return u.id === protNameAliases[lower]; }) || null; // remembered spelling
  var row = protState.personnel[idx];
  if (!row) return;
  var userId = match ? match.id : '';
  var name = match ? (match.full_name || match.email) : typed;
  // Also fires on blur: nothing changed → leave the DOM alone (a rebuild would destroy the field just tapped)
  if (row.userId === userId && row.name === name) return;
  row.userId = userId;
  row.name = name;
  if (match) { row.fest = !!match.is_fest; row.type = match.employment_type || null; } // kept on the row for offline saves
  else { delete row.fest; row.type = null; }
  delete row.legacy; // another person: their own type applies
  // Another person may be under 18 → stricter legal break; an extended pause stays
  var pm = protPauseMin(row);
  if (row.start && row.end && (parseInt(row.pause, 10) || 0) < pm) { row.pause = String(pm); setTimeout(renderProtPersonnelAfterPicker, 0); }
  // Update only this row; renderProtPersonnel() would rebuild all inputs and drop the keyboard
  var title = document.getElementById('prot-pname-' + idx);
  if (title) title.textContent = row.name || row.tempName || 'Ohne Name';
  var unreg = document.getElementById('prot-punreg-' + idx);
  if (unreg) unreg.style.display = (!row.isTemp && !row.userId && row.name) ? '' : 'none';
  var inp = document.getElementById('prot-pn-' + idx);
  if (inp && match && inp.value !== name && document.activeElement !== inp) inp.value = name;
  saveProtDraft();
  calcProtCosts();
}

// iOS fires `input` on every wheel tick; rebuilding the list then destroys the open time picker.
// While a time field in the list has focus, wait for blur before re-rendering.
function renderProtPersonnelAfterPicker() {
  var el = document.activeElement;
  var list = document.getElementById('prot-personnel-list');
  if (el && el.type === 'time' && list && list.contains(el)) {
    if (!el._protRenderPending) {
      el._protRenderPending = true;
      el.addEventListener('blur', function() { renderProtPersonnel(); }, { once: true });
    }
    return;
  }
  renderProtPersonnel();
}

// Fotos: up to 8 per protocol, shrunk on the phone and uploaded at once to the private bucket
// protocol-photos; the protocol keeps only the paths (protocols.photos), so a draft stays small. Needs internet.
// shortcut: a photo removed again, or one of a protocol never sent, stays in the bucket; add a cleanup job if that grows
var PROT_PHOTO_MAX = 8, PROT_PHOTO_BUCKET = 'protocol-photos', _protPhotoUrls = {}, _protPhotoBusy = false;

function protPhotoPath(now, id) { return now.toISOString().slice(0, 7) + '/' + id + '.jpg'; }

// Longest side at most `max` px (never enlarged), JPEG 80 %
function protResizePhoto(file, max) {
  return new Promise(function(resolve, reject) {
    var img = new Image(), url = URL.createObjectURL(file);
    img.onload = function() {
      var k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob(function(b) { b ? resolve(b) : reject(new Error('Foto konnte nicht verkleinert werden')); }, 'image/jpeg', 0.8);
    };
    img.onerror = function() { URL.revokeObjectURL(url); reject(new Error('Kein lesbares Bild')); };
    img.src = url;
  });
}

function protPickPhoto() {
  if ((protState.photos || []).length >= PROT_PHOTO_MAX) { showToast('Höchstens ' + PROT_PHOTO_MAX + ' Fotos pro Protokoll.', 'danger'); return; }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) { showToast('Fotos gehen nur mit Internet.', 'danger'); return; }
  var inp = document.getElementById('prot-photo-file');
  if (inp) inp.click();
}

async function protAddPhotos(input) {
  var files = [].slice.call(input.files || []);
  input.value = '';
  if (!files.length || _protPhotoBusy) return;
  protState.photos = protState.photos || [];
  var room = PROT_PHOTO_MAX - protState.photos.length;
  if (files.length > room) showToast('Höchstens ' + PROT_PHOTO_MAX + ' Fotos: ' + (room > 0 ? 'nur die ersten ' + room + ' werden genommen.' : 'keins mehr möglich.'), 'danger');
  files = files.slice(0, Math.max(0, room));
  _protPhotoBusy = true;
  renderProtPhotos();
  var failed = 0;
  for (var i = 0; i < files.length; i++) {
    try {
      var blob = await protResizePhoto(files[i], 1600), path = protPhotoPath(new Date(), crypto.randomUUID());
      var up = await supabaseClient.storage.from(PROT_PHOTO_BUCKET).upload(path, blob, { contentType: 'image/jpeg' });
      if (up.error) throw up.error;
      protState.photos.push(path);
      _protPhotoUrls[path] = URL.createObjectURL(blob);
    } catch (e) { console.error('Foto hochladen:', e); failed++; }
  }
  _protPhotoBusy = false;
  if (failed) showToast(failed === 1 ? 'Ein Foto wurde nicht hochgeladen. Prüf deine Verbindung.' : failed + ' Fotos wurden nicht hochgeladen.', 'danger');
  saveProtDraft();
  renderProtPhotos();
}

function protRemovePhoto(i) {
  if (!confirm('Foto aus dem Protokoll entfernen?')) return;
  protState.photos.splice(i, 1);
  saveProtDraft();
  renderProtPhotos();
}

async function renderProtPhotos() {
  var box = typeof document !== 'undefined' && document.getElementById && document.getElementById('prot-photos');
  if (!box) return;
  var list = protState.photos || [], missing = list.filter(function(p) { return !_protPhotoUrls[p]; });
  if (missing.length && typeof supabaseClient !== 'undefined') {
    try {
      var s = await supabaseClient.storage.from(PROT_PHOTO_BUCKET).createSignedUrls(missing, 3600);
      (s.data || []).forEach(function(d, i) { if (d && d.signedUrl) _protPhotoUrls[missing[i]] = d.signedUrl; });
    } catch (e) { console.warn('Fotos laden:', e); }
  }
  box.innerHTML = list.map(function(p, i) {
    var url = _protPhotoUrls[p];
    return '<div class="prot-photo">' + (url ? '<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener"><img src="' + escapeHtml(url) + '" alt="Foto ' + (i + 1) + '" loading="lazy"></a>' : '<span class="ui-sub">offline</span>') +
      '<button type="button" class="prot-photo-x" aria-label="Foto ' + (i + 1) + ' entfernen" onclick="protRemovePhoto(' + i + ')">×</button></div>';
  }).join('') + (_protPhotoBusy ? '<div class="prot-photo prot-photo-busy"><span class="ui-sub">lädt…</span></div>' : '');
  var btn = document.getElementById('prot-photo-btn');
  if (btn) { btn.disabled = _protPhotoBusy; btn.lastChild.textContent = ' Foto hinzufügen' + (list.length ? ' (' + list.length + '/' + PROT_PHOTO_MAX + ')' : ''); }
}

function protPauseHintText(p) {
  return 'Gesetzlich mind. ' + protPauseMin(p) + ' min Pause bei dieser Arbeitszeit. Kürzer geht nicht, nur länger.';
}
// The break is set automatically and can only be made longer: below the legal minimum → back to it.
// On change, not on input, so typing "45" is not cut off at "4".
function protClampPause(i, el) {
  var p = protState.personnel[i];
  if (i === 0) _protPauseSync = null; // the AL's break is typed: the next edit picks its rows afresh
  if (!p) return;
  var min = protPauseMin(p);
  if ((parseInt(p.pause, 10) || 0) < min) {
    updateProtPersonnel(i, 'pause', String(min));
    if (el) el.value = min;
    showToast('Pause mind. ' + min + ' min. Länger geht, kürzer nicht.', 'info');
  }
}
function protPauseHint(i) {
  var el = document.getElementById('prot-pwarn-' + i), p = protState.personnel[i];
  if (!el || !p) return;
  var short = protShortBreaks([p]).length > 0;
  el.hidden = !short;
  if (short) el.textContent = protPauseHintText(p);
}

// Break after new times (B2, Crewcatering): a break someone made longer than the legal minimum stays (never below the
// new minimum); one that was just the minimum follows the new times. cur/oldMin/newMin in minutes.
function protExtendedPause(cur, oldMin, newMin) {
  cur = parseInt(cur, 10) || 0;
  return cur > oldMin ? Math.max(cur, newMin) : newMin;
}
var _protPauseSync = null;
function protRowMin(p, start, end) { return protPauseMin({ start: start, end: end, userId: p.userId }); }

function updateProtPersonnel(idx, field, val) {
  // Old AL times, tracked separately: an end must never be compared with other rows' start (or vice versa)
  var oldStart = protState.personnel[idx].start, oldEnd = protState.personnel[idx].end, oldPause = protState.personnel[idx].pause;
  var oldMin = protPauseMin(protState.personnel[idx]);
  protState.personnel[idx][field] = val;
  
  if (field === 'userId') {
    var u = appUsers.find(x => x.id === val);
    if (u) { protState.personnel[idx].name = u.full_name || u.email; protState.personnel[idx].fest = !!u.is_fest; protState.personnel[idx].type = u.employment_type || null; }
    else { delete protState.personnel[idx].fest; protState.personnel[idx].type = null; }
    delete protState.personnel[idx].legacy;
    var defPos = u && protState.personnel[idx].pos === 'MA' ? protDefaultFunction(u) : null; // only AL / only Fahrer → that function
    if (defPos) { protState.personnel[idx].pos = defPos; renderProtPersonnel(); }
  }
  if (field === 'pos') { // another function: the person's current type applies
    delete protState.personnel[idx].legacy;
    protState.personnel[idx].type = null;
  }
  if (field === 'tempName') {
    protState.personnel[idx].name = val;
  }
  // Did not work: no times (no shift, no cost). Back to erschienen: the AL's times as a start
  if (field === 'att') {
    var row = protState.personnel[idx];
    if (protIsAbsent(row)) { row.start = ''; row.end = ''; row.pause = '0'; }
    else if (!row.start && !row.end && idx > 0 && protState.personnel[0]) {
      row.start = protState.personnel[0].start || ''; row.end = protState.personnel[0].end || '';
      row.pause = String(protPauseMin(row)); // the absence set it to 0
    }
    if (!val) delete row.att;
    renderProtPersonnel();
    calcProtCosts();
  }
  if (field === 'pos' || field === 'isTemp') renderProtPersonnel();

  // Auto-pause calculation (another person may be under 18 → other break)
  if (field === 'start' || field === 'end' || field === 'userId') {
    var v = timeToMins(protState.personnel[idx].start);
    var b = timeToMins(protState.personnel[idx].end);
    var effB = (b !== null && v !== null && b < v) ? b + 1440 : b;
    if (v !== null && b !== null && effB > v) {
      protState.personnel[idx].pause = field === 'userId' ? autoPause(effB - v, protMinor(protState.personnel[idx].userId))
        : protExtendedPause(protState.personnel[idx].pause, oldMin, protPauseMin(protState.personnel[idx]));
      renderProtPersonnelAfterPicker();
    }
    
    if (idx === 0 && field !== 'userId') protAutoNight();
    // Time sync: if AL (index 0) changes, update others if they are empty or matched old AL time
    if (idx === 0 && field !== 'userId') {
      protState.personnel.forEach(function(p, i) {
        if (i === 0 || protIsAbsent(p)) return;
        var pMin = protRowMin(p, p.start, p.end), before = p.start + '|' + p.end;
        if (!p.start || (field === 'start' && p.start === oldStart)) p.start = protState.personnel[0].start;
        if (!p.end || (field === 'end' && p.end === oldEnd)) p.end = protState.personnel[0].end;
        var pv = timeToMins(p.start), pb = timeToMins(p.end);
        var effPb = (pb !== null && pv !== null && pb < pv) ? pb + 1440 : pb;
        // only rows whose times followed the AL: a deliberately short pause on an untouched row stays
        if (pv !== null && pb !== null && effPb > pv && before !== p.start + '|' + p.end) p.pause = protExtendedPause(p.pause, pMin, protPauseMin(p));
      });
      renderProtPersonnelAfterPicker();
    }
  }
  // A longer AL break (e.g. Crewcatering) goes to everyone who had the same break as the AL, never below their minimum
  // (rows picked at the first keystroke, so typing "6" → "60" keeps the same rows)
  if (field === 'pause' && idx === 0 && String(val) !== String(oldPause)) {
    if (!_protPauseSync) _protPauseSync = protState.personnel.map(function(p, i) {
      return i > 0 && !protIsAbsent(p) && String(p.pause || '0') === String(oldPause || '0') ? i : -1;
    }).filter(function(i) { return i > 0; });
    _protPauseSync.forEach(function(i) {
      var p = protState.personnel[i];
      if (p) p.pause = String(Math.max(parseInt(val, 10) || 0, protPauseMin(p)));
    });
    renderProtPersonnelAfterPicker();
  }
  var sum = document.getElementById('prot-psum-' + idx);
  if (sum) sum.textContent = protPersonSummary(protState.personnel[idx]);
  // break hint: this row, and every row when the AL's times were copied to the others
  (idx === 0 ? protState.personnel.map(function(_, i) { return i; }) : [idx]).forEach(protPauseHint);
  var title = document.getElementById('prot-pname-' + idx);
  if (title) title.textContent = protState.personnel[idx].name || protState.personnel[idx].tempName || 'Ohne Name';

  saveProtDraft();
  calcProtCosts();
}

// Categories
function renderProtCategories() {
  var list = document.getElementById('prot-categories-list');
  if (!list) return;
  list.innerHTML = PROT_CATEGORIES_CONFIG.map(function(cat) {
    var state = protState.categories[cat.id];
    var active = state.active;
    var hussenFields = '';
    if (cat.id === 'stoffe') {
      hussenFields = '<div class="ui-label" style="margin:12px 2px 6px;">Rücklauf Estrel-Hussen</div>' +
        '<div class="stunden-grid">' +
          '<label class="ui-field"><span>Stück geliefert</span><input type="number" placeholder="0" value="' + (state.hussenDelivered || '') + '" oninput="updateProtCategory(\'' + cat.id + '\', \'hussenDelivered\', this.value)"/></label>' +
          '<label class="ui-field"><span>Stück zurück (gezählt)</span><input type="number" placeholder="0" value="' + (state.hussenReturned || '') + '" oninput="updateProtCategory(\'' + cat.id + '\', \'hussenReturned\', this.value)"/></label>' +
        '</div>';
    }
    return '<div class="ui-card prot-cat' + (active ? '' : ' prot-cat-off') + '">' +
      '<label class="prot-cat-head"><span class="ui-row-title">' + escapeHtml(cat.label) + '</span>' +
        '<span class="ui-sub">' + (active ? 'vorhanden' : 'nicht vorhanden') + '</span>' +
        '<input type="checkbox" class="ui-switch" ' + (active ? 'checked' : '') + ' onchange="toggleProtCategory(\'' + cat.id + '\')" aria-label="' + escapeHtml(cat.label) + ' vorhanden"/></label>' +
      (active
        ? '<div class="ui-field" style="margin-top:10px;"><span>Zustand</span><div class="ui-seg prot-action-seg">' +
            ['okay', 'unsauber', 'beschädigt', 'unvollständig'].map(function(s) {
              return '<button type="button" class="' + (state.status === s ? 'active' : '') + '" onclick="updateProtCategory(\'' + cat.id + '\', \'status\', \'' + s + '\')">' + s + '</button>';
            }).join('') +
          '</div></div>' +
          '<label class="ui-field"><span>Anmerkungen</span><input type="text" placeholder="Details, falls nötig" value="' + escapeHtml(state.note || '') + '" oninput="updateProtCategory(\'' + cat.id + '\', \'note\', this.value)"/></label>' +
          hussenFields
        : '') +
    '</div>';
  }).join('');
}

function toggleProtCategory(id) {
  protState.categories[id].active = !protState.categories[id].active;
  renderProtCategories();
  saveProtDraft();
}

function updateProtCategory(id, field, val) {
  protState.categories[id][field] = val;
  if (field === 'status') renderProtCategories();
  saveProtDraft();
}

// Calculations
// Driver cost of a transport: hours × rate of position "Fahrer" (fest/frei and personal rate for a registered
// driver, else "Fahrer frei"). null without hours (old rows) or without a driver. Shared with the dashboard.
function protDriverCost(t, users) {
  var hrs = parseFloat(t.hours);
  if (!(hrs > 0) || (!t.driverUserId && !(t.driver || '').trim())) return null;
  var basePos = protBasePos({ pos: 'Fahrer', userId: t.driverUserId || '' }, users);
  var custom = t.driverUserId ? getEffectivePersonnelRate(basePos, t.driverUserId) : undefined;
  var rate = (typeof custom === 'number' && custom > 0) ? custom : personnelRate(basePos);
  return { hrs: hrs, rate: rate, amount: hrs * rate };
}

// Cost lines of a protocol: one per transport, driver (with hours) and per person with valid times; total = their sum
function protCostLines(state, date, holiday) {
  var lines = [];
  (state.transports || []).forEach(function(t) {
    lines.push({ label: (t.type || 'Fahrzeug') + (t.night ? ' (Nacht)' : ''), amount: calcTransportCost(t.type, date, t.cost, t.night) });
    var drv = protDriverCost(t, appUsers);
    if (drv) lines.push({ label: 'Fahrer ' + ((t.driver || '').trim() || 'ohne Name'), amount: drv.amount });
  });
  (state.personnel || []).forEach(function(p) {
    if (protIsAbsent(p)) return;
    var v = timeToMins(p.start), b = timeToMins(p.end), pa = parseInt(p.pause) || 0;
    var effB = (b !== null && v !== null && b < v) ? b + 1440 : b;
    if (v !== null && b !== null && effB > v) {
      var basePos = protBasePos(p, appUsers);
      var customRate = (!p.isTemp && p.userId) ? getEffectivePersonnelRate(basePos, p.userId, date) : undefined;
      var amount = 0;
      calcSplitShiftCosts(basePos, date, holiday, v, effB, pa, customRate).forEach(function(c) { amount += c.hrs * c.rate; });
      lines.push({ label: (p.name || p.tempName || 'Person') + ' (' + (p.pos || '') + ')', amount: amount });
    }
  });
  var total = 0;
  lines.forEach(function(l) { total += l.amount; });
  return { lines: lines, total: total };
}

var protLastCost = { lines: [], total: 0 };
// The state the cost lines are built from: AppDev never charges transports
function protCostState(state, action) { return protIsAppDev(action) ? Object.assign({}, state, { transports: [] }) : state; }

function calcProtCosts() {
  // Read date and holiday directly from the DOM so live edits are reflected
  var dateEl    = document.getElementById('prot-date');
  var holidayEl = document.getElementById('prot-isholiday');
  var currentDate    = (dateEl && dateEl.value)       ? dateEl.value    : (protState.date    || localDateStr());
  var currentHoliday = (holidayEl)                    ? holidayEl.checked : (protState.holiday || false);

  protLastCost = protCostLines(protCostState(protState, protCurrentAction()), currentDate, currentHoliday);
  var el = document.getElementById('prot-total-cost');
  if (el) el.textContent = protLastCost.total.toFixed(2).replace('.', ',');
}

// Tapping the cost in the action bar: the breakdown of the current calculation
function openProtCostSheet() {
  if (!canSeeCosts(currentUser)) return; // AL/MA: no rates (bar is hidden too)
  calcProtCosts();
  var fmt = function(n) { return n.toFixed(2).replace('.', ',') + ' €'; };
  var m = document.getElementById('prot-cost-modal');
  if (!m) {
    m = document.createElement('div');
    m.id = 'prot-cost-modal';
    m.className = 'sig-modal ui-sheet';
    m.style.setProperty('--sheet-w', '480px');
    m.innerHTML = '<div class="sig-modal-inner"></div>';
    m.addEventListener('click', function(e) { if (e.target === m) m.classList.remove('open'); });
    document.body.appendChild(m);
  }
  m.firstChild.innerHTML =
    '<div class="ui-sheet-head"><h3 class="ui-title" style="font-size:18px;">Nachkalkulation</h3>' +
      '<button type="button" class="ui-icon-btn" aria-label="Schließen" onclick="document.getElementById(\'prot-cost-modal\').classList.remove(\'open\')">' +
      '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>' +
    (protLastCost.lines.length
      ? protLastCost.lines.map(function(l) { return '<div class="prot-cost-line"><span>' + escapeHtml(l.label) + '</span><b>' + fmt(l.amount) + '</b></div>'; }).join('')
      : '<div class="ui-sub">Noch keine Kosten: Transport oder Personal mit Zeiten eintragen.</div>') +
    '<div class="prot-cost-line prot-cost-total"><span>Gesamt</span><b>' + fmt(protLastCost.total) + '</b></div>' +
    '<div class="ui-sub" style="margin-top:8px;">Logistik + Personal, mit den aktuellen Sätzen.</div>';
  m.classList.add('open');
}

// SECTIONS: navigation chips with check marks; hints only, Senden stays allowed
var PROT_SECTIONS = [['basis', 'Basis'], ['transport', 'Transport'], ['equipment', 'Equipment'], ['personal', 'Personal'], ['vorkommnisse', 'Vorkommnisse'], ['unterschrift', 'Unterschrift']];
var PROT_ACTIONS = ['Aufbau', 'Teilaufbau', 'Umbau', 'Teilabbau', 'Abbau'];
// AppDev: a reduced protocol for work on the app itself; only the developer's accounts (live, testing) see the option (UI-only gate)
var PROT_APPDEV_USER_IDS = ['4e71084c-4942-4565-ade5-974a0c3480f4', '977135e4-9029-4efc-a778-33cae8f29237'];
function protIsAppDev(action) { return action === 'AppDev'; }
function protAppDevAllowed(userId) { return !!userId && PROT_APPDEV_USER_IDS.indexOf(userId) !== -1; }
// Which of PROT_SECTIONS the form shows: a Zusatzauftrag has no transport/personal, AppDev no transport/equipment
function protVisibleSectionIds(action, side) {
  return PROT_SECTIONS.map(function(s) { return s[0]; }).filter(function(id) {
    if (side && (id === 'transport' || id === 'personal')) return false;
    return !(protIsAppDev(action) && (id === 'transport' || id === 'equipment'));
  });
}
function protCurrentAction() { var el = document.getElementById('prot-action'); return el ? el.value : ''; }
// AppDev renames the two notes (incidents = was ist neu, feedback = woran gearbeitet) and hides the damages field
var PROT_NOTE_LABELS = {
  damages: ['Beschädigungen / Mängel', null],
  incidents: ['Besondere Vorkommnisse', 'Was ist neu in der App'],
  feedback: ['Feedback zur Location / Sonstiges', 'Woran ich gearbeitet habe']
};
function protApplyAppDevLabels() {
  var dev = protIsAppDev(protCurrentAction());
  Object.keys(PROT_NOTE_LABELS).forEach(function(k) {
    var ta = document.getElementById('prot-' + k), label = ta && ta.closest('label');
    if (!label) return;
    var span = label.querySelector('span'), names = PROT_NOTE_LABELS[k];
    label.style.display = dev && !names[1] ? 'none' : '';
    if (span) span.textContent = dev && names[1] ? names[1] : names[0];
  });
}
// Shows the AppDev button for allowed accounts; anyone else (e.g. a draft left on a shared phone) falls back to Aufbau
function protApplyAppDevUi() {
  var ok = protAppDevAllowed(typeof currentUser !== 'undefined' && currentUser ? currentUser.id : null);
  var btn = document.querySelector('#prot-action-seg button[data-value="AppDev"]');
  if (btn) { btn.hidden = !ok; btn.style.display = ok ? '' : 'none'; } // inline style: a button rule could override [hidden]
  var sel = document.getElementById('prot-action');
  if (sel && !ok && protIsAppDev(sel.value) && !(protState && protState.editingId)) { sel.value = 'Aufbau'; renderProtSectionNav(); }
}
var protTransportOpened = false;

// state = protState; basis = {event, date, alId}; opened = {transport} (section looked at, "bewusst keiner")
function protSectionStatus(state, basis, opened) {
  basis = basis || {}; opened = opened || {};
  var cats = state.categories || {};
  return {
    basis: !!(basis.event && basis.date && basis.alId),
    transport: !!state.sideOf || (state.transports || []).length > 0 || !!opened.transport,
    equipment: Object.keys(cats).every(function(k) { return !cats[k].active || !!cats[k].status; }),
    personal: !!state.sideOf || (state.personnel || []).some(function(p) { return p.start && p.end; }),
    vorkommnisse: true,
    unterschrift: !!state.signature
  };
}

function protBasisValues() {
  var v = function(id) { return (document.getElementById(id) || {}).value || ''; };
  return { event: v('prot-event'), date: v('prot-date'), alId: v('prot-al') || protState.alId || '' };
}

function renderProtSectionNav() {
  var nav = document.getElementById('prot-section-nav');
  if (!nav) return;
  var st = protSectionStatus(protState, protBasisValues(), { transport: protTransportOpened });
  var side = !!protState.sideOf || protSideOn();
  var visIds = protVisibleSectionIds(protCurrentAction(), side);
  var vis = PROT_SECTIONS.filter(function(s) { return visIds.indexOf(s[0]) !== -1; });
  var step = protStepState(vis.map(function(s) { return s[0]; }), protStep);
  protStep = vis[step.index][0];
  nav.innerHTML = vis.map(function(s, i) {
    var cur = s[0] === protStep;
    return '<button type="button" class="ui-chip' + (st[s[0]] ? ' ui-chip-on' : '') + (cur ? ' prot-step-cur' : '') + '"' + (cur ? ' aria-current="step"' : '') +
      ' onclick="scrollProtSection(\'' + s[0] + '\')"><span class="prot-step-n">' + (st[s[0]] && !cur ? uiIcon('check') : (i + 1)) + '</span>' + s[1] + '</button>';
  }).join('');
  protApplyStep(step);
  var pill = document.getElementById('prot-sig-pill');
  if (pill) {
    pill.className = 'ui-pill ' + (protState.signature ? 'ui-pill-ok' : 'ui-pill-warn');
    pill.textContent = protState.signature ? 'unterschrieben' : 'fehlt';
  }
}

// Werkstatt step 3: the form is a step-by-step flow, one section at a time (the others stay in the DOM, only hidden,
// so drafts, validation and saving work as before). The chips jump to any step; Senden sits on the last step.
var protStep = 'basis', _protStepAt = 0;
function protStepState(ids, current) {
  var i = Math.max(0, ids.indexOf(current));
  return { index: i, total: ids.length, first: i === 0, last: i === ids.length - 1, prev: i > 0 ? ids[i - 1] : null, next: i < ids.length - 1 ? ids[i + 1] : null };
}
function protApplyStep(step) {
  var scroll = document.getElementById('prot-scroll');
  if (!scroll || !scroll.classList) return;
  scroll.classList.add('prot-stepped');
  PROT_SECTIONS.forEach(function(s) {
    var el = document.getElementById('prot-sec-' + s[0]);
    if (el) el.classList.toggle('prot-step-on', s[0] === protStep);
  });
  var back = document.getElementById('prot-back-btn'), next = document.getElementById('prot-next-btn');
  if (back) back.style.display = step.first ? 'none' : '';
  if (next) next.textContent = step.last ? 'Senden' : 'Weiter';
  var count = document.getElementById('prot-step-count');
  if (count) count.textContent = 'Schritt ' + (step.index + 1) + ' von ' + step.total;
}
function protGoStep(id) {
  protStep = id;
  _protStepAt = Date.now();
  if (id === 'transport') protTransportOpened = true;
  renderProtSectionNav();
  var scroll = document.getElementById('prot-scroll');
  if (scroll) scroll.scrollTop = 0;
  var cur = document.querySelector('#prot-section-nav .prot-step-cur');
  if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest', inline: 'center' });
}
function protCurrentStep() {
  var side = !!protState.sideOf || protSideOn();
  var ids = protVisibleSectionIds(protCurrentAction(), side);
  return protStepState(ids, protStep);
}
function protStepBack() { var s = protCurrentStep(); if (s.prev) protGoStep(s.prev); }
// The same button turns from Weiter into Senden: a tap within 500 ms of a step change (double tap) does not send
function protNextOrSend() {
  var s = protCurrentStep();
  if (!s.last) { protGoStep(s.next); return; }
  if (Date.now() - _protStepAt < 500) return;
  saveProtokoll();
}
// Kept for older callers (chips, links): jumping to a section means opening its step
function scrollProtSection(id) { protGoStep(id); }

// Aktion as a segmented control; the hidden #prot-action select stays the data source
function syncProtActionSeg() {
  protApplyAppDevUi();
  protApplyAppDevLabels();
  var sel = document.getElementById('prot-action'), seg = document.getElementById('prot-action-seg');
  if (!sel || !seg) return;
  seg.querySelectorAll('button').forEach(function(b) { b.classList.toggle('active', b.dataset.value === sel.value); });
}

function setProtAction(v) {
  var sel = document.getElementById('prot-action');
  if (!sel) return;
  sel.value = v;
  sel.dispatchEvent(new Event('change'));
  syncProtActionSeg();
  protApplyAppDevLabels();
  renderProtSectionNav();
  calcProtCosts();
  if (protState.shortages !== null && protState.shortages !== undefined) refreshProtShortages();
}

// Fehlmengen laut Auftrag (from Material abhaken, js/material.js)
// protState.shortages: null = not looked at yet, [] = nothing missing, else [{name, soll, ist, fehlt, note}]
function renderProtShortages() {
  var box = typeof document !== 'undefined' && document.getElementById && document.getElementById('prot-shortages');
  if (!box) return;
  var list = protState.shortages;
  box.innerHTML = Array.isArray(list) && list.length
    ? '<div class="ui-card"><div class="ui-row-title">Fehlmengen laut Auftrag</div>' +
        (protState.shortagesSource ? '<div class="ui-sub">aus ' + escapeHtml(protState.shortagesSource) + ', wird mit dem Protokoll gespeichert</div>' : '') +
        list.map(function(s) { return '<div class="prot-shortage-line">' + escapeHtml(mcShortageText(s)) + '</div>'; }).join('') + '</div>'
    : (Array.isArray(list) ? '<div class="ui-sub" style="margin:2px 2px 8px;">Keine Fehlmengen aus „Material abhaken“.</div>' : '');
}

var _protShortSeq = 0;
async function refreshProtShortages(timeoutMs) {
  if (typeof mcLoadShortages !== 'function') return;
  var val = function(id) { return ((document.getElementById(id) || {}).value || '').trim(); };
  var seq = ++_protShortSeq;
  var load = mcLoadShortages(protJobNo(val('prot-job')), val('prot-date'), val('prot-event'), mcPhaseOf(val('prot-action')));
  var res = timeoutMs ? await Promise.race([load, new Promise(function(r) { setTimeout(function() { r(null); }, timeoutMs); })]) : await load;
  if (seq !== _protShortSeq || !res) return;
  protState.shortages = res.items;
  protState.shortagesSource = res.source;
  renderProtShortages();
}

function openProtMaterialCheck() {
  if (typeof openMaterialCheckForProtocol === 'function') openMaterialCheckForProtocol();
}

// Textareas grow with their content
function growProtText(el) {
  el.style.height = 'auto';
  el.style.height = Math.max(72, el.scrollHeight) + 'px';
}

// Persistence
function saveProtDraft() {
  protRenderRestart();
  // Offline start: the AL/PL selects are still empty → keep the known ids instead of storing ''
  var usersLoaded = appUsers.length > 0;
  var alId = protSelectedId((document.getElementById('prot-al') || {}).value, protState.alId, usersLoaded) || '';
  var plId = protSelectedId((document.getElementById('prot-pl') || {}).value, protState.plId, usersLoaded) || '';
  // The selects change without touching the state; the next populateAlPlSelects must not switch back
  protState.alId = alId || null;
  protState.plId = plId || null;
  var data = {
    ownerId: protDraftOwner(),
    event: (document.getElementById('prot-event') || {}).value || '',
    location: (document.getElementById('prot-location') || {}).value || '',
    jobNo: (document.getElementById('prot-job') || {}).value || '',
    date: (document.getElementById('prot-date') || {}).value || '',
    holiday: (document.getElementById('prot-isholiday') || {}).checked || false,
    action: (document.getElementById('prot-action') || {}).value || 'Aufbau',
    al: alId,
    pl: plId,
    alId: alId,
    plId: plId,
    alName: protState.alName || '', // name of a person who is no longer in the select (see protPersonOptionsHtml)
    plName: protState.plName || '',
    damages: (document.getElementById('prot-damages') || {}).value || '',
    incidents: (document.getElementById('prot-incidents') || {}).value || '',
    feedback: (document.getElementById('prot-feedback') || {}).value || '',
    transports: protState.transports,
    personnel: protState.personnel,
    categories: protState.categories,
    signature: protState.signature,
    editingId: protState.editingId || null,
    editingLocalId: protState.editingLocalId || null,
    sideOf: protState.sideOf || null,
    photos: protState.photos || [],
    photosLoaded: !!protState.photosLoaded, // the edited protocol had photos: removing them all must reach the server
    savedAt: new Date().toISOString()
  };
  localStorage.setItem('luebbert_protokoll_draft', JSON.stringify(data));
  updateTopBarSub();
  renderProtSectionNav();
  syncProtActionSeg();
}

// Owner for the stored draft; before the login is restored the previous owner is kept
function protDraftOwner() {
  if (typeof currentUser !== 'undefined' && currentUser) return currentUser.id;
  try { return (JSON.parse(localStorage.getItem('luebbert_protokoll_draft') || '{}') || {}).ownerId || null; }
  catch (e) { return null; }
}

// Empties the form state and fields without touching localStorage (used when a foreign draft is discarded)
function resetProtFormState() {
  protStep = 'basis';
  protState = { transports: [], personnel: [], categories: {}, alId: null, plId: null, editingId: null, editingLocalId: null, signature: null, sideOf: null, shortages: null, photos: [] };
  protOpenRows = {};
  renderProtShortages();
  renderProtPhotos();
  ['prot-event', 'prot-location', 'prot-job', 'prot-date', 'prot-damages', 'prot-incidents', 'prot-feedback', 'prot-al', 'prot-pl'].forEach(function(id) {
    var el = document.getElementById(id);
    if (el) el.value = '';
  });
  var act = document.getElementById('prot-action');
  if (act) act.value = 'Aufbau';
  var hol = document.getElementById('prot-isholiday');
  if (hol) hol.checked = false;
}

function loadProtDraft() {
  var saved = localStorage.getItem('luebbert_protokoll_draft');
  if (!saved) return false;
  try {
    var data = JSON.parse(saved);
    // Shared device: another user's draft (incl. its editingId) must never be sent under this login
    var uid = (typeof currentUser !== 'undefined' && currentUser) ? currentUser.id : null;
    if (!protDraftBelongsTo(data, uid)) {
      localStorage.removeItem('luebbert_protokoll_draft');
      resetProtFormState();
      return false;
    }
    if (document.getElementById('prot-event')) document.getElementById('prot-event').value = data.event || '';
    if (document.getElementById('prot-location')) document.getElementById('prot-location').value = data.location || '';
    if (document.getElementById('prot-job')) document.getElementById('prot-job').value = data.jobNo || '';
    if (document.getElementById('prot-date')) document.getElementById('prot-date').value = data.date || '';
    if (document.getElementById('prot-isholiday')) document.getElementById('prot-isholiday').checked = data.holiday || false;
    if (document.getElementById('prot-action')) document.getElementById('prot-action').value = data.action || 'Aufbau';
    protState.alId = data.alId || data.al || '';
    protState.plId = data.plId || data.pl || '';
    protState.alName = data.alName || '';
    protState.plName = data.plName || '';
    if (document.getElementById('prot-damages')) document.getElementById('prot-damages').value = data.damages || '';
    if (document.getElementById('prot-incidents')) document.getElementById('prot-incidents').value = data.incidents || '';
    if (document.getElementById('prot-feedback')) document.getElementById('prot-feedback').value = data.feedback || '';
    
    protState.transports = data.transports || [];
    protState.personnel = data.personnel || [];
    protOpenRows = {}; // rows of the previous form must not stay open on the loaded one
    protState.categories = data.categories || {};
    protState.signature = data.signature || null;
    protState.editingId = data.editingId || null;
    protState.editingLocalId = data.editingLocalId || null;
    protState.sideOf = data.sideOf || null;
    protState.photos = Array.isArray(data.photos) ? data.photos : [];
    protState.photosLoaded = !!data.photosLoaded;
    renderProtSide();
    renderProtPhotos();
    return true;
  } catch(e) { console.error("Error loading draft", e); return false; }
}

function clearProtForm(skipConfirm) {
  if (!skipConfirm && !confirm('Gesamtes Protokoll löschen?')) return;
  protStep = 'basis'; // a new protocol starts at step 1
  localStorage.removeItem('luebbert_protokoll_draft');
  protState = { transports: [], personnel: [], categories: {}, alId: null, plId: null };
  protOpenRows = {};

  // Re-hydrate UI without reloading if possible
  document.getElementById('prot-event').value = '';
  document.getElementById('prot-location').value = '';
  if (document.getElementById('prot-job')) document.getElementById('prot-job').value = '';
  document.getElementById('prot-date').value = '';
  if (document.getElementById('prot-isholiday')) document.getElementById('prot-isholiday').checked = false;
  document.getElementById('prot-action').value = 'Aufbau';
  document.getElementById('prot-al').value = '';
  document.getElementById('prot-pl').value = '';
  document.getElementById('prot-damages').value = '';
  document.getElementById('prot-incidents').value = '';
  document.getElementById('prot-feedback').value = '';
  
  addProtTransport();
  addProtPersonnel();
  PROT_CATEGORIES_CONFIG.forEach(function(cat) { protState.categories[cat.id] = { active: true, status: 'okay', note: '' }; });
  renderProtCategories();
  clearProtSig();
  calcProtCosts();
  protState.editingId = null;
  protState.editingLocalId = null;
  protState.sideOf = null;
  var sideSw = document.getElementById('prot-side-on');
  if (sideSw) sideSw.checked = false;
  renderProtSide();
  // Empty again (Formular leeren, after Senden): the job list comes back
  _protPickSkipped = false;
  protRenderPick();
}

// Rows that Senden would skip (no start or no end) although someone filled them in; untouched blank rows don't count
function protIncompleteNames(personnel) {
  return (personnel || []).filter(function(p) {
    var used = p.name || p.tempName || p.start || p.end;
    return used && !protIsAbsent(p) && (!p.start || !p.end);
  }).map(function(p) { return p.name || p.tempName || 'Ohne Name'; });
}

// People who end later than the AL's own row (rule: the AL must explain why). No AL row or AL time → nobody.
// An end before the start counts as the next day (over midnight); a row starting more than 12 h before the AL's
// start belongs to the night after it (AL 18:00–02:00, MA 00:30–03:00).
// Person under 18 (utils.js, loaded with the users)
function protMinor(userId) { return typeof isMinorUser === 'function' && isMinorUser(userId); }

// Rows of people under 18 that break the youth protection rules (6–20 Uhr, at most 8 h, break) → ['Name: nach 20 Uhr, …']
function protMinorWarnings(personnel) {
  if (typeof minorShiftIssues !== 'function') return [];
  return (personnel || []).filter(function(p) { return p.userId && !p.isTemp && protMinor(p.userId) && p.start && p.end; }).map(function(p) {
    var issues = minorShiftIssues(p.start, p.end, parseInt(p.pause, 10) || 0);
    return issues.length ? (p.name || 'Unbekannt') + ': ' + issues.join(', ') : null;
  }).filter(Boolean);
}

// Legal minimum break for a row (ArbZG: over 6 h → 30 min, over 9 h → 45 min; under 18 stricter, utils.js autoPause).
// The break stays editable, but less than this needs a reason when sending (lands in "Vorkommnisse" like "Länger als AL").
function protPauseMin(p) {
  var s = timeToMins(p.start), e = timeToMins(p.end);
  if (s === null || e === null || isNaN(s) || isNaN(e)) return 0;
  if (e === s) return 0; // 08:00–08:00 is a typo, not 24 h
  if (e < s) e += 1440;
  return autoPause(e - s, protMinor(p.userId));
}
var PROT_SHORT_BREAK = 'Pause unter gesetzlichem Minimum';
// → ['Peer 0 min (mind. 30)', …] for rows with both times and less break than the law asks
function protShortBreaks(personnel) {
  return (personnel || []).filter(function(p) { return p.start && p.end && (parseInt(p.pause, 10) || 0) < protPauseMin(p); })
    .map(function(p) { return (p.name || p.tempName || 'Ohne Name') + ' ' + (parseInt(p.pause, 10) || 0) + ' min (mind. ' + protPauseMin(p) + ')'; });
}

var PROT_LONGER_THAN_AL = 'Länger als AL';
function protLongerThanAl(personnel, alId) {
  var alStart = null;
  var endMin = function(p) {
    var s = timeToMins(p.start), e = timeToMins(p.end);
    if (s === null || e === null || isNaN(s) || isNaN(e)) return null;
    if (e < s) e += 1440;
    return alStart !== null && s + 720 < alStart ? e + 1440 : e;
  };
  var al = alId ? (personnel || []).find(function(p) { return p.userId === alId; }) : null;
  var alEnd = al ? endMin(al) : null;
  if (alEnd === null) return [];
  alStart = timeToMins(al.start);
  return personnel.filter(function(p) {
    var e = p !== al ? endMin(p) : null;
    return e !== null && e > alEnd;
  }).map(function(p) { return p.name || p.tempName || 'Ohne Name'; });
}

// PROTOKOLL SAVE (replaces PDF Export)
// Name of a protocol on the server with the same date + action and the same job number (or, without one, the same event); '' if none or offline
async function protFindDuplicate(data) {
  if (typeof supabaseClient === 'undefined' || navigator.onLine === false || !data.date || data.date === '—' || data.action === '—') return '';
  try {
    var res = await supabaseClient.from('protocols').select('job_no, projects(name)').eq('date', data.date).eq('action', data.action);
    if (res.error) return '';
    var hit = (res.data || []).find(function(r) {
      var name = (r.projects && r.projects.name) || '';
      return data.jobNo ? r.job_no === data.jobNo : (!!name && name === data.event);
    });
    return hit ? ((hit.projects && hit.projects.name) || hit.job_no) : '';
  } catch (e) { return ''; }
}

async function saveProtokoll() {
  var side = protState.sideOf || null;
  if (protSideOn() && !side) { protGoStep('basis'); showToast('Bitte das Hauptprotokoll auswählen, bei dem dieser Zusatzauftrag mitlief.', 'danger'); return; }
  var missing = side ? [] : protIncompleteNames(protState.personnel);
  if (missing.length && !confirm('Ohne Start- oder Endzeit: ' + missing.join(', ') + '.\n\n' +
      (missing.length === 1 ? 'Diese Person wird' : 'Diese Personen werden') + ' nicht mitgespeichert und fehlen bei den Stunden. Trotzdem senden?')) return;
  // Reason goes into "Vorkommnisse" (mail, PDF, dashboard); once there, a resend doesn't ask again
  var incEl = document.getElementById('prot-incidents');
  var longer = side ? [] : protLongerThanAl(protState.personnel,
    protSelectedId((document.getElementById('prot-al') || {}).value, protState.alId, appUsers.length > 0));
  if (longer.length && incEl && (incEl.value || '').indexOf(PROT_LONGER_THAN_AL) === -1) {
    var why = prompt(longer.join(', ') + (longer.length === 1 ? ' hat' : ' haben') +
      ' länger gearbeitet als der Aufbauleiter.\n\nBitte kurz begründen (Pflicht):', '');
    if (!why || !why.trim()) { showToast('Ohne Begründung wird nicht gesendet.', 'danger'); return; }
    incEl.value = PROT_LONGER_THAN_AL + ' (' + longer.join(', ') + '): ' + why.trim() +
      (incEl.value.trim() && incEl.value.trim() !== 'nein' ? '\n' + incEl.value.trim() : '');
  }
  var short = side ? [] : protShortBreaks(protState.personnel);
  if (short.length && incEl && (incEl.value || '').indexOf(PROT_SHORT_BREAK) === -1) {
    var whyBreak = prompt('Weniger Pause als gesetzlich vorgeschrieben (über 6 Std. mind. 30 min, über 9 Std. mind. 45 min):\n' + short.join('\n') +
      '\n\nWarum war keine oder weniger Pause möglich? (Pflicht)', '');
    if (!whyBreak || !whyBreak.trim()) { showToast('Ohne Begründung wird nicht gesendet. Oder trag die Pause ein.', 'danger'); return; }
    incEl.value = PROT_SHORT_BREAK + ' (' + short.join(', ') + '): ' + whyBreak.trim() +
      (incEl.value.trim() && incEl.value.trim() !== 'nein' ? '\n' + incEl.value.trim() : '');
  }
  // A protocol without project ends up as "Unbekannt" in the dashboard and the PDF
  if (!side && !((document.getElementById('prot-event') || {}).value || '').trim()) { protGoStep('basis'); showToast('Bitte den Namen des Projekts eintragen.', 'danger'); var evIn = document.getElementById('prot-event'); if (evIn && evIn.focus) evIn.focus(); return; }
  var noComment = side ? [] : protMissingRatingComments(protState.personnel);
  if (noComment.length) { protGoStep('personal'); showToast('Bei ⭐ und 👎 bitte kurz begründen: ' + noComment.join(', '), 'danger'); return; }
  var minorWarn = protMinorWarnings(protState.personnel);
  if (minorWarn.length && !confirm('Unter 18:\n' + minorWarn.join('\n') + '\n\nErlaubt sind nur 6–20 Uhr und höchstens 8 Std am Tag. Trotzdem senden?')) return;
  var jobNo = protJobNo((document.getElementById('prot-job') || {}).value);
  if (!protJobNoValid(jobNo)) { protGoStep('basis'); showToast('Die Projektnummer sieht so aus: 26-0447 (oder mit Auftrag: 26-0447.01). Bitte korrigieren oder leer lassen.', 'danger'); return; }
  calcProtCosts(); // the shown total may be stale (restored draft, rates loaded late)
  var usersLoaded = appUsers.length > 0;
  var alId = protSelectedId((document.getElementById('prot-al') || {}).value, protState.alId, usersLoaded);
  var plId = protSelectedId((document.getElementById('prot-pl') || {}).value, protState.plId, usersLoaded);
  // Before the user list has loaded the name comes from the protocol being edited (never a raw UUID)
  var editedEntry = protState.editingLocalId
    ? JSON.parse(localStorage.getItem('luebbert_protokoll_history') || '[]').find(function(x) { return x.id === protState.editingLocalId; })
    : null;
  var personName = function(id, key) {
    if (!id) return '—';
    var u = appUsers.find(function(u) { return u.id === id; });
    if (u) return u.full_name || u.email || '—';
    return (editedEntry && editedEntry[key + 'Id'] === id && editedEntry[key]) || '—';
  };
  var data = {
    event: (document.getElementById('prot-event') || {}).value || '—',
    location: (document.getElementById('prot-location') || {}).value || '—',
    jobNo: jobNo,
    date: (document.getElementById('prot-date') || {}).value || '—',
    action: (document.getElementById('prot-action') || {}).value || '—',
    holiday: !!(document.getElementById('prot-isholiday') || {}).checked,
    alId: alId,
    plId: plId,
    al: personName(alId, 'al'),
    pl: personName(plId, 'pl'),
    damages: (document.getElementById('prot-damages') || {}).value || 'nein',
    incidents: (document.getElementById('prot-incidents') || {}).value || 'nein',
    feedback: (document.getElementById('prot-feedback') || {}).value || '—',
    transports: protState.transports,
    personnel: protState.personnel,
    categories: protState.categories,
    totalCost: document.getElementById('prot-total-cost').textContent + ' €'
  };
  data = protApplySide(data, side);
  // Same day + action + job (or event) already on the server → probably sent twice
  if (!protState.editingId && !protState.editingLocalId) {
    var dupe = await protFindDuplicate(data);
    if (dupe && !confirm('Für diesen Tag gibt es schon ein Protokoll "' + dupe + '" (' + data.action + ').\n\nTrotzdem noch eins speichern?\n(Lief es nur mit? Dann oben "Zusatzauftrag" einschalten.)')) return;
  }
  // "Fehlmengen laut Auftrag": taken over from Material abhaken; not looked at yet → look now (short wait at most)
  if (protState.shortages === null || protState.shortages === undefined) await refreshProtShortages(6000);
  if (Array.isArray(protState.shortages)) data.shortages = protState.shortages;
  // Only when there are photos or there were some (an edit that removed all): older protocols keep their column untouched
  if ((protState.photos || []).length || protState.photosLoaded) data.photos = (protState.photos || []).slice();

  showToast('Speichere & Sende an Server...', 'info');
  var btn = document.querySelector('#page-protokoll .ui-actionbar .ui-btn-primary');
  if (btn) { btn.disabled = true; btn.textContent = 'Lädt...'; }

  // Push to supabase
  var isUpdate = !!protState.editingId;
  var syncOut = {};
  var supabaseId = await syncProtokollToSupabase(data, undefined, syncOut);
  var isSynced = !!supabaseId;

  // Archive to history
  var archive = JSON.parse(localStorage.getItem('luebbert_protokoll_history') || '[]');
  var entry = {
    id: protState.editingLocalId || Date.now().toString(),
    // A row created by a partly failed sync is kept so the retry updates it instead of inserting again
    supabaseId: supabaseId || syncOut.protId || (protState.editingLocalId ? (archive.find(x => x.id === protState.editingLocalId)?.supabaseId) : null),
    savedAt: new Date().toISOString(),
    event: data.event,
    location: data.location,
    date: data.date,
    action: data.action,
    al: data.al,
    pl: data.pl,
    alId: data.alId || null,
    plId: data.plId || null,
    jobNo: data.jobNo || '',
    sideOf: data.sideOf || null,
    shortages: data.shortages || null,
    photos: data.photos || [],
    // Author stays as first saved; an edit by someone else does not take it over
    createdBy: (protState.editingLocalId && (archive.find(x => x.id === protState.editingLocalId) || {}).createdBy) ||
      (!isUpdate && typeof currentUser !== 'undefined' && currentUser ? currentUser.id : null),
    totalCost: data.totalCost,
    transports: data.transports,
    personnel: data.personnel,
    categories: data.categories,
    damages: data.damages,
    incidents: data.incidents,
    feedback: data.feedback,
    signature: protState.signature || null,
    synced: isSynced,
    isUpdate: isUpdate,
    holiday: data.holiday
  };
  entry.mailed = false; // flipped by sendMailForEntry once the mail went out

  if (protState.editingLocalId) {
    // Replace existing entry if editing
    var idx = -1;
    for (var i = 0; i < archive.length; i++) {
      if (archive[i].id === protState.editingLocalId) {
        idx = i;
        break;
      }
    }
    if (idx !== -1) {
      archive[idx] = entry;
    } else {
      archive.unshift(entry);
    }
  } else {
    archive.unshift(entry);
  }

  if (archive.length > 50) archive = archive.slice(0, 50);
  if (!protSaveArchive(archive)) {
    if (!isSynced) {
      // Neither on the server nor on the phone: keep the form filled so nothing is lost
      if (btn) { btn.disabled = false; btn.textContent = protCurrentStep().last ? 'Senden' : 'Weiter'; }
      showToast('Speicher dieses Handys ist voll und keine Verbindung: Protokoll nicht gesichert. Bitte mit Internet erneut senden.', 'danger');
      return;
    }
    showToast('Gespeichert. Der Verlauf auf diesem Handy ist voll, das Protokoll steht aber auf dem Server.', 'info');
  }
  
  if (btn) { btn.disabled = false; btn.textContent = protCurrentStep().last ? 'Senden' : 'Weiter'; }
  // Mail in the background so Senden never waits on SMTP (registered as in-flight before the history retry runs)
  if (isSynced) sendMailForEntry(entry, true);
  protDayDrivers.key = null; // next form (same date, no editingId) must not reuse the hints of this protocol
  clearProtForm(true); // Soft clear without reloading
  if (typeof navigateProt === 'function') navigateProt('protokoll-history');
  // The start-page banner must not keep offering the job that was just documented
  if (typeof loadErinnerungen === 'function') loadErinnerungen();
}

// Diff of the stored shifts of a protocol against the form rows (only rows with start and end are shifts).
// Stored shifts are matched by the row's shiftId, else by an identical person + times, and only ever updated
// in place (patch = changed fields): id and status ('eingetragen') survive. Unmatched rows are inserted as 'offen';
// stored shifts without a row are deleted only while 'offen' (booked ones stay). Sets person.shiftId on matches.
function protShiftChanges(oldShifts, personnel, users, shiftDate) {
  var old = oldShifts || [], used = {}, updates = [], inserts = [], deletes = [];
  var hhmm = function(t) { return (t || '').substring(0, 5); };
  var rows = (personnel || []).filter(function(p) { return p.start && p.end && !protIsAbsent(p); }).map(function(p) {
    var asUser = !p.isTemp && p.userId;
    return { person: p, old: null, db: {
      user_id: asUser ? p.userId : null,
      temp_worker_name: asUser ? null : (p.tempName || p.name || null),
      position_role: protBasePos(p, users),
      start_time: p.start,
      end_time: p.end,
      pause_mins: parseInt(p.pause) || 0,
      shift_date: shiftDate || null
    } };
  });
  rows.forEach(function(r) {
    if (!r.person.shiftId) return;
    var o = old.find(function(s) { return s.id === r.person.shiftId && !used[s.id]; });
    if (o) { r.old = o; used[o.id] = true; }
  });
  rows.forEach(function(r) {
    if (r.old) return;
    var o = old.find(function(s) {
      return !used[s.id] && (s.user_id || null) === r.db.user_id && (s.temp_worker_name || null) === r.db.temp_worker_name &&
        hhmm(s.start_time) === r.db.start_time && hhmm(s.end_time) === r.db.end_time;
    });
    if (o) { r.old = o; used[o.id] = true; }
  });
  rows.forEach(function(r) {
    var o = r.old, next = r.db;
    if (!o) { inserts.push({ person: r.person, row: Object.assign({}, next, { status: 'offen' }) }); return; }
    r.person.shiftId = o.id;
    var patch = {};
    var oldBase = splitPosition(o.position_role).func;
    if ((o.user_id || null) !== next.user_id || (o.temp_worker_name || null) !== next.temp_worker_name) {
      patch.user_id = next.user_id;
      patch.temp_worker_name = next.temp_worker_name;
    }
    // Same base position and person: keep the stored role as it is (fest/frei, legacy values)
    if (!(r.person.pos === oldBase && (o.user_id || null) === next.user_id) && o.position_role !== next.position_role) patch.position_role = next.position_role;
    if (hhmm(o.start_time) !== next.start_time) patch.start_time = next.start_time;
    if (hhmm(o.end_time) !== next.end_time) patch.end_time = next.end_time;
    if ((parseInt(o.pause_mins, 10) || 0) !== next.pause_mins) patch.pause_mins = next.pause_mins;
    if (((o.shift_date || '').substring(0, 10) || null) !== next.shift_date) patch.shift_date = next.shift_date;
    // Booked hours that change (person, times, break, role = another rate) must be checked again in Buchhaltung
    // – same rule as the dashboard. A moved date alone keeps the status.
    var paidChange = ['user_id', 'start_time', 'end_time', 'pause_mins', 'position_role'].some(function(k) { return k in patch; });
    if (paidChange && o.status && o.status !== 'offen') patch.status = 'offen';
    if (Object.keys(patch).length) updates.push({ id: o.id, patch: patch });
  });
  // A booked shift of someone removed or now absent stays (only Buchhaltung may delete it): reported as kept, not silent
  var kept = [];
  old.forEach(function(s) { if (!used[s.id]) (s.status === 'offen' ? deletes : kept).push(s.id); });
  return { updates: updates, inserts: inserts, deletes: deletes, kept: kept };
}

// targetId: Supabase id to update (null = insert). Omitted → the protocol currently open in the form.
// out (optional): out.protId is set as soon as the protocols row exists, also when a later step fails,
// so the caller can retry as an update instead of inserting the protocol twice.
// RLS lets AL/PL delete only 'offen' shifts and answers booked ones with 0 rows instead of an error
function protShiftDeleteError(requested, deleted) {
  return deleted < requested ? 'Gebuchte Schichten können nur von der Buchhaltung entfernt werden.' : null;
}

async function syncProtokollToSupabase(data, targetId, out) {
  if (typeof breadcrumb === 'function') breadcrumb('save:protokoll');
  var editId = (targetId === undefined) ? protState.editingId : targetId;
  if (typeof supabaseClient === 'undefined') return false;
  try {
    // 1. Resolve Project
    var projId = null;
    if (data.event && data.event !== '—') {
      var { data: pData, error: pErr1 } = await supabaseClient.from('projects').select('id').eq('name', data.event).maybeSingle();
      // A failed lookup must not fall through to an insert (duplicate project), a failed insert must not save without project
      if (pErr1) { console.error("Project Select Error:", pErr1); throw pErr1; }
      if (pData) projId = pData.id;
      else {
        var { data: iData, error: pErr2 } = await supabaseClient.from('projects').insert({ name: data.event, location: data.location === '—' ? null : data.location }).select().single();
        if (pErr2) { console.error("Project Insert Error:", pErr2); throw pErr2; }
        if (iData) projId = iData.id;
      }
    }

    // 2. Insert or Update Protokoll
    var costNum = parseFloat(data.totalCost.replace(' €', '').replace('.', '').replace(',', '.')) || 0;
    var parsedDate = data.date;
    if (!parsedDate || parsedDate === '—') parsedDate = localDateStr();

    var protPayload = {
      project_id: projId,
      date: parsedDate,
      action: data.action === '—' ? null : data.action,
      is_holiday: (data.holiday !== undefined) ? !!data.holiday : !!(document.getElementById('prot-isholiday') || {}).checked,
      al_id: data.alId || null,
      pl_id: data.plId || null,
      al_name_fallback: data.al === '—' ? null : data.al,
      pl_name_fallback: data.pl === '—' ? null : data.pl,
      signature_text: (data.signature !== undefined) ? data.signature : protState.signature,
      total_cost: costNum,
      notes_damages: data.damages === 'nein' ? null : data.damages,
      notes_incidents: data.incidents === 'nein' ? null : data.incidents,
      notes_feedback: data.feedback === '—' ? null : data.feedback
    };
    // Only when the caller knows the number (a retry of an entry saved before the field existed must not clear it)
    if (data.jobNo !== undefined) protPayload.job_no = (protJobNoValid(data.jobNo) && protJobNo(data.jobNo)) || null;
    if (data.sideOf !== undefined) protPayload.side_of = data.sideOf || null;
    // Only when known: a retry of an older entry must not clear what is stored
    if (Array.isArray(data.shortages)) protPayload.shortages = data.shortages.length ? data.shortages : null;
    if (Array.isArray(data.photos)) protPayload.photos = data.photos.length ? data.photos : null;

    // Server signatures are not kept in localStorage (see mergeProtHistory): an edit loaded without one
    // must not overwrite the stored signature with null
    // shortcut: clearing a signature while editing a synced protocol keeps the server copy; add a "cleared" flag if that is ever needed
    if (editId && !protPayload.signature_text) delete protPayload.signature_text;

    var protId = null;
    if (editId) {
      var { data: upData, error: upErr } = await supabaseClient.from('protocols').update(protPayload).eq('id', editId).select('id');
      if (upErr && /side_of/.test(upErr.message || '') && !protPayload.side_of) {
        delete protPayload.side_of;
        ({ data: upData, error: upErr } = await supabaseClient.from('protocols').update(protPayload).eq('id', editId).select('id'));
      }
      // Column not migrated yet: save without the photos / shortages rather than lose the edit
      if (upErr && /photos/.test(upErr.message || '')) {
        delete protPayload.photos;
        ({ data: upData, error: upErr } = await supabaseClient.from('protocols').update(protPayload).eq('id', editId).select('id'));
      }
      if (upErr && /shortages/.test(upErr.message || '')) {
        delete protPayload.shortages;
        ({ data: upData, error: upErr } = await supabaseClient.from('protocols').update(protPayload).eq('id', editId).select('id'));
      }
      if (upErr) throw upErr;
      // RLS can silently match 0 rows instead of erroring — treat that as a failure
      if (!upData || upData.length === 0) throw new Error('Update abgelehnt – fehlende Berechtigung auf dem Server (protocols).');
      protId = editId;

      // Cleanup sub-tables before re-inserting (errors here abort to prevent duplicates)
      var { error: trDelErr } = await supabaseClient.from('protocol_transports').delete().eq('protocol_id', protId);
      if (trDelErr) { console.error('Transports delete failed, aborting:', trDelErr); throw trDelErr; }
      var { error: eqDelErr } = await supabaseClient.from('protocol_equipments').delete().eq('protocol_id', protId);
      if (eqDelErr) { console.error('Equipment delete failed, aborting:', eqDelErr); throw eqDelErr; }
      // Shifts are NOT deleted here: booked ones ('eingetragen') must keep id and status (see step 5)
    } else {
      // created_by is set on INSERT only (never changed by later edits); a retry keeps the entry's author
      var insPayload = Object.assign({ created_by: data.createdBy || ((typeof currentUser !== 'undefined' && currentUser) ? currentUser.id : null) }, protPayload);
      var { data: protData, error: protError } = await supabaseClient.from('protocols').insert(insPayload).select().single();
      // Column not migrated yet: save without it rather than lose the protocol
      if (protError && /side_of/.test(protError.message || '') && !insPayload.side_of) {
        delete insPayload.side_of;
        ({ data: protData, error: protError } = await supabaseClient.from('protocols').insert(insPayload).select().single());
      }
      if (protError && /photos/.test(protError.message || '')) {
        delete insPayload.photos;
        ({ data: protData, error: protError } = await supabaseClient.from('protocols').insert(insPayload).select().single());
      }
      if (protError && /shortages/.test(protError.message || '')) {
        delete insPayload.shortages;
        ({ data: protData, error: protError } = await supabaseClient.from('protocols').insert(insPayload).select().single());
      }
      if (protError && /created_by/.test(protError.message || '')) {
        delete insPayload.created_by;
        ({ data: protData, error: protError } = await supabaseClient.from('protocols').insert(insPayload).select().single());
      }
      if (protError) throw protError;
      protId = protData.id;
    }
    if (out) out.protId = protId;

    // From here on every failure throws: the entry stays unsynced and the retry repeats the steps (shifts are diffed again)

    // 3. Insert Transports
    if (data.transports.length > 0) {
      var transInserts = data.transports.map(function(t) {
        return Object.assign({
          protocol_id: protId,
          vehicle_type: t.type,
          driver_name: t.driver || null,
          punctuality: t.punctuality,
          delay_mins: t.delay ? parseInt(t.delay) : 0,
          driver_hours: (t.hours === null || t.hours === undefined || t.hours === '' || isNaN(parseFloat(t.hours))) ? null : parseFloat(t.hours),
          driver_user_id: t.driverUserId || null,
          cost: t.type === 'Spedition' && parseFloat(t.cost) >= 0 ? parseFloat(t.cost) : null
        }, t.night ? { night: true } : {});
      });
      var { error: trErr } = await supabaseClient.from('protocol_transports').insert(transInserts);
      if (trErr) throw trErr;
    }

    // 4. Insert Categories
    var activeCats = PROT_CATEGORIES_CONFIG.filter(function(c) { return data.categories[c.id] && data.categories[c.id].active; });
    if (activeCats.length > 0) {
      var catInserts = activeCats.map(function(cat) {
        var s = data.categories[cat.id];
        return {
          protocol_id: protId,
          category_id: cat.id,
          status: s.status,
          note: s.note || null,
          hussen_delivered: s.hussenDelivered ? parseInt(s.hussenDelivered) : null,
          hussen_returned: s.hussenReturned ? parseInt(s.hussenReturned) : null
        };
      });
      var { error: catErr } = await supabaseClient.from('protocol_equipments').insert(catInserts);
      if (catErr) throw catErr;
    }

    // 5. Shifts (CRITICAL PIECE): on an edit the stored shifts are updated in place, never replaced,
    // so booked hours ('eingetragen') keep their id and status
    var oldShifts = [];
    if (editId) {
      var { data: shOld, error: shOldErr } = await supabaseClient.from('shifts')
        .select('id, user_id, temp_worker_name, position_role, start_time, end_time, pause_mins, status, shift_date')
        .eq('protocol_id', protId);
      if (shOldErr) throw shOldErr;
      oldShifts = shOld || [];
    }
    var shiftDate = (data.date && data.date !== '—') ? data.date : null;
    var ch = protShiftChanges(oldShifts, data.personnel, appUsers, shiftDate);
    for (var ui = 0; ui < ch.updates.length; ui++) {
      var { data: shUpd, error: shUpdErr } = await supabaseClient.from('shifts').update(ch.updates[ui].patch).eq('id', ch.updates[ui].id).select('id');
      if (shUpdErr) throw shUpdErr;
      if (!shUpd || shUpd.length === 0) throw new Error('Schicht-Update abgelehnt – fehlende Berechtigung auf dem Server (shifts).');
    }
    if (ch.inserts.length > 0) {
      var { data: shNew, error: shErr } = await supabaseClient.from('shifts')
        .insert(ch.inserts.map(function(i) { return Object.assign({ protocol_id: protId }, i.row); })).select('id');
      if (shErr) throw shErr;
      // Remember the ids on the rows: a retry or the next edit then matches them instead of inserting again
      (shNew || []).forEach(function(r, k) { if (ch.inserts[k]) ch.inserts[k].person.shiftId = r.id; });
    }
    if (ch.deletes.length > 0) {
      var { data: shDel, error: shDelErr } = await supabaseClient.from('shifts').delete().in('id', ch.deletes).select('id');
      if (shDelErr) { console.error('Shifts delete failed:', shDelErr); throw shDelErr; }
      var delMsg = protShiftDeleteError(ch.deletes.length, (shDel || []).length);
      if (delMsg) { var delErr = new Error(delMsg); delErr.userMessage = delMsg; throw delErr; }
    }
    if (ch.kept && ch.kept.length && typeof showToast === 'function')
      showToast(ch.kept.length + ' gebuchte Schicht(en) von entfernten oder abwesenden Personen bleiben stehen – bitte Buchhaltung Bescheid geben.', 'danger');

    // 5b. Anwesenheit: the whole list in one call (keeps the alert state of unchanged rows); then the push for Ausfälle.
    // Before migration 20261210 the function is missing: the protocol is saved without it
    var attRows = protAttendanceRows(data.personnel);
    var attRes = await supabaseClient.rpc('set_protocol_attendance', { p_protocol: protId, rows: attRows });
    if (attRes.error && !/PGRST202|42883|Could not find the function|does not exist/i.test((attRes.error.code || '') + ' ' + (attRes.error.message || ''))) throw attRes.error;
    if (!attRes.error && attRows.some(function(r) { return PROT_ABSENT.indexOf(r.status) !== -1; })) {
      supabaseClient.functions.invoke('notify-attendance', { body: { protocol_id: protId } }).catch(function(e) { console.warn('notify-attendance:', e); });
    }

    // 5c. Bewertungen eigener Leute (only the caller's own ratings are replaced); missing before migration 20261212
    var srRes = await supabaseClient.rpc('set_staff_ratings', { p_protocol: protId, rows: protStaffRatingRows(data.personnel) });
    if (srRes.error && !/PGRST202|42883|Could not find the function|does not exist/i.test((srRes.error.code || '') + ' ' + (srRes.error.message || ''))) throw srRes.error;

    // 6. Save Ratings for Zenjob/Rockit workers
    var ratingInserts = [];
    data.personnel.forEach(function(p) {
      if (p.pos !== 'Zenjob' && p.pos !== 'Rockit') return;
      var r = ratingToSave(p);
      if (!r) return;
      var workerName = p.isTemp ? (p.tempName || p.name || null) : (p.name || p.tempName || null);
      if (!workerName) return;
      ratingInserts.push({
        protocol_id: protId,
        temp_worker_name: workerName.trim(),
        rating: r.rating,
        is_star: r.is_star,
        rated_by: data.createdBy || (typeof currentUser !== 'undefined' && currentUser ? currentUser.id : null)
      });
    });
    // On edits old ratings go first, also when all of them were removed
    if (editId) {
      var { error: ratDelErr } = await supabaseClient.from('worker_ratings').delete().eq('protocol_id', protId);
      if (ratDelErr) throw ratDelErr;
    }
    if (ratingInserts.length > 0) {
      var { error: ratErr } = await supabaseClient.from('worker_ratings').insert(ratingInserts);
      if (ratErr) throw ratErr;
    }

    showToast('✅ Protokoll erfolgreich synchronisiert und gespeichert!');
    return protId;
  } catch(e) {
    console.error("Sync Exception:", e);
    // 23514 = a database guard said no (e.g. "Doppelte Schicht: …"): its text is written for people
    showToast((e && e.userMessage) || (e && e.code === '23514' && e.message) || "Server Sync fehlgeschlagen. Offline gespeichert.", "danger");
    return null;
  }
}

var _protRetryRunning = false; // a second tap while the first run is still syncing would insert the protocols twice
async function retrySyncAllProtocols() {
  if (_protRetryRunning) return;
  _protRetryRunning = true;
  try { await retrySyncAllProtocolsRun(); } finally { _protRetryRunning = false; }
}

async function retrySyncAllProtocolsRun() {
  var archive = JSON.parse(localStorage.getItem('luebbert_protokoll_history') || '[]');
  var unsynced = archive.filter(e => !e.synced);
  var unmailed = archive.filter(e => e.synced && e.mailed === false && e.supabaseId);
  if (unsynced.length === 0 && unmailed.length === 0) return;

  if (unsynced.length) showToast(`Synchronisiere ${unsynced.length} Protokolle...`, 'info');
  let successCount = 0;
  let rowIdLearned = false;
  const newlySynced = [];

  for (let entry of archive) {
    if (!entry.synced) {
      // Edits (and protocols whose row was created by an earlier, partly failed try) target their
      // row; never the protocol currently open in the form
      const out = {};
      const ok = await syncProtokollToSupabase(entry, entry.supabaseId || null, out);
      if (!ok && out.protId && !entry.supabaseId) {
        entry.supabaseId = out.protId;
        rowIdLearned = true;
      }
      if (ok) {
        entry.synced = true;
        entry.supabaseId = ok;
        entry.mailed = false;
        newlySynced.push(entry);
        successCount++;
      }
    }
  }

  if (successCount > 0 || rowIdLearned) {
    // Entries may have been saved while the sync was running → write only what the sync changed into the current archive
    var current = JSON.parse(localStorage.getItem('luebbert_protokoll_history') || '[]');
    archive.forEach(function(done) {
      if (!done.supabaseId) return;
      var cur = current.find(function(x) { return x.id === done.id; });
      if (!cur) return;
      if (!cur.supabaseId) cur.supabaseId = done.supabaseId;
      // Only a still identical entry takes over the result; one re-saved meanwhile stays as it is (unsynced)
      if (cur.savedAt === done.savedAt) {
        if (done.personnel) cur.personnel = done.personnel; // carries the shift ids learned by the sync
        if (done.synced && !cur.synced) { cur.synced = true; cur.mailed = false; }
      }
    });
    protSaveArchive(current);
  }
  if (successCount > 0) {
    showToast(`✅ ${successCount} Protokolle erfolgreich synchronisiert!`);
  }
  for (const entry of newlySynced) await sendMailForEntry(entry, true);
  if (successCount > 0) renderProtHistory(); // also retries older pending mails quietly
  else if (unmailed.length) await retryPendingMails();
}

var MAIL_RETRY_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
var _mailInFlight = {};

// Sends the mail for one archived entry and flips its `mailed` flag when done.
// In-flight guard keeps the save path and the history retry from mailing the same protocol twice.
async function sendMailForEntry(entry, notify) {
  var sid = entry.supabaseId;
  if (!sid) return false;
  // A correction saved while the first mail is still on its way is not lost: it goes out after the server's duplicate guard
  if (_mailInFlight[sid]) { scheduleMailRetry(); return false; }
  _mailInFlight[sid] = true;
  try {
    var done = await mailProtokoll(sid, entry, !!entry.isUpdate, notify);
    if (done) markProtMailed(sid, entry.savedAt);
    return done;
  } finally {
    delete _mailInFlight[sid];
  }
}

// Re-reads the archive so entries written meanwhile aren't lost; only flips the flag
// upTo = savedAt of the entry that was mailed: a newer edit of the same protocol saved meanwhile stays pending
function markProtMailed(supabaseId, upTo) {
  var archive = JSON.parse(localStorage.getItem('luebbert_protokoll_history') || '[]');
  var changed = false;
  archive.forEach(function(x) {
    if (x.supabaseId === supabaseId && x.mailed === false && (!upTo || !x.savedAt || x.savedAt <= upTo)) { x.mailed = true; changed = true; }
  });
  if (changed) protSaveArchive(archive);
}

// Quietly retries mails of synced protocols whose mail failed (runs on every history render).
// Skips offline and entries older than 7 days, so fixing the mail setup never sends an old backlog.
var _mailRetryRunning = false;
async function retryPendingMails() {
  if (_mailRetryRunning || navigator.onLine === false) return;
  _mailRetryRunning = true;
  try {
    var archive = JSON.parse(localStorage.getItem('luebbert_protokoll_history') || '[]');
    var now = Date.now();
    for (var i = 0; i < archive.length; i++) {
      var e = archive[i];
      if (!e.synced || e.mailed !== false || !e.supabaseId) continue;
      if (!e.savedAt || now - new Date(e.savedAt).getTime() > MAIL_RETRY_MAX_AGE_MS) continue;
      await sendMailForEntry(e, false);
    }
  } finally {
    _mailRetryRunning = false;
  }
}

var MAIL_THROTTLE_RETRY_MS = 65000; // server THROTTLE_MS (60 s) + margin
var _mailRetryTimer = null;
function scheduleMailRetry() {
  if (_mailRetryTimer) return;
  _mailRetryTimer = setTimeout(function() {
    _mailRetryTimer = null;
    if (_mailRetryRunning) scheduleMailRetry(); // a running pass may have read the archive before this entry
    else retryPendingMails();
  }, MAIL_THROTTLE_RETRY_MS);
}

// Above the server worst case (cold start + SMTP timeouts 10/10/15 s), else a slow success looks like a failure and gets mailed twice
var MAIL_TIMEOUT_MS = 60000;
var MAIL_MAX_PDF_B64 = 4900000; // just under the function's 5 MB limit

var _pdfFailTries = {};

// Mails the protocol (summary + PDF) to its PL via the send-protocol-mail Edge Function.
// Returns true when nothing is left to retry; never throws. `notify` = user just pressed Senden/Sync,
// so failures get a toast; background retries stay quiet.
// An update mail is only needed when the protocol changed after its last mail (edited_at is set by the database on every
// change by a person, mailed_at by the mail function). Several retry paths (save, history, throttle timer) could otherwise
// send the same version twice.
function protAlreadyMailed(row) {
  return !!(row && row.mailed_at && row.edited_at && new Date(row.mailed_at) >= new Date(row.edited_at));
}

async function mailProtokoll(supabaseId, entry, isUpdate, notify) {
  if (!supabaseId || typeof supabaseClient === 'undefined') return false;
  if (isUpdate) {
    try {
      var st = await supabaseClient.from('protocols').select('mailed_at, edited_at').eq('id', supabaseId).maybeSingle();
      if (!st.error && protAlreadyMailed(st.data)) return true;
    } catch (e) { /* offline: the normal send below decides */ }
  }
  var pdfBase64 = null;
  try {
    await loadLib('jspdf');
    pdfBase64 = buildProtPdfDoc(entry, { costs: true }).output('datauristring').split(',')[1] || null;
    if (!pdfBase64) throw new Error('leeres PDF');
    // The function rejects >5 MB with 413 forever → send the summary without attachment instead
    if (pdfBase64.length > MAIL_MAX_PDF_B64) {
      console.warn('Protokoll-PDF zu groß für Mail, sende ohne Anhang:', pdfBase64.length);
      pdfBase64 = null;
    }
  } catch (e) {
    // The PDF could not be made (library did not load on a bad connection, ...): the mail is held back and retried instead
    // of reaching the PL without its attachment and counting as sent. After 3 tries the summary goes out alone.
    _pdfFailTries[supabaseId] = (_pdfFailTries[supabaseId] || 0) + 1;
    console.warn('Protokoll-PDF für Mail fehlgeschlagen (Versuch ' + _pdfFailTries[supabaseId] + '):', e);
    if (_pdfFailTries[supabaseId] < 3) {
      if (notify) showToast('PDF konnte nicht erstellt werden – die Mail wird erneut versucht', 'danger');
      return false;
    }
  }
  try {
    var timeout = new Promise(function(_, reject) { setTimeout(function() { reject(new Error('timeout')); }, MAIL_TIMEOUT_MS); });
    var { data: res, error } = await Promise.race([
      supabaseClient.functions.invoke('send-protocol-mail', {
        body: { protocol_id: supabaseId, pdf_base64: pdfBase64, is_update: !!isUpdate, client: 2 }  // client 2 knows reason 'disabled'
      }),
      timeout
    ]);
    if (error) throw error;
    if (res && res.sent) {
      showToast('📧 Protokoll an ' + (res.to_name || 'PL') + ' gesendet');
      return true;
    }
    var reason = res && res.reason;
    if (reason === 'no_pl' || reason === 'no_email') {
      if (notify) showToast('Kein Mail: PL hat keine E-Mail hinterlegt', 'info');
      return true;
    }
    if (reason === 'not_found') return true;
    // Switched off in the admin settings → nothing to retry
    if (reason === 'disabled') {
      if (notify) showToast('Protokoll-Mails sind ausgeschaltet', 'info');
      return true;
    }
    // A correction right after Senden must still reach the PL → stays pending and is retried once the
    // server's 60 s duplicate guard has passed (not only on the next history visit)
    if (reason === 'throttled') {
      if (!isUpdate) return true;
      scheduleMailRetry();
      if (notify) showToast('Korrektur wird in ca. 1 Minute an die PL gemailt', 'info');
      return false;
    }
    // Mail setup not finished / hourly cap: retry later without bothering the AL
    if (reason === 'not_configured' || reason === 'rate_limited') return false;
    throw new Error(reason || 'unknown');
  } catch (e) {
    console.error('Protokoll-Mail fehlgeschlagen:', e);
    if (notify) showToast('Mail konnte nicht gesendet werden – wird beim nächsten Sync erneut versucht', 'danger');
    return false;
  }
}

// Protokoll history
var PROT_HIST_FETCH_LIMIT = 60;
async function renderProtHistory() {
  var list = document.getElementById('prot-history-list');
  if (!list) return;

  // Show loading state while fetching
  list.innerHTML = '<div style="text-align:center;padding:20px;color:var(--text3);font-size:13px;">Lädt...</div>';

  // Fetch from Supabase and seed any missing entries into localStorage
  if (typeof supabaseClient !== 'undefined') {
    try {
      var histSel = function(withAtt) {
        return supabaseClient.from('protocols')
          .select('*, projects(name,location), al:app_users!protocols_al_id_fkey(full_name), pl:app_users!protocols_pl_id_fkey(full_name), shifts(*,app_users(full_name)), protocol_transports(*), protocol_equipments(*), worker_ratings(temp_worker_name, rating, is_star)' +
            (withAtt ? ', protocol_attendance(user_id, temp_worker_name, status), staff_ratings(user_id, rating, comment, rated_by)' : ''))
          .order('date', { ascending: false })
          .limit(PROT_HIST_FETCH_LIMIT);
      };
      var hist = await histSel(true);
      // protocol_attendance not migrated yet (20261210): load without it
      if (hist.error && /protocol_attendance|staff_ratings/.test(hist.error.message || '')) hist = await histSel(false);
      var rows = hist.data;

      if (rows && rows.length) {
        var archive = JSON.parse(localStorage.getItem('luebbert_protokoll_history') || '[]');
        // Unsynced local edits are kept; protocols deleted on the server are dropped (see mergeProtHistory)
        mergeProtHistory(archive, rows.map(protRowToEntry), PROT_HIST_FETCH_LIMIT);
        archive.sort(function(a, b) { return new Date(b.savedAt) - new Date(a.savedAt); });
        if (archive.length > 100) archive = archive.slice(0, 100);
        protSaveArchive(archive);
      }
    } catch(e) { console.warn('Verlauf Supabase fetch failed:', e); }
    retryPendingMails(); // fire-and-forget
  }

  renderProtHistoryList();
}

var PROT_HIST_SCOPE_KEY = 'luebbert_prot_hist_scope';

function setProtHistScope(scope) {
  protScopeSet(PROT_HIST_SCOPE_KEY, scope);
  renderProtHistoryList();
}

// Draws the history from localStorage, "Meine" by default
function renderProtHistoryList() {
  var list = document.getElementById('prot-history-list');
  if (!list) return;
  var archive = JSON.parse(localStorage.getItem('luebbert_protokoll_history') || '[]');
  var scope = protScopeGet(PROT_HIST_SCOPE_KEY);
  var seg = protScopeSegHtml(scope, 'setProtHistScope');

  if (!archive.length) {
    list.innerHTML = uiEmptyHtml('Noch keine Protokolle', 'Gesendete Protokolle erscheinen hier.');
    return;
  }
  archive = protFilterScope(archive, scope, typeof currentUser !== 'undefined' && currentUser ? currentUser.id : '');
  if (!archive.length) {
    list.innerHTML = seg + uiEmptyHtml('Noch keine eigenen Protokolle', '',
      '<button type="button" class="ui-btn" style="margin-top:10px;" onclick="setProtHistScope(\'all\')">Alle anzeigen</button>');
    return;
  }

  var html = seg + archive.map(function(e) {
    var d = /^(\d{4})-(\d{2})-(\d{2})/.exec(e.date || '');
    var id = jsAttrArg(e.id);
    var pills = '<span class="ui-pill ui-pill-info">' + escapeHtml(e.action || '—') + '</span>' +
      (e.sideOf ? ' <span class="ui-pill">Zusatz zu ' + escapeHtml(protSideLabel(e.sideOf, archive)) + '</span>' : '') +
      (e.synced === false || !e.synced
        ? ' <span class="ui-pill ui-pill-warn" role="button" title="Tippen zum Synchronisieren" onclick="event.stopPropagation();retrySyncAllProtocols()">nicht synchronisiert</span>'
        : (e.mailed === false ? ' <span class="ui-pill ui-pill-warn">Mail ausstehend</span>' : ''));
    return '<div class="ui-row" onclick="loadProtFromHistory(\'' + id + '\')">' +
      '<div class="prot-date-block">' + (d ? '<b>' + d[3] + '</b><span>' + d[2] + '.' + d[1].slice(2) + '</span>' : '<b>–</b>') + '</div>' +
      '<div class="ui-row-main">' +
        '<div class="ui-row-title">' + escapeHtml(e.event || '—') + '</div>' +
        '<div class="ui-sub">' + escapeHtml(e.location || '—') + (e.al ? ' · AL ' + escapeHtml(e.al) : '') + '</div>' +
        '<div style="margin-top:4px;">' + pills + '</div>' +
      '</div>' +
      '<div class="ui-row-end"><b class="stunden-h cost-only">' + escapeHtml(e.totalCost || '—') + '</b>' +
        '<button type="button" class="ui-icon-btn" aria-label="Protokoll-Aktionen" onclick="event.stopPropagation();protHistoryMenu(\'' + id + '\')">' + uiIcon('dots') + '</button></div>' +
    '</div>';
  }).join('');

  list.innerHTML = html;
}

function protHistoryMenu(id) {
  openUiMenu([
    { label: 'Bearbeiten', action: 'loadProtFromHistory', args: [id] },
    { label: 'PDF herunterladen', action: 'reExportProtPDF', args: [id] },
    { label: 'Aus dem Verlauf löschen', action: 'deleteProtHistory', args: [id], danger: true }
  ]);
}

async function deleteProtHistory(id) {
  var archive = JSON.parse(localStorage.getItem('luebbert_protokoll_history') || '[]');
  var entry = archive.find(function(e) { return e.id === id; });
  var supabaseId = entry && entry.supabaseId;

  var msg = supabaseId
    ? 'Protokoll vollständig löschen?\n\nAlle zugehörigen Schichten, Transporte und Bewertungen werden unwiderruflich aus der Datenbank entfernt.'
    : 'Protokoll aus dem lokalen Verlauf entfernen?';
  if (!confirm(msg)) return;

  if (supabaseId && typeof supabaseClient !== 'undefined') {
    showToast('Lösche...', 'info');
    var { data: delRows, error } = await supabaseClient.from('protocols').delete().eq('id', supabaseId).select('id');
    if (error) {
      console.error('Protocol delete error:', error);
      showToast('Fehler beim Löschen: ' + (error.message || error), 'danger');
      return;
    }
    // RLS answers a blocked delete with 0 rows and no error; the next history sync drops it if it was already gone
    if (!delRows || delRows.length === 0) {
      showToast('Nicht gelöscht – fehlende Berechtigung auf dem Server.', 'danger');
      return;
    }
  }

  archive = archive.filter(function(e) { return e.id !== id; });
  protSaveArchive(archive);
  renderProtHistory();
  showToast(supabaseId ? '✅ Protokoll und alle Schichten gelöscht.' : 'Aus Verlauf entfernt.');
}

function loadProtFromHistory(id) {
  var archive = JSON.parse(localStorage.getItem('luebbert_protokoll_history') || '[]');
  var entry = null;
  for (var i = 0; i < archive.length; i++) { if (archive[i].id === id) { entry = archive[i]; break; } }
  if (!entry) { showToast('Nicht gefunden'); return; }

  if (!confirm('Dieses Protokoll in das Formular laden? Nicht gespeicherte Änderungen gehen verloren.')) return;
  protStep = 'basis'; // a loaded protocol opens at step 1

  // Hydrate DOM fields (al/pl handled separately via protState.alId/plId)
  var fieldMap = { event: 'prot-event', location: 'prot-location', date: 'prot-date', action: 'prot-action', damages: 'prot-damages', incidents: 'prot-incidents', feedback: 'prot-feedback' };
  Object.keys(fieldMap).forEach(function(key) {
    var el = document.getElementById(fieldMap[key]);
    if (el) el.value = entry[key] || '';
  });
  // A server protocol without action arrives as '—': no such option, the select would be empty and Senden saves null
  var actEl = document.getElementById('prot-action');
  if (actEl && (!entry.action || entry.action === '—')) actEl.value = 'Aufbau';

  // Hydrate state
  protState.transports = (entry.transports || []).map(function(t) { return Object.assign({}, t); });
  protState.shortages = Array.isArray(entry.shortages) ? entry.shortages : null;
  renderProtShortages();
  protState.photos = Array.isArray(entry.photos) ? entry.photos.slice() : [];
  protState.photosLoaded = protState.photos.length > 0;
  renderProtPhotos();
  protState.personnel  = (entry.personnel  || []).map(function(p) { return Object.assign({}, p); });
  protOpenRows = {};
  protState.categories = JSON.parse(JSON.stringify(entry.categories || {}));
  protState.signature  = entry.signature || null;
  var holEl = document.getElementById('prot-isholiday');
  if (holEl) holEl.checked = !!entry.holiday;
  // Resolve AL/PL UUIDs: prefer stored ID, fall back to name lookup for legacy entries
  var findUserByName = function(name) {
    if (!name || name === '—' || !appUsers.length) return null;
    var u = appUsers.find(function(u) { return u.full_name === name || u.email === name; });
    return u ? u.id : null;
  };
  protState.alId = entry.alId || findUserByName(entry.al) || null;
  protState.plId = entry.plId || findUserByName(entry.pl) || null;

  // Stored names keep a deactivated / re-roled AL or PL selectable (protPersonOptionsHtml)
  protState.alName = entry.al || '';
  protState.plName = entry.pl || '';
  // If appUsers already loaded, set AL/PL selects immediately
  if (appUsers.length) populateAlPlSelects();

  // No transport stays no transport (a default Sprinter would also add its cost on re-save)
  if (!protState.personnel.length)  protState.personnel.push({ pos: 'MA', name: '', start: '', end: '', pause: '0' });

  // Categories not saved with the protocol were switched off
  fillMissingCategories(protState.categories, PROT_CATEGORIES_CONFIG, false);

  // Re-render dynamic sections
  renderProtTransport();
  renderProtPersonnel();
  renderProtCategories();
  calcProtCosts();

  // Redraw signature preview if present
  redrawProtSig();
  // Synced protocol opened on a phone that doesn't have its signature: show the server's (saving keeps it either way)
  if (!protState.signature && entry.supabaseId) {
    protServerSignature(entry).then(function(sig) {
      if (sig && !protState.signature && protState.editingLocalId === id) { protState.signature = sig; redrawProtSig(); renderProtSectionNav(); }
    });
  }

  // Switch to Erfassen tab and save as draft
  if (typeof navigateProt === 'function') navigateProt('protokoll');
  
  protState.editingLocalId = id;
  protState.editingId = entry.supabaseId || null;
  syncProtActionSeg(); // AppDev labels, hidden damages field and step bar follow the loaded action
  protState.sideOf = entry.sideOf || null;
  renderProtSide();
  if (document.getElementById('prot-job')) document.getElementById('prot-job').value = entry.jobNo || '';

  saveProtDraft();
  showToast('✏️ Protokoll geladen – Änderungen werden beim Senden gespeichert.');
}

async function reExportProtPDF(id) {
  var archive = JSON.parse(localStorage.getItem('luebbert_protokoll_history') || '[]');
  var entry = null;
  for (var i = 0; i < archive.length; i++) { if (archive[i].id === id) { entry = archive[i]; break; } }
  if (!entry) { showToast('Nicht gefunden'); return; }

  if (!(await needLib('jspdf'))) return;
  showToast('Generiere PDF...');
  // The history keeps only signatures drawn on this phone (storage): a synced protocol gets its signature from the server
  var sig = await protServerSignature(entry);
  if (sig === undefined) {
    showToast('Unterschrift konnte nicht geladen werden (offline?). PDF ist ohne Unterschrift.', 'danger');
    sig = null;
  }
  buildProtPdfDoc(Object.assign({}, entry, { signature: sig }), { costs: canSeeCosts(currentUser) }).save(protPdfFileName(entry));
  if (sig !== null || !entry.supabaseId) showToast('PDF wurde gespeichert!');
}

// Signature of a history entry: the local one if this phone has it, else the one stored on the server.
// null = there is none; undefined = it couldn't be loaded (offline, error), so the caller can tell the person.
async function protServerSignature(entry) {
  if (!entry) return null;
  if (entry.signature) return entry.signature;
  if (!entry.supabaseId || typeof supabaseClient === 'undefined') return null;
  try {
    var res = await supabaseClient.from('protocols').select('signature_text').eq('id', entry.supabaseId).maybeSingle();
    if (res.error) { console.warn('Unterschrift nicht geladen:', res.error); return undefined; }
    return (res.data && res.data.signature_text) || null;
  } catch (e) { console.warn('Unterschrift nicht geladen:', e); return undefined; }
}

function protPdfFileName(entry) {
  return 'protokoll_' + (entry.date || '—') + '_' + (entry.event || '—').replace(/\s+/g,'_') + '.pdf';
}

// Builds the protocol PDF from an archived history entry (shared by download and mail)
// opts.costs === false leaves out the cost block (AL/MA downloads); the mailed PDF for the PL keeps it
// AppDev PDF (look agreed 28.11.): header band, Arbeitszeit table with Netto and Abgerechnet (3 h minimum via shiftNetHours),
// the two notes as bullet lists, costs (when asked for) and the AL signature. No Ort, Projekt-Nr., transport or equipment.
function protAppDevPdf(doc, data, entry, opts, ml, cw) {
  var hrs = function(h) { return h.toFixed(1).replace('.', ',') + ' h'; };
  doc.setFillColor(22, 41, 61); doc.rect(0, 0, 210, 36, 'F');
  doc.setFillColor(47, 143, 131); doc.rect(0, 36, 210, 1.6, 'F');
  if (typeof LOGO_BASE64 !== 'undefined') {
    try { var lw = 26, lh = Math.round(lw * (LOGO_H / LOGO_W) * 100) / 100; doc.setFillColor(255, 255, 255); doc.rect(162, 7, lw + 4, lh + 4, 'F'); doc.addImage(LOGO_BASE64, 'PNG', 164, 9, lw, lh); } catch(e) {}
  }
  doc.setTextColor(255); doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.text('Entwicklungsprotokoll', ml, 18);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(169, 186, 203);
  doc.text('Arbeit an der Lübbert App · Version ' + pdfStr(typeof getAppVersion === 'function' ? getAppVersion() : '', '?'), ml, 26); doc.setTextColor(0);
  var y = 48, put = function(label, val, x, yy) {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(110); doc.text(label, x, yy);
    doc.setFont('helvetica', 'normal'); doc.setTextColor(0); doc.text(val, x + 18, yy);
  };
  put('Datum', data.date, ml, y); put('Aktion', data.action, ml + 80, y);
  put('AL', data.al, ml, y + 6); put('PL', data.pl, ml + 80, y + 6); y += 18;

  var heading = function(t) { if (y > 262) { doc.addPage(); y = 20; } doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(47, 143, 131); doc.text(t, ml, y); doc.setTextColor(0); y += 6; };
  heading('Arbeitszeit');
  if (!data.personnel.length) {
    doc.setFont('helvetica', 'italic'); doc.setFontSize(9); doc.text('Keine Personaldaten.', ml, y); y += 8;
  } else {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(110);
    [['Pos', 0], ['Name', 22], ['Zeit', 70], ['Pause', 105], ['Netto', 125], ['Abgerechnet', 145]].forEach(function(c) { doc.text(c[0], ml + c[1], y); });
    doc.setTextColor(0); doc.setFont('helvetica', 'normal'); doc.setFontSize(9); y += 5;
    data.personnel.forEach(function(p) {
      var v = timeToMins(p.start), b = timeToMins(p.end), pa = parseInt(p.pause) || 0;
      var effB = (b !== null && v !== null && b < v) ? b + 1440 : b;
      var ok = v !== null && b !== null && effB > v;
      var netto = ok ? Math.max(0, effB - v - pa) / 60 : 0, billed = ok ? shiftNetHours({ von: p.start, bis: p.end, pause: pa }) : 0;
      doc.text(pdfStr(p.pos, 'AL'), ml, y); doc.text(truncatePdf(doc, pdfStr(p.name, '—'), 45), ml + 22, y);
      doc.text(ok ? p.start + ' – ' + p.end : '—', ml + 70, y); doc.text(String(pa), ml + 105, y);
      doc.text(ok ? hrs(netto) : '—', ml + 125, y);
      doc.setFont('helvetica', 'bold'); doc.text(ok ? hrs(billed) : '—', ml + 145, y); doc.setFont('helvetica', 'normal');
      y += 7;
    });
  }
  y += 4;
  var bullets = function(title, text) {
    heading(title);
    var lines = String(text || '').split('\n').map(function(l) { return l.trim(); }).filter(function(l) { return l && !/^(nein|—)$/i.test(l); });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    if (!lines.length) { doc.setTextColor(120); doc.text('—', ml, y); doc.setTextColor(0); y += 7; return; }
    lines.forEach(function(l) {
      doc.splitTextToSize(l, cw - 8).forEach(function(w, i) { if (y > 278) { doc.addPage(); y = 20; } if (i === 0) doc.text('•', ml, y); doc.text(w, ml + 5, y); y += 4.6; });
    });
    y += 5;
  };
  bullets('Was ist neu in der App', entry.incidents);
  bullets('Woran ich gearbeitet habe', entry.feedback);

  if (y > 240) { doc.addPage(); y = 20; }
  doc.setDrawColor(200); doc.setLineWidth(0.3); doc.line(ml, y, ml + cw, y); y += 8;
  if (!opts || opts.costs !== false) {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.text('Gesamtkosten (geschätzt): ' + data.totalCost, ml, y); y += 10;
  }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.text('Unterschrift AL:', ml, y); y += 4;
  if (entry.signature) { try { doc.addImage(entry.signature, 'JPEG', ml, y, 70, 22); } catch(e) {} }
  y += 24; doc.setDrawColor(150); doc.line(ml, y, ml + 70, y);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(120); doc.text(data.al || 'AL', ml, y + 4); doc.setTextColor(0);
  return doc;
}

function buildProtPdfDoc(entry, opts) {
  // Everything that reaches doc.text is a string (jsPDF throws on numbers/null)
  var data = {
    event: pdfStr(entry.event, '—'), location: pdfStr(entry.location, '—'),
    date: pdfStr(entry.date, '—'), action: pdfStr(entry.action, '—'),
    al: pdfStr(entry.al, '—'), pl: pdfStr(entry.pl, '—'),
    damages: pdfStr(entry.damages, 'nein'), incidents: pdfStr(entry.incidents, 'nein'),
    feedback: pdfStr(entry.feedback, '—'),
    transports: entry.transports || [], personnel: entry.personnel || [],
    categories: entry.categories || {},
    totalCost: pdfStr(entry.totalCost, '0,00 €'),
    jobNo: entry.jobNo || '',
    shortages: Array.isArray(entry.shortages) ? entry.shortages : [],
    side: entry.sideOf ? pdfStr((opts && opts.sideLabel) || protSideLabel(entry.sideOf, JSON.parse(localStorage.getItem('luebbert_protokoll_history') || '[]')), 'Hauptprotokoll') : ''
  };
  var savedProtState = protState;
  protState = { transports: data.transports, personnel: data.personnel, categories: data.categories, signature: entry.signature || null };
  try {

  var doc = pdfPatch(new jspdf.jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' })), ml = 20, cw = 170;
  if (protIsAppDev(data.action)) return protAppDevPdf(doc, data, entry, opts, ml, cw);
  if (typeof LOGO_BASE64 !== 'undefined') {
    try { var lw = 30, lh = Math.round(lw * (LOGO_H / LOGO_W) * 100) / 100; doc.addImage(LOGO_BASE64, 'PNG', 160, 10, lw, lh); } catch(e) {}
  }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.text('Einsatzprotokoll', ml, 20);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(120); doc.text('Lübbert Event Interiors', ml, 26); doc.setTextColor(0);
  var y = 38;

  var pdfJob = data.jobNo && protJobNoValid(data.jobNo) ? protJobNo(data.jobNo) : '';
  doc.setDrawColor(230); doc.setFillColor(248,248,246); doc.rect(ml, y, cw, pdfJob ? 38 : 32, 'F');
  doc.setFontSize(9); doc.setFont('helvetica','bold');
  doc.text('Projekt:', ml+4, y+6); doc.setFont('helvetica','normal'); doc.text(data.event, ml+25, y+6);
  doc.setFont('helvetica','bold'); doc.text('Ort:', ml+4, y+12); doc.setFont('helvetica','normal'); doc.text(data.location, ml+25, y+12);
  doc.setFont('helvetica','bold'); doc.text('Datum:', ml+4, y+18); doc.setFont('helvetica','normal'); doc.text(data.date, ml+25, y+18);
  doc.setFont('helvetica','bold'); doc.text('Aktion:', ml+80, y+18); doc.setFont('helvetica','normal'); doc.text(data.action, ml+100, y+18);
  doc.setFont('helvetica','bold'); doc.text('AL:', ml+4, y+24); doc.setFont('helvetica','normal'); doc.text(data.al, ml+25, y+24);
  doc.setFont('helvetica','bold'); doc.text('PL:', ml+80, y+24); doc.setFont('helvetica','normal'); doc.text(data.pl, ml+100, y+24);
  if (pdfJob) { doc.setFont('helvetica','bold'); doc.text('Projekt-Nr.:', ml+4, y+30); doc.setFont('helvetica','normal'); doc.text(pdfJob, ml+25, y+30); }
  y += pdfJob ? 46 : 40;
  if (data.side) {
    doc.setFont('helvetica','bold'); doc.setFontSize(10);
    doc.text('Zusatzauftrag im Zuge von ' + data.side, ml, y);
    doc.setFont('helvetica','normal'); doc.setFontSize(8); doc.setTextColor(110);
    doc.text('Personal, Transport und Kosten stehen im Hauptprotokoll.', ml, y + 5); doc.setTextColor(0);
    y += 13;
  }

  if (!data.side) {
  // Transports
  doc.setFont('helvetica','bold'); doc.setFontSize(11); doc.text('Logistik & Transport', ml, y); y += 6;
  if (!data.transports.length) {
    doc.setFont('helvetica','italic'); doc.setFontSize(9); doc.text('Keine Lieferung.', ml, y); y += 8;
  } else {
    doc.setFillColor(30,30,28); doc.rect(ml,y,cw,8,'F'); doc.setTextColor(255); doc.setFontSize(8);
    doc.text('Fahrzeug',ml+2,y+5.5); doc.text('Fahrer',ml+40,y+5.5); doc.text('Status',ml+80,y+5.5); doc.text('Verspätung',ml+120,y+5.5);
    doc.setTextColor(0); y += 8;
    data.transports.forEach(function(t,i) {
      if (i%2===1){doc.setFillColor(248,248,246);doc.rect(ml,y,cw,8,'F');}
      doc.text(pdfStr(t.type,'—'),ml+2,y+5.5); doc.text(truncatePdf(doc,pdfStr(t.driver,'—') + (parseFloat(t.hours) > 0 ? ' · ' + String(parseFloat(t.hours)).replace('.', ',') + ' h' : ''),38),ml+40,y+5.5); doc.text(pdfStr(t.punctuality,'—'),ml+80,y+5.5); doc.text(t.delay?t.delay+' Min':'—',ml+120,y+5.5); y += 8;
    }); y += 4;
  }

  } // end transports (not on a Zusatz)
  // Categories
  doc.setFont('helvetica','bold'); doc.setFontSize(11); doc.text('Equipment & Gewerke', ml, y); y += 6;
  var activeCats = PROT_CATEGORIES_CONFIG.filter(function(c){return data.categories[c.id] && data.categories[c.id].active;});
  activeCats.forEach(function(cat) {
    var s = data.categories[cat.id];
    doc.setFont('helvetica','bold'); doc.setFontSize(9); doc.text(cat.label+':', ml, y);
    doc.setFont('helvetica','normal'); doc.text(pdfStr(s.status, 'okay').toUpperCase(), ml+40, y);
    if (s.note) {
      doc.setFontSize(8); doc.setTextColor(100);
      doc.splitTextToSize(String(s.note), cw - 5).forEach(function(line) { y += 4; if (y > 280) { doc.addPage(); y = 20; } doc.text(line, ml+5, y); });
      doc.setTextColor(0);
    }
    if (cat.id === 'stoffe') {
      y += 5;
      doc.setFontSize(8); doc.setFont('helvetica', 'normal');
      doc.text('Rücklauf Estrel-Hussen:', ml + 5, y);
      var val1 = pdfStr(s.hussenDelivered, '0');
      var val2 = pdfStr(s.hussenReturned, '0');
      doc.setFont('helvetica', 'bold');
      doc.text(val1, ml + 45, y);
      doc.setFont('helvetica', 'normal');
      doc.text('Stück geliefert', ml + 55, y);
      doc.setFont('helvetica', 'bold');
      doc.text(val2, ml + 85, y);
      doc.setFont('helvetica', 'normal');
      doc.text('Stück zurück (gezählt)', ml + 95, y);
      doc.setDrawColor(200); doc.line(ml + 44, y + 1, ml + 54, y + 1); doc.line(ml + 84, y + 1, ml + 94, y + 1);
    }
    y += 7; if (y > 270) { doc.addPage(); y = 20; }
  }); y += 4;
  if (data.shortages.length) {
    if (y > 260) { doc.addPage(); y = 20; }
    doc.setFont('helvetica','bold'); doc.setFontSize(11); doc.text('Fehlmengen laut Auftrag', ml, y); y += 6;
    doc.setFont('helvetica','normal'); doc.setFontSize(9);
    data.shortages.forEach(function(s) {
      doc.splitTextToSize(pdfStr(mcShortageText(s), '—'), cw - 5).forEach(function(line) { if (y > 280) { doc.addPage(); y = 20; } doc.text(line, ml + 2, y); y += 4.5; });
    });
    y += 4;
  }

  // Personnel
  if (!data.side) {
  doc.setFont('helvetica','bold'); doc.setFontSize(11); doc.text('Personal', ml, y); y += 6;
  if (!data.personnel.length) {
    doc.setFont('helvetica','italic'); doc.setFontSize(9); doc.text('Keine Personaldaten.', ml, y); y += 8;
  } else {
    doc.setFillColor(30,30,28); doc.rect(ml,y,cw,8,'F'); doc.setTextColor(255); doc.setFontSize(8);
    doc.text('Pos',ml+2,y+5.5); doc.text('Name',ml+25,y+5.5); doc.text('Arbeitszeit',ml+72,y+5.5); doc.text('Pause',ml+100,y+5.5); doc.text('Netto',ml+118,y+5.5); doc.text('Bewertung',ml+138,y+5.5);
    doc.setTextColor(0); y += 8;
    data.personnel.forEach(function(p,i) {
      if (i%2===1){doc.setFillColor(248,248,246);doc.rect(ml,y,cw,8,'F');}
      var v=timeToMins(p.start),b=timeToMins(p.end),pa=parseInt(p.pause)||0;
      var effB = (b !== null && v !== null && b < v) ? b + 1440 : b;
      var netStr='—'; if(v!==null&&b!==null&&effB>v){var n=Math.max(p.pos==='Zenjob'||p.pos==='Rockit'?4:3,(effB-v-pa)/60);netStr=n.toFixed(2)+' h';}
      // Same fest/frei rule as the cost lines below
      var posLabel = pdfStr(protBasePos(p, appUsers), '—');
      doc.text(truncatePdf(doc,posLabel,22),ml+2,y+5.5); doc.text(truncatePdf(doc,pdfStr(p.name,'—') + (p.att === 'verspaetet' ? ' (verspätet)' : ''),45),ml+25,y+5.5); doc.text(protIsAbsent(p) ? truncatePdf(doc, protAttLabel(p.att), 26) : pdfStr(p.start,'—')+' - '+pdfStr(p.end,'—'),ml+72,y+5.5); doc.text(pa+' Min',ml+100,y+5.5); doc.text(netStr,ml+118,y+5.5);
      if (p.pos === 'Zenjob' || p.pos === 'Rockit') doc.text(ratingPdfLabel(p.rating, p.isStar),ml+138,y+5.5);
      y+=8; if(y>270){doc.addPage();y=20;}
    }); y += 4;
  }
  } // end personnel (not on a Zusatz)

  // Incidents (free text → wrapped, can span pages)
  y += 4; if (y > 260) { doc.addPage(); y = 20; }
  doc.setFontSize(11); doc.setFont('helvetica','bold'); doc.text('Vorkommnisse / Feedback', ml, y); y += 6;
  doc.setFontSize(9);
  y = pdfWrappedRow(doc, 'Mängel:', data.damages, ml, ml+40, cw-40, y, 4.5, 280);
  y = pdfWrappedRow(doc, 'Vorkommnisse:', data.incidents, ml, ml+40, cw-40, y, 4.5, 280);
  y = pdfWrappedRow(doc, 'Feedback:', data.feedback, ml, ml+40, cw-40, y, 4.5, 280); y += 6;

  if ((!opts || opts.costs !== false) && !data.side) {
  // Costs, itemized with the same rules as calcProtCosts (custom rates, holiday) so the lines add up to the total
  if (y > 250) { doc.addPage(); y = 20; }
  doc.setDrawColor(24,95,165); doc.setLineWidth(0.5); doc.line(ml,y,ml+cw,y); y += 8;
  doc.setFontSize(12); doc.setFont('helvetica','bold'); doc.text('Nebenkalkulation (itemisiert):', ml, y); y += 6;
  doc.setFontSize(8); doc.setFont('helvetica','normal'); doc.setTextColor(100);
  var calcDate = (data.date && data.date !== '—') ? data.date : localDateStr();
  data.transports.forEach(function(t) {
    if (!t.type) return;
    var r = calcTransportCost(t.type, calcDate, t.cost, t.night);
    doc.text('- ' + t.type + (t.night ? ' (Nacht)' : '') + (t.driver ? ' (' + t.driver + ')' : '') + ': ' + r.toFixed(2) + ' EUR', ml + 5, y); y += 4;
    if (y > 280) { doc.addPage(); y = 20; }
    var drv = protDriverCost(t, appUsers);
    if (drv) {
      doc.text('- Fahrer ' + pdfStr(t.driver, '—') + ': ' + drv.hrs.toFixed(2) + 'h x ' + drv.rate.toFixed(2) + ' EUR = ' + drv.amount.toFixed(2) + ' EUR', ml + 5, y); y += 4;
      if (y > 280) { doc.addPage(); y = 20; }
    }
  });
  data.personnel.forEach(function(p) {
    var v = timeToMins(p.start), b = timeToMins(p.end), pa = parseInt(p.pause) || 0;
    var effB = (b !== null && v !== null && b < v) ? b + 1440 : b;
    if (v === null || b === null || effB <= v) return;
    var basePos = protBasePos(p, appUsers);
    var customRate = (!p.isTemp && p.userId) ? getEffectivePersonnelRate(basePos, p.userId, calcDate) : undefined;
    calcSplitShiftCosts(basePos, calcDate, !!entry.holiday, v, effB, pa, customRate).forEach(function(c) {
      var sub = c.hrs * c.rate;
      doc.text('- ' + (p.name || '—') + ' (' + c.desc + '): ' + c.hrs.toFixed(2) + 'h x ' + c.rate.toFixed(2) + ' EUR = ' + sub.toFixed(2) + ' EUR', ml + 5, y); y += 4;
      if (y > 280) { doc.addPage(); y = 20; }
    });
  });
  y += 2;
  doc.setFontSize(12); doc.setFont('helvetica','bold'); doc.setTextColor(24,95,165);
  doc.text('Gesamtkosten (geschätzt): ' + data.totalCost, ml, y); doc.setTextColor(0); y += 12;
  }

  // Signature
  if (entry.signature) {
    if (y+35>270){doc.addPage();y=20;}
    doc.setDrawColor(24,95,165); doc.setLineWidth(0.3); doc.line(ml,y,ml+cw,y); y+=8;
    doc.setFontSize(10); doc.setFont('helvetica','bold'); doc.setTextColor(0); doc.text('Unterschrift Aufbauleitung:', ml, y); y+=6;
    try { doc.addImage(entry.signature,'JPEG',ml,y,70,22); } catch(e){}
    y+=24; doc.setDrawColor(180); doc.line(ml,y,ml+70,y); y+=4;
    doc.setFontSize(8); doc.setFont('helvetica','normal'); doc.setTextColor(120); doc.text(data.al||'Aufbauleitung', ml, y); doc.setTextColor(0);
  }

  return doc;
  } finally {
    protState = savedProtState;
  }
}


// Top bar "…": rare actions of the form
if (typeof UI_TOPBAR_ITEMS !== 'undefined') {
  UI_TOPBAR_ITEMS.protokoll = function() { return [{ label: 'Formular leeren', action: 'clearProtForm', danger: true }]; };
}
