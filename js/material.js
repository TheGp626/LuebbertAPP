/* Material abhaken (Spec "Mengen abhaken und Abteilungs-Mails", Teil A).
 * AL, PL and the MA planned on an Einsatz tick off the positions of the Auftragsbestätigung (RPC order_check_items) or,
 * without one, the material lines of the Wochenplan, with the real quantity: once at Aufbau, once at Abbau.
 * One plan entry often covers several rooms of one Bestätigung (26-0287.01 CH II, .02 Saal Europa, .03 Foyer): all jobs
 * of that Bestätigung with the same day and phase are shown together, each still saved under its own job (list_key).
 * Every change goes to table order_checks at once and shows on every open phone through Supabase Realtime.
 * Offline, changes wait in localStorage and are sent when the phone is back online (the later change wins on the server).
 * Pure functions first (tested in tests/material.test.js), then the sheet. */

var MC_QUEUE_KEY = 'luebbert_mc_queue';
var MC_ITEMS_KEY = 'luebbert_mc_items_'; // + list key: last known positions for offline opening

// 'Abbau' / 'Teilabbau' / slot phase 'teardown' → 'abbau', everything else → 'aufbau'
function mcPhaseOf(actionOrPhase) {
  return /abbau|teardown/i.test(String(actionOrPhase || '')) ? 'abbau' : 'aufbau';
}

// Pictures: key of an item name (same rule as material_pictures.item_name_norm in the database)
function mcNormName(name) { return String(name == null ? '' : name).replace(/\s+/g, ' ').trim().toLowerCase(); }
// Product whose picture belongs to an item: the stored link first, else a product with exactly the same name; never a guess
function mcPictureFor(item, links, products) {
  var norm = mcNormName(item && item.name), list = products || [];
  var byId = function(id) { return list.find(function(p) { return p.id === id; }) || null; };
  var linked = links && links[norm] ? byId(links[norm]) : null;
  return linked || list.find(function(p) { return mcNormName(p.name) === norm; }) || null;
}
// True while a quantity or note field is focused: a rebuild of the list would drop what is typed there
function mcDeferRender(activeId) { return /^mc-(c?ist|note)-\d+$/.test(String(activeId || '')); }
// Picker order: products sharing the most words with the item name first; nothing shared (or no query) → all, by name
function mcRankProducts(query, products) {
  var words = mcNormName(query).split(/[^a-z0-9äöüß]+/).filter(function(w) { return w.length >= 2; });
  var byName = function(a, b) { return String(a.name).localeCompare(String(b.name), 'de'); };
  var scored = (products || []).map(function(p) {
    var n = mcNormName(p.name);
    return { p: p, score: words.filter(function(w) { return n.indexOf(w) !== -1; }).length };
  }).filter(function(x) { return x.score > 0; });
  if (!scored.length) return (products || []).slice().sort(byName);
  return scored.sort(function(a, b) { return b.score - a.score || byName(a.p, b.p); }).map(function(x) { return x.p; });
}
function mcJobKey(jobNo) { return 'job:' + jobNo; }
function mcPlanKey(date, eventKey) { return 'plan:' + date + '|' + String(eventKey || '').trim().toLowerCase().slice(0, 200); }
function mcIsJobNo(v) { return /^\d{2}-\d{4}\.\d{2}$/.test(String(v || '')); }

// order_check_items() result → positions [{key, group, name, soll}]. The key is the text of group and name (numbered when
// it repeats), like the plan list: a revised Bestätigung that adds or moves a position keeps every tick on its position
function mcJobItems(res) {
  var out = [], seen = {};
  ((res && res.materials) || []).forEach(function(g) {
    (g.items || []).forEach(function(it) {
      var q = Number(it.qty), name = String(it.name || '').trim();
      var base = 'j:' + (String(g.group || '').trim() + '|' + name).toLowerCase().slice(0, 180);
      seen[base] = (seen[base] || 0) + 1;
      out.push({ key: seen[base] > 1 ? base + '#' + seen[base] : base, group: g.group || '', name: name, soll: isFinite(q) ? q : null });
    });
  });
  return out;
}

// Material lines of a plan entry ("6 Flatsofa Eiche + Kissen schwarz") → positions; other lines ("Barbereich") are
// group headings. Key = the line's text, numbered when it repeats, so a re-upload with an added line keeps the ticks.
function mcPlanItems(lines) {
  var out = [], group = '', seen = {};
  (lines || []).forEach(function(raw) {
    var l = String(raw || '').trim(), m = /^(\d+)\s+(.+)$/.exec(l);
    if (!l) return;
    if (!m) { group = l; return; }
    var name = m[2].trim(), base = 'p:' + name.toLowerCase().slice(0, 180);
    seen[base] = (seen[base] || 0) + 1;
    out.push({ key: seen[base] > 1 ? base + '#' + seen[base] : base, group: group, name: name, soll: +m[1] });
  });
  return out;
}

// Jobs to tick for a plan entry: the linked ones plus every job of the same Bestätigung (26-0287.xx) with a slot on the
// same day and phase; the plan links each slot to one entry only, but the entry lists the material of all rooms
function mcJobsForShift(orders, slots) {
  var out = [], linked = (orders || []).filter(function(o) { return mcIsJobNo(o.job_no); });
  var add = function(j) { if (out.indexOf(j) === -1) out.push(j); };
  linked.forEach(function(o) { add(o.job_no); });
  linked.forEach(function(o) {
    var base = o.job_no.split('.')[0], day = String(o.start_at || '').slice(0, 10);
    (slots || []).forEach(function(s) {
      if (mcIsJobNo(s.job_no) && s.job_no.split('.')[0] === base && s.phase === o.phase && String(s.start_at || '').slice(0, 10) === day) add(s.job_no);
    });
  });
  return out.sort();
}

// Lines of positions from several lists (item.list = list_key): each position reads the rows of its own list
function mcLinesMulti(items, rows, phase) {
  var byList = {};
  (rows || []).forEach(function(r) { (byList[r.list_key] = byList[r.list_key] || []).push(r); });
  return (items || []).map(function(it) { return mcLines([it], mcIndexRows(byList[it.list] || []), phase)[0]; });
}

// "26-0287.01" / "26-0287.01, .02, .03"
function mcJobLabel(jobNos) {
  return (jobNos || []).map(function(j, i) { return i ? '.' + j.split('.')[1] : j; }).join(', ');
}

// Whole Bestätigung (Patryk 11.12.2026): job = { jobNo, name, setupStart, teardownStart } → day of the phase's start
function mcPhaseDay(job, phase) { return String((job && (phase === 'abbau' ? job.teardownStart : job.setupStart)) || '').slice(0, 10); }

// Alle (Patryk 11.12.2026): one row per article over all rooms, by exact name (spaces and case aside), A to Z.
// lines = mcLines output → [{ key, name, lines, base (null when a room has no Soll), ist (null until every room is ticked), fehlt, done }]
function mcCombine(lines) {
  var by = {}, out = [];
  (lines || []).forEach(function(l) {
    var k = mcNormName(l.item.name);
    if (!by[k]) { by[k] = { key: k, name: l.item.name, lines: [] }; out.push(by[k]); }
    by[k].lines.push(l);
  });
  out.forEach(function(c) {
    var ls = c.lines, sum = function(f) { return ls.reduce(function(a, l) { return a + (l[f] || 0); }, 0); };
    c.base = ls.some(function(l) { return l.base == null; }) ? null : sum('base');
    c.ist = ls.every(function(l) { return l.ist != null; }) ? sum('ist') : null;
    c.fehlt = sum('fehlt');
    c.done = ls.every(function(l) { return l.ist != null && l.fehlt === 0; });
  });
  return out.sort(function(a, b) { return a.name.localeCompare(b.name, 'de'); });
}

// Tick on a combined row → { write: [[line, qty]] } or { open: true } (a room without Soll: count it per room)
function mcComboTick(c) {
  if (c.done) return { write: c.lines.map(function(l) { return [l, null]; }) };
  if (c.lines.some(function(l) { return l.base == null; })) return { open: true };
  return { write: c.lines.filter(function(l) { return !(l.ist != null && l.fehlt === 0); }).map(function(l) { return [l, l.base]; }) };
}

// Amount typed on a combined row: the full total ticks every room, empty takes all back, one room takes it as it is;
// anything else can't be split by the app → { open: true } (enter it per room). Invalid → { open: false }.
function mcComboQty(c, v) {
  if (v === '' || v == null) return { write: c.lines.filter(function(l) { return l.ist != null; }).map(function(l) { return [l, null]; }) };
  var n = Number(v);
  if (!isFinite(n) || n < 0 || n >= 100000) return { open: false };
  if (c.lines.length === 1) return { write: [[c.lines[0], n]] };
  if (c.base != null && n === c.base) return { write: c.lines.map(function(l) { return [l, l.base]; }) };
  return { open: true };
}

// "Material" in the project folder: any tagged Einsatz leads to the whole Bestätigung
function mcFolderJob(rows) {
  var r = (rows || []).find(function(e) { return !e.cancelled && mcIsJobNo(e.job_no); });
  return r ? r.job_no : '';
}

// Opens on the shift's day; when no job starts that day (wrong dates in the Bestätigung) on everything
function mcDefaultView(jobs, phase, day) {
  return (jobs || []).some(function(j) { return mcPhaseDay(j, phase) === day; }) ? 'tag' : 'alle';
}

var MC_DOW = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
function _mcDayTitle(d) { var p = d.split('-').map(Number); return MC_DOW[new Date(p[0], p[1] - 1, p[2]).getDay()] + ' ' + p[2] + '.' + p[1] + '.'; }

// Positions (item.list = 'job:<nr>') → [{ key, title, items, folded }] for view 'tag' | 'raum' | 'alle'.
// Tag: the shift's day open and first, other days folded by date, jobs without a date last ("ohne Datum").
function mcSections(items, jobs, view, phase, day) {
  items = items || [];
  if (view === 'alle') return [{ key: 'alle', title: '', items: items, folded: false }];
  var byJob = {};
  (jobs || []).forEach(function(j) { byJob['job:' + j.jobNo] = j; });
  var keyOf = view === 'raum' ? function(it) { return String(it.list || '').slice(4); }
    : function(it) { return mcPhaseDay(byJob[it.list], phase); };
  var secs = {};
  items.forEach(function(it) { var k = keyOf(it); (secs[k] = secs[k] || []).push(it); });
  var keys = Object.keys(secs).sort();
  if (view === 'raum') return keys.map(function(k) { return { key: k, title: String((byJob['job:' + k] || {}).name || k).replace(/\s*\/\/\s*/g, ' / '), items: secs[k], folded: false }; });
  keys.sort(function(a, b) { return (a === day ? -1 : b === day ? 1 : 0) || (!a) - (!b) || (a < b ? -1 : a > b ? 1 : 0); });
  return keys.map(function(k) { return { key: k, title: k ? _mcDayTitle(k) : 'ohne Datum', items: secs[k], folded: k !== day }; });
}

// rows (order_checks of one list) → { 'aufbau|key': row, 'abbau|key': row }
function mcIndexRows(rows) {
  var by = {};
  (rows || []).forEach(function(r) { by[r.phase + '|' + r.item_key] = r; });
  return by;
}

// What a position starts from: Soll at Aufbau; at Abbau what was really set up (Aufbau Ist), else the Soll
function mcBase(item, by, phase) {
  if (phase === 'abbau') {
    var up = by['aufbau|' + item.key];
    if (up && up.qty != null) return Number(up.qty); // taken back at Aufbau → the Soll again
  }
  return item.soll == null ? null : Number(item.soll);
}

// One line per position: base, Ist (null = not ticked yet or taken back), Fehlmenge, note and who changed it
function mcLines(items, by, phase) {
  return (items || []).map(function(it) {
    var r = by[phase + '|' + it.key] || null, base = mcBase(it, by, phase);
    var ist = r && r.qty != null ? Number(r.qty) : null;
    var fehlt = ist != null && base != null && ist < base ? base - ist : 0;
    return { item: it, base: base, ist: ist, fehlt: fehlt, note: r ? (r.note || '') : '', by: r ? r.updated_by : null, at: r ? r.updated_at : null };
  });
}

// "38 von 52 abgehakt, 3 mit Fehlmenge"
function mcSummary(lines) {
  var done = 0, short = 0;
  (lines || []).forEach(function(l) { if (l.ist != null) done++; if (l.fehlt > 0) short++; });
  return { done: done, total: (lines || []).length, short: short,
    text: done + ' von ' + (lines || []).length + ' abgehakt' + (short ? ', ' + short + ' mit Fehlmenge' : '') };
}

// "Fehlmengen laut Auftrag" for the protocol: ticked positions with less than their base, plus positions with a note
function mcShortages(items, rows, phase) {
  return mcLines(items, mcIndexRows(rows), phase)
    .filter(function(l) { return l.fehlt > 0 || (l.ist != null && l.note.trim()); })
    .map(function(l) { return { name: l.item.name, soll: l.base, ist: l.ist, fehlt: l.fehlt, note: l.note.trim() }; });
}

// "Stuhl Clara: 10 → 8, fehlt 2 (2 mit Kratzern)"
function mcShortageText(s) {
  return s.name + ': ' + (s.soll == null ? '?' : s.soll) + ' → ' + s.ist + (s.fehlt > 0 ? ', fehlt ' + s.fehlt : '') + (s.note ? ' (' + s.note + ')' : '');
}

// Offline queue: one pending row per list + phase + position, the newest change wins
function mcQueuePut(queue, row) {
  var k = row.list_key + '|' + row.phase + '|' + row.item_key;
  var out = (queue || []).filter(function(r) { return r.list_key + '|' + r.phase + '|' + r.item_key !== k; });
  out.push(row);
  return out;
}

// Server rows + own pending changes (a pending change is newer than what the server sent until it is flushed)
function mcWithPending(rows, queue, listKey) {
  var by = mcIndexRows(rows);
  (queue || []).forEach(function(q) {
    if (q.list_key !== listKey) return;
    var cur = by[q.phase + '|' + q.item_key];
    if (!cur || !cur.changed_at || q.changed_at >= cur.changed_at) by[q.phase + '|' + q.item_key] = Object.assign({}, cur || {}, q, { _pending: true });
  });
  return Object.keys(by).map(function(k) { return by[k]; });
}

// Which list to show. A list that was started stays, even when the Auftragsbestätigung comes later (no tick is lost);
// then switchToJob tells the sheet to offer the switch.
function mcPickSource(jobItems, planItems, jobRows, planRows) {
  var hasJob = (jobItems || []).length > 0, hasPlan = (planItems || []).length > 0;
  if (hasJob && hasPlan && (planRows || []).length && !(jobRows || []).length) return { use: 'plan', switchToJob: true };
  if (hasJob) return { use: 'job', switchToJob: false };
  if (hasPlan) return { use: 'plan', switchToJob: false };
  return { use: null, switchToJob: false };
}

// Sheet (browser only)

var _mc = null; // { listKeys (job lists or the plan list), phase, items, rows, channel, live, lastSync, alt }

function _mcQueue() { try { return JSON.parse(localStorage.getItem(MC_QUEUE_KEY) || '[]'); } catch (e) { return []; } }
function _mcSaveQueue(q) { try { localStorage.setItem(MC_QUEUE_KEY, JSON.stringify(q)); } catch (e) { /* storage full: stays in memory */ } }
function _mcRole() { return typeof userRole !== 'undefined' ? userRole : null; }
function _mcCanWrite() { var r = _mcRole(); return r && r !== 'Gast' && r !== 'Buchhaltung'; }

function _mcUserName(id) {
  if (!id) return '';
  var lists = [typeof appUsers !== 'undefined' ? appUsers : [], typeof allUsers !== 'undefined' ? allUsers : []];
  for (var i = 0; i < lists.length; i++) {
    var u = (lists[i] || []).find(function(x) { return x.id === id; });
    if (u) return u.full_name || '';
  }
  return (typeof currentUser !== 'undefined' && currentUser && currentUser.id === id) ? 'du' : '';
}

// The plan entry has material lines, or an Auftrag is linked to it → "Material abhaken" makes sense
function mcHasMaterial(s) {
  if (!s) return false;
  var lines = typeof planMaterialLines === 'function' ? planMaterialLines(s) : [];
  return mcPlanItems(lines).length > 0 || ((s._orders || []).some(function(o) { return mcIsJobNo(o.job_no); }));
}

// AL/PL/Admin/Buchhaltung everywhere; an MA only on own Einsätze
function mcCanOpen(s) {
  var role = _mcRole();
  if (['AL', 'PL', 'Admin', 'Buchhaltung'].indexOf(role) !== -1) return true;
  return role === 'MA' && typeof wpMyAssignment === 'function' && !!wpMyAssignment(s);
}

function mcButtonHtml(s, cls) {
  if (!s || !mcHasMaterial(s) || !mcCanOpen(s)) return '';
  return '<button type="button" class="btn ' + (cls || '') + ' mc-open-btn" onclick="event.stopPropagation(); openMaterialCheckForShift(\'' + s.id + '\')">Material abhaken</button>';
}

function openMaterialCheckForShift(shiftId) {
  var s = typeof _wpShiftCache !== 'undefined' ? _wpShiftCache[shiftId] : null;
  if (!s) return;
  var parsed = typeof planShiftFromDb === 'function' ? planShiftFromDb(s) : s;
  var order = (s._orders || []).find(function(o) { return mcIsJobNo(o.job_no); });
  openMaterialCheck({ shift: s, date: s.date, jobNos: mcJobsForShift(s._orders, typeof _wpSlots !== 'undefined' ? _wpSlots : null),
    phase: order ? mcPhaseOf(order.phase) : mcPhaseOf(typeof planGuessAction === 'function' ? planGuessAction(parsed.wann) : '') });
}

// From the project folder (Patryk 11.12.2026): no date, the whole Bestätigung as one list; ticks count for today
function openMaterialCheckForFolder(jobNo) {
  if (!mcIsJobNo(jobNo)) return;
  openMaterialCheck({ jobNos: [jobNo], date: typeof localDateStr === 'function' ? localDateStr() : new Date().toISOString().slice(0, 10), phase: 'aufbau', view: 'alle' });
}

// From the protocol form: Projektnummer + date + action; the plan entry of that day is looked up by event name
async function openMaterialCheckForProtocol() {
  var val = function(id) { return ((document.getElementById(id) || {}).value || '').trim(); };
  var date = val('prot-date'), event = val('prot-event'), jobNo = (typeof protJobNo === 'function' ? protJobNo(val('prot-job')) : val('prot-job'));
  if (!date) { if (typeof showToast === 'function') showToast('Erst das Datum eintragen.'); return; }
  openMaterialCheck({ jobNos: mcIsJobNo(jobNo) ? [jobNo] : [], date: date, eventName: event, phase: mcPhaseOf(val('prot-action')), fromProtocol: true,
    onClose: function() { if (typeof refreshProtShortages === 'function') refreshProtShortages(); } });
}

async function _mcPlanShiftFor(date, eventName) {
  if (!date || !eventName || typeof supabaseClient === 'undefined') return null;
  try {
    var r = await supabaseClient.from('plan_shifts').select('*, plan_assignments(*)').eq('date', date);
    if (r.error) throw r.error;
    var key = eventName.trim().toLowerCase();
    return (r.data || []).find(function(s) { return planEventKey(planShiftFromDb(s)) === key; }) || null;
  } catch (e) { console.error('Material: Plan-Eintrag laden', e); return null; }
}

async function _mcJobForShift(s) {
  if (!s || typeof supabaseClient === 'undefined') return '';
  var keys = (s.keys && s.keys.length) ? s.keys : [s.key].filter(Boolean);
  if (!keys.length) return '';
  try {
    var r = await supabaseClient.from('order_plan_links').select('job_no, phase, plan_date, plan_key').eq('plan_date', s.date);
    if (r.error) throw r.error;
    var hit = (r.data || []).find(function(l) { return keys.indexOf(l.plan_key) !== -1 && mcIsJobNo(l.job_no); });
    return hit ? hit.job_no : '';
  } catch (e) { console.error('Material: Auftrag zum Plan-Eintrag', e); return ''; }
}

function _mcSheet() {
  var m = document.getElementById('mc-modal');
  if (!m) {
    m = document.createElement('div');
    m.id = 'mc-modal';
    m.className = 'sig-modal ui-sheet';
    m.style.setProperty('--sheet-w', '640px');
    m.innerHTML = '<div class="sig-modal-inner mc-inner"></div>';
    m.addEventListener('click', function(e) { if (e.target === m) closeMaterialCheck(); });
    document.body.appendChild(m);
  }
  m.classList.add('open');
  return m.firstChild;
}

var _mcOpenSeq = 0; // a newer open or a close makes a still loading open stop (no second channel, no sheet reopening)
function closeMaterialCheck() {
  _mcOpenSeq++;
  var m = document.getElementById('mc-modal');
  if (m) m.classList.remove('open');
  if (_mc && _mc.channel && typeof supabaseClient !== 'undefined') { try { supabaseClient.removeChannel(_mc.channel); } catch (e) { /* already gone */ } }
  var cb = _mc && _mc.onClose;
  _mc = null;
  if (typeof cb === 'function') cb();
}

function _mcHead(title) {
  return '<div class="ui-sheet-head"><h3 class="ui-title" style="font-size:18px;">' + escapeHtml(title) + '</h3>' +
    '<button type="button" class="ui-icon-btn" aria-label="Schließen" onclick="closeMaterialCheck()">' +
    '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>';
}

// opts: { shift?, jobNos?, date, eventName?, phase, view?, fromProtocol?, onClose? }
async function openMaterialCheck(opts) {
  if (_mc) closeMaterialCheck();
  var seq = ++_mcOpenSeq;
  var box = _mcSheet();
  box.innerHTML = _mcHead('Material abhaken') + '<div class="wp-empty">Lädt…</div>';
  var shift = opts.shift || (opts.eventName ? await _mcPlanShiftFor(opts.date, opts.eventName) : null);
  var jobNos = (opts.jobNos && opts.jobNos.length) ? opts.jobNos : [];
  if (!jobNos.length && shift) { var j1 = await _mcJobForShift(shift); if (j1) jobNos = [j1]; }
  var parsed = shift && typeof planShiftFromDb === 'function' ? planShiftFromDb(shift) : shift;
  var planKey = shift ? mcPlanKey(shift.date, planEventKey(parsed)) : null;
  var planItems = shift ? mcPlanItems(planMaterialLines(parsed)).map(function(it) { return Object.assign(it, { list: planKey }); }) : [];
  // The other rooms of the same Bestätigung on that day (RPC order_check_group); without it (offline) the known jobs only
  // The whole Bestätigung (RPC order_check_event, Patryk 11.12.2026); a database without it: the rooms of the same day
  var group = {}, jobs = [];
  if (jobNos.length) {
    try {
      var gr = await supabaseClient.rpc('order_check_event', { p_job: jobNos[0] });
      if (gr.error && (gr.error.code === 'PGRST202' || gr.error.code === '42883')) {
        gr = await supabaseClient.rpc('order_check_group', { p_job: jobNos[0], p_phase: (opts.phase || 'aufbau') === 'abbau' ? 'teardown' : 'setup' });
      }
      if (gr.error) throw gr.error;
      (Array.isArray(gr.data) ? gr.data : []).forEach(function(j) {
        if (!mcIsJobNo(j.jobNo)) return;
        group[j.jobNo] = j;
        jobs.push({ jobNo: j.jobNo, name: j.name || j.jobNo, setupStart: j.setupStart || '', teardownStart: j.teardownStart || '' });
        if (jobNos.indexOf(j.jobNo) === -1) jobNos.push(j.jobNo);
      });
      jobNos.sort();
    } catch (e) { console.warn('Material: weitere Räume', e); }
  }
  var jobKeys = jobNos.map(mcJobKey);
  var cached = function(k) { try { return JSON.parse(localStorage.getItem(MC_ITEMS_KEY + k) || 'null'); } catch (e) { return null; } };
  var jobItems = [], jobNames = [], rows = [], offline = false;
  for (var ji = 0; ji < jobNos.length; ji++) {
    var jobNo = jobNos[ji], jobKey = jobKeys[ji], its = [], nm = '';
    try {
      var ir = group[jobNo] ? { data: group[jobNo] } : await supabaseClient.rpc('order_check_items', { p_job: jobNo });
      if (ir.error) throw ir.error;
      its = mcJobItems(ir.data);
      nm = (ir.data && ir.data.name) || '';
      if (its.length) try { localStorage.setItem(MC_ITEMS_KEY + jobKey, JSON.stringify({ items: its, name: nm })); } catch (e) { /* full */ }
    } catch (e) {
      console.error('Material: Positionen laden', e);
      var c = cached(jobKey);
      if (c) { its = c.items || []; nm = c.name || ''; offline = true; }
    }
    its.forEach(function(it) { it.list = jobKey; jobItems.push(it); });
    if (nm) jobNames.push(nm);
  }
  var keys = jobKeys.concat(planKey ? [planKey] : []);
  if (keys.length) {
    try {
      var rr = await supabaseClient.from('order_checks').select('*').in('list_key', keys);
      if (rr.error) throw rr.error;
      rows = rr.data || [];
    } catch (e) { console.error('Material: Haken laden', e); offline = true; }
  }
  if (seq !== _mcOpenSeq) return;
  var pick = mcPickSource(jobItems, planItems, rows.filter(function(r) { return jobKeys.indexOf(r.list_key) !== -1; }), rows.filter(function(r) { return r.list_key === planKey; }));
  if (!pick.use) {
    box.innerHTML = _mcHead('Material abhaken') + '<div class="wp-empty">' + (offline
      ? 'Ohne Netz und ohne gespeicherte Liste geht es gerade nicht. Versuch es mit Netz noch einmal.'
      : 'Für diesen Einsatz gibt es weder eine Auftragsbestätigung noch Material im Wochenplan.') + '</div>';
    return;
  }
  var useJob = pick.use === 'job', jobSource = 'aus Auftragsbestätigung ' + (jobs.length > 1 ? jobNos[0].split('.')[0] + ', ' + jobs.length + ' Räume'
    : mcJobLabel(jobNos) + (jobNames.length ? ' (' + jobNames.join(', ') + ')' : ''));
  _mc = {
    listKeys: useJob ? jobKeys : [planKey], items: useJob ? jobItems : planItems,
    source: useJob ? jobSource : 'aus dem Wochenplan',
    alt: pick.switchToJob ? { listKeys: jobKeys, items: jobItems, source: jobSource } : null,
    phase: opts.phase || 'aufbau', date: (shift && shift.date) || opts.date,
    planKeys: shift ? ((shift.keys && shift.keys.length) ? shift.keys : [shift.key]).filter(Boolean) : [],
    rows: rows, live: false, lastSync: offline ? null : new Date(), onClose: opts.onClose || null, openNote: {},
    jobs: jobs, unfolded: {}, openCombo: {}
  };
  _mc.view = opts.view || mcDefaultView(jobs, _mc.phase, _mc.date);
  _mcSubscribe();
  _mcRender();
  _mcLoadPictures(); // pictures are optional: the list is already there
  _mcFlush();
}

function mcSwitchToJob() {
  if (!_mc || !_mc.alt) return;
  if (!confirm('Zur Liste aus der Auftragsbestätigung wechseln? Die Haken aus dem Wochenplan bleiben gespeichert, zählen dann aber nicht mehr.')) return;
  var alt = _mc.alt;
  if (_mc.channel) { try { supabaseClient.removeChannel(_mc.channel); } catch (e) { /* gone */ } }
  Object.assign(_mc, { listKeys: alt.listKeys, items: alt.items, source: alt.source, alt: null, channel: null, live: false });
  _mcSubscribe();
  _mcRender();
}

function _mcSubscribe() {
  if (!_mc || typeof supabaseClient === 'undefined' || !supabaseClient.channel) return;
  var keys = _mc.listKeys.slice();
  var ch = supabaseClient.channel('mc-' + keys[0].replace(/[^A-Za-z0-9]/g, '-') + '-' + Date.now());
  keys.forEach(function(key) {
    ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: 'order_checks', filter: 'list_key=eq.' + key }, function(p) {
      if (!_mc || _mc.listKeys.indexOf(key) === -1) return;
      var row = p.new && p.new.list_key ? p.new : null, old = p.old || {};
      _mc.rows = _mc.rows.filter(function(r) {
        var k = row || old;
        return !(r.list_key === k.list_key && r.phase === k.phase && r.item_key === k.item_key);
      });
      if (row) _mc.rows.push(row);
      _mc.lastSync = new Date();
      _mcRender();
    });
  });
  _mc.channel = ch
    .subscribe(function(status) {
      if (!_mc) return;
      _mc.live = status === 'SUBSCRIBED';
      if (_mc.live) _mc.lastSync = new Date();
      _mcRenderStatus();
    });
}

function _mcLines() {
  var q = _mcQueue(), rows = [];
  _mc.listKeys.forEach(function(k) { rows = rows.concat(mcWithPending(_mc.rows.filter(function(r) { return r.list_key === k; }), q, k)); });
  return mcLinesMulti(_mc.items, rows, _mc.phase);
}

function _mcStatusHtml() {
  var pending = _mcQueue().filter(function(r) { return _mc && _mc.listKeys.indexOf(r.list_key) !== -1; }).length;
  var online = _mc.live && (typeof navigator === 'undefined' || navigator.onLine !== false);
  var t = _mc.lastSync ? _mc.lastSync.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '';
  return '<span class="mc-dot ' + (online ? 'mc-dot-live' : '') + '"></span>' + (online ? 'live' : 'offline' + (t ? ', zuletzt ' + t : '')) +
    (pending ? ' · ' + pending + (pending === 1 ? ' Änderung wartet' : ' Änderungen warten') + ' auf Netz' : '');
}

function _mcRenderStatus() {
  var el = document.getElementById('mc-status');
  if (el && _mc) el.innerHTML = _mcStatusHtml();
}

function _mcRender() {
  var m = document.getElementById('mc-modal');
  if (!m || !_mc) return;
  var lines = _mcLines(), sum = mcSummary(lines), write = _mcCanWrite();
  var focus = document.activeElement && document.activeElement.id; // keep the field being typed in
  var group = null, body = '';
  var rowHtml = function(l, room) {
    var it = l.item, h = '';
    if (!room && it.group !== group) { group = it.group; if (group) h += '<div class="mc-group">' + escapeHtml(group) + '</div>'; }
    var who = l.by ? _mcUserName(l.by) : '', at = l.at ? new Date(l.at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '';
    var idx = _mc.items.indexOf(it);
    return h + '<div class="mc-row' + (l.ist != null ? (l.fehlt > 0 ? ' mc-short' : ' mc-done') : '') + '">' +
      '<button type="button" class="mc-check" aria-label="' + escapeHtml(it.name + (l.ist != null && l.fehlt === 0 ? ' zurücknehmen' : ' vollständig')) + '"' + (write ? ' onclick="mcTick(' + idx + ')"' : ' disabled') + '>' +
        (l.ist != null && l.fehlt === 0 ? '✓' : '') + '</button>' +
      '<div class="mc-main"><div class="mc-name">' + escapeHtml(room || it.name) + '</div>' +
        '<div class="mc-meta">' + (_mc.phase === 'abbau' ? 'aufgebaut ' : 'Soll ') + (l.base == null ? '?' : l.base) +
          (l.fehlt > 0 ? ' · <b class="mc-fehlt">fehlt ' + l.fehlt + '</b>' : '') +
          (who || at ? ' · ' + escapeHtml([who, at].filter(Boolean).join(' ')) : '') + '</div>' +
        (l.note || _mc.openNote[it.key] ? '<input type="text" class="meta-input mc-note" id="mc-note-' + idx + '" maxlength="500" placeholder="Bemerkung, z. B. 2 mit Kratzern" value="' + escapeHtml(l.note) + '"' +
          (write ? ' onchange="mcNote(' + idx + ', this.value)"' : ' disabled') + '>' : (write ? '<button type="button" class="ord-textbtn mc-note-btn" onclick="mcOpenNote(' + idx + ')">+ Bemerkung</button>' : '')) +
      '</div>' +
      _mcPicHtml(it, idx, write) +
      '<input type="number" min="0" step="1" inputmode="numeric" class="meta-input mc-ist" id="mc-ist-' + idx + '" aria-label="' + escapeHtml('Ist-Menge ' + it.name) + '" placeholder="Ist" value="' + (l.ist == null ? '' : l.ist) + '"' +
        (write ? ' onchange="mcSetQty(' + idx + ', this.value)"' : ' disabled') + '>' +
    '</div>';
  };
  // A Bestätigung with dated jobs: sections by day / room / one list, each with its own progress (Patryk 11.12.2026)
  var sectioned = _mc.listKeys[0] && _mc.listKeys[0].indexOf('job:') === 0 && (_mc.jobs || []).some(function(j) { return j.setupStart || j.teardownStart; });
  if (!sectioned) lines.forEach(function(l) { body += rowHtml(l); });
  else if (_mc.view === 'alle') {
    // one row per article over all rooms; ✓ or the full total ticks every room, a smaller number opens the rooms
    var roomOf = function(l) { var j = (_mc.jobs || []).find(function(x) { return 'job:' + x.jobNo === l.item.list; }); return String((j && j.name) || l.item.list.slice(4)).replace(/\s*\/\/\s*/g, ' / '); };
    _mc._combos = mcCombine(lines);
    _mc._combos.forEach(function(c, ci) {
      var open = !!_mc.openCombo[c.key], multi = c.lines.length > 1, idx0 = _mc.items.indexOf(c.lines[0].item);
      body += '<div class="mc-row mc-combo' + (c.done ? ' mc-done' : c.fehlt > 0 ? ' mc-short' : '') + '">' +
        '<button type="button" class="mc-check" aria-label="' + escapeHtml(c.name + (c.done ? ' zurücknehmen' : ' vollständig')) + '"' + (write ? ' onclick="mcComboTickUi(' + ci + ')"' : ' disabled') + '>' + (c.done ? '✓' : '') + '</button>' +
        '<div class="mc-main"><div class="mc-name">' + escapeHtml(c.name) + '</div>' +
          '<div class="mc-meta">' + (_mc.phase === 'abbau' ? 'aufgebaut ' : 'Soll ') + (c.base == null ? '?' : c.base) +
            (c.fehlt > 0 ? ' · <b class="mc-fehlt">fehlt ' + c.fehlt + '</b>' : '') + '</div>' +
          (multi ? '<button type="button" class="ord-textbtn mc-rooms-btn" aria-expanded="' + open + '" onclick="mcToggleCombo(' + ci + ')">' + c.lines.length + ' Räume</button>' : '') +
        '</div>' +
        _mcPicHtml(c.lines[0].item, idx0, write) +
        '<input type="number" min="0" step="1" inputmode="numeric" class="meta-input mc-ist" id="mc-cist-' + ci + '" aria-label="' + escapeHtml('Ist-Menge ' + c.name + ' gesamt') + '" placeholder="Ist" value="' + (c.ist == null ? '' : c.ist) + '"' +
          (write ? ' onchange="mcComboQtyUi(' + ci + ', this.value)"' : ' disabled') + '>' +
      '</div>';
      if (multi && open) body += '<div class="mc-rooms">' + c.lines.map(function(l) { return rowHtml(l, roomOf(l)); }).join('') + '</div>';
    });
  } else {
    var lineOf = new Map(lines.map(function(l) { return [l.item, l]; }));
    mcSections(_mc.items, _mc.jobs, _mc.view, _mc.phase, _mc.date).forEach(function(sec) {
      var sl = sec.items.map(function(it) { return lineOf.get(it); }), ss = mcSummary(sl);
      var folded = sec.folded !== !!_mc.unfolded[sec.key], pct = ss.total ? Math.round(ss.done / ss.total * 100) : 0;
      group = null;
      if (sec.title) {
        body += '<button type="button" class="mc-sec' + (ss.done === ss.total ? ' mc-sec-done' : '') + (ss.short ? ' mc-sec-short' : '') + '" aria-expanded="' + !folded + '"' +
          ' onclick="mcToggleSection(\'' + escapeHtml(sec.key) + '\')"><span class="mc-sec-title">' + escapeHtml(sec.title) + '</span>' +
          '<span class="mc-sec-count">' + ss.done + ' von ' + ss.total + (ss.short ? ', ' + ss.short + ' mit Fehlmenge' : '') + '</span>' +
          '<span class="mc-sec-bar" style="--p:' + pct + '%"></span></button>';
      }
      if (!folded) body += '<div class="mc-sec-body">' + sl.map(rowHtml).join('') + '</div>';
    });
  }
  m.firstChild.innerHTML = _mcHead('Material abhaken') + '<div class="mc-stick">' +
    '<div class="mc-top"><div class="ui-sub">' + escapeHtml(_mc.source) + '</div>' +
      '<div class="mc-status" id="mc-status">' + _mcStatusHtml() + '</div></div>' +
    (_mc.alt ? '<div class="mc-hint">Auftragsbestätigung ist jetzt da. <button type="button" class="ord-textbtn" onclick="mcSwitchToJob()">Zur Liste wechseln</button></div>' : '') +
    '<div class="ui-seg mc-phase">' + ['aufbau', 'abbau'].map(function(p) {
      return '<button type="button" class="' + (_mc.phase === p ? 'active' : '') + '" onclick="mcSetPhase(\'' + p + '\')">' + (p === 'aufbau' ? 'Aufbau' : 'Abbau (zurück)') + '</button>';
    }).join('') + '</div>' +
    (sectioned ? '<div class="ui-seg mc-view">' + [['tag', 'Tag'], ['raum', 'Raum'], ['alle', 'Alle']].map(function(v) {
      return '<button type="button" class="' + (_mc.view === v[0] ? 'active' : '') + '" aria-pressed="' + (_mc.view === v[0]) + '" onclick="mcSetView(\'' + v[0] + '\')">' + v[1] + '</button>';
    }).join('') + '</div>' : '') +
    '<div class="mc-sum"><b>' + escapeHtml(sum.text) + '</b><span class="mc-sec-bar" style="--p:' + (sum.total ? Math.round(sum.done / sum.total * 100) : 0) + '%"></span></div>' +
    (write ? '' : '<div class="ui-sub">Nur lesen.</div>') + '</div>' +
    '<div class="mc-list">' + body + '</div>';
  if (focus) { var f = document.getElementById(focus); if (f) f.focus(); }
}

// Pictures (Daniel, 27.11.): a thumbnail per position from the Produkte catalog; people who tick link a position to a product once
var _mcPics = null; // { links: {itemNameNorm: productId}, info: {itemNameNorm: {by, at}}, products: [{id, name, images: [{image_url, media_type}]}] }
var _mcPickIdx = null;
async function _mcLoadPictures() {
  if (_mcPics || typeof supabaseClient === 'undefined') return;
  try {
    var res = await Promise.all([
      supabaseClient.from('material_pictures').select('item_name_norm, product_id, linked_by, linked_at'),
      supabaseClient.from('products').select('id, name, product_images(image_url, media_type, sort_order)').order('name')
    ]);
    if (res[0].error) throw res[0].error;
    if (res[1].error) throw res[1].error;
    var links = {}, info = {};
    (res[0].data || []).forEach(function(l) { links[l.item_name_norm] = l.product_id; info[l.item_name_norm] = { by: l.linked_by, at: l.linked_at }; });
    var products = (res[1].data || []).map(function(p) {
      return { id: p.id, name: p.name, images: (p.product_images || []).slice().sort(function(a, b) { return (a.sort_order || 0) - (b.sort_order || 0); }) };
    });
    _mcPics = { links: links, info: info, products: products };
    var typing = document.activeElement && document.activeElement.id;
    if (_mc && mcDeferRender(typing)) {
      // redraw once the field is left (its change event has saved the value by then)
      document.activeElement.addEventListener('blur', function() { if (_mc) _mcRender(); }, { once: true });
    } else if (_mc) _mcRender();
  } catch (e) { console.warn('Material: Bilder', e); } // no pictures, the list works as before
}
function _mcSafe(u) { return typeof produktSafeUrl === 'function' ? produktSafeUrl(u) : u; }
// First picture (not video) of a product as a safe URL, or ''
function _mcThumb(prod) {
  var img = prod && (prod.images || []).find(function(i) { return i.media_type !== 'video' && _mcSafe(i.image_url); });
  return img ? _mcSafe(img.image_url) : '';
}
function _mcProductFor(it) { return _mcPics ? mcPictureFor(it, _mcPics.links, _mcPics.products) : null; }
function _mcPicHtml(it, idx, write) {
  if (!_mcPics) return '';
  var prod = _mcProductFor(it), url = _mcThumb(prod);
  if (url) {
    return '<div class="mc-pic"><button type="button" class="mc-pic-btn" onclick="mcShowPicture(' + idx + ')" aria-label="' + escapeHtml('Bild von ' + it.name) + '">' +
      '<img src="' + escapeHtml(url) + '" alt="" loading="lazy"></button>' +
      (write ? '<button type="button" class="ord-textbtn mc-pic-edit" onclick="mcPickPicture(' + idx + ')">ändern</button>' : '') + '</div>';
  }
  return write ? '<div class="mc-pic"><button type="button" class="ord-textbtn mc-pic-add" onclick="mcPickPicture(' + idx + ')">Bild</button></div>' : '';
}
function mcShowPicture(idx) {
  var prod = _mc && _mcProductFor(_mc.items[idx]);
  if (!prod || typeof openLightbox !== 'function') return;
  var list = (prod.images || []).filter(function(i) { return _mcSafe(i.image_url); }).map(function(i) { return { url: _mcSafe(i.image_url), type: i.media_type || 'image' }; });
  openLightbox(list, 0);
}
function mcPickPicture(idx) {
  if (!_mc || !_mcPics || !_mcCanWrite() || typeof pinSheetOpen !== 'function') return;
  _mcPickIdx = idx;
  var it = _mc.items[idx], norm = mcNormName(it.name), info = _mcPics.info[norm], linked = _mcPics.links[norm];
  var who = info && info.by ? _mcUserName(info.by) : '', at = info && info.at ? new Date(info.at).toLocaleDateString('de-DE') : '';
  pinSheetOpen({ title: 'Bild wählen', body: '<p class="ui-sub" style="margin:0 0 8px;">' + escapeHtml(it.name) + '</p>' +
    (linked ? '<p class="ui-sub" style="margin:0 0 8px;">Verknüpft' + (who || at ? ' von ' + escapeHtml([who, at].filter(Boolean).join(', ')) : '') +
      '. <button type="button" class="ord-textbtn" onclick="mcUnlinkPicture(' + idx + ')">Verknüpfung entfernen</button></p>' : '') +
    '<input type="search" class="meta-input" id="mc-pick-q" value="' + escapeHtml(it.name) + '" oninput="_mcPickRender()" aria-label="Produkt suchen">' +
    '<div class="mc-pick-list" id="mc-pick-list"></div>' });
  _mcPickRender();
}
function _mcPickRender() {
  var box = document.getElementById('mc-pick-list'), q = document.getElementById('mc-pick-q');
  if (!box || !_mcPics) return;
  var list = mcRankProducts(q ? q.value : '', _mcPics.products).slice(0, 40);
  box.innerHTML = list.map(function(p) {
    var url = _mcThumb(p);
    return '<button type="button" class="mc-pick-row" onclick="mcLinkPicture(' + _mcPickIdx + ', \'' + escapeHtml(p.id) + '\')">' +
      (url ? '<img src="' + escapeHtml(url) + '" alt="" loading="lazy">' : '<span class="mc-pick-none"></span>') + '<span>' + escapeHtml(p.name) + '</span></button>';
  }).join('') || '<div class="ui-sub">Keine Produkte.</div>';
}
async function mcLinkPicture(idx, productId) {
  if (!_mc || !_mcPics) return;
  var norm = mcNormName(_mc.items[idx].name), uid = typeof currentUser !== 'undefined' && currentUser ? currentUser.id : null;
  try {
    var r = await supabaseClient.from('material_pictures').upsert({ item_name_norm: norm, product_id: productId, linked_by: uid, linked_at: new Date().toISOString() }, { onConflict: 'item_name_norm' }).select('item_name_norm');
    if (r.error || !r.data || !r.data.length) throw r.error || new Error('nicht gespeichert');
  } catch (e) {
    console.error('Material: Bild verknüpfen', e);
    showToast('Nicht gespeichert. Prüf deine Verbindung.', 'danger');
    return;
  }
  _mcPics.links[norm] = productId; _mcPics.info[norm] = { by: uid, at: new Date().toISOString() };
  closePinSheet(); _mcRender();
}
async function mcUnlinkPicture(idx) {
  if (!_mc || !_mcPics) return;
  var norm = mcNormName(_mc.items[idx].name);
  try {
    var r = await supabaseClient.from('material_pictures').delete().eq('item_name_norm', norm).select('item_name_norm');
    if (r.error) throw r.error;
  } catch (e) {
    console.error('Material: Verknüpfung entfernen', e);
    showToast('Nicht gespeichert. Prüf deine Verbindung.', 'danger');
    return;
  }
  delete _mcPics.links[norm]; delete _mcPics.info[norm];
  closePinSheet(); _mcRender();
}

function mcSetPhase(p) { if (_mc) { _mc.phase = p; _mc.unfolded = {}; _mcRender(); } }
function mcSetView(v) { if (_mc) { _mc.view = v; _mc.unfolded = {}; _mcRender(); } }
function mcToggleCombo(ci) { var c = _mc && _mc._combos && _mc._combos[ci]; if (c) { _mc.openCombo[c.key] = !_mc.openCombo[c.key]; _mcRender(); } }
function _mcComboApply(c, r) {
  if (r.open) { _mc.openCombo[c.key] = true; if (typeof showToast === 'function') showToast('Trag pro Raum ein, wo etwas fehlt.'); _mcRender(); return; }
  if (!r.write) { _mcRender(); return; }
  r.write.forEach(function(w) { _mcWrite(_mc.items.indexOf(w[0].item), w[1], w[0].note); });
}
function mcComboTickUi(ci) { var c = _mc && _mc._combos && _mc._combos[ci]; if (c) _mcComboApply(c, mcComboTick(c)); }
function mcComboQtyUi(ci, v) { var c = _mc && _mc._combos && _mc._combos[ci]; if (c) _mcComboApply(c, mcComboQty(c, v)); }
function mcToggleSection(key) { if (_mc) { _mc.unfolded[key] = !_mc.unfolded[key]; _mcRender(); } }
function mcOpenNote(idx) { if (!_mc) return; _mc.openNote[_mc.items[idx].key] = true; _mcRender(); var f = document.getElementById('mc-note-' + idx); if (f) f.focus(); }

function mcTick(idx) {
  if (!_mc) return;
  var l = _mcLines()[idx];
  if (!l) return;
  // Complete → tap again takes the tick back (position open again, note stays)
  if (l.ist != null && l.fehlt === 0) { _mcWrite(idx, null, l.note); return; }
  if (l.base == null) { var f = document.getElementById('mc-ist-' + idx); if (f) f.focus(); return; }
  _mcWrite(idx, l.base, l.note);
}

function mcSetQty(idx, v) {
  if (!_mc) return;
  var n = Number(v);
  if (v === '' || v == null) { if ((_mcLines()[idx] || {}).ist != null) _mcWrite(idx, null, (_mcLines()[idx] || {}).note || ''); return; } // emptied → open again
  if (!isFinite(n) || n < 0 || n >= 100000) { _mcRender(); return; }
  _mcWrite(idx, n, (_mcLines()[idx] || {}).note || '');
}

function mcNote(idx, v) {
  if (!_mc) return;
  var l = _mcLines()[idx];
  if (!l) return;
  // A note on an untouched position counts it as complete; the Ist can still be corrected
  _mcWrite(idx, l.ist != null ? l.ist : (l.base == null ? 0 : l.base), String(v || '').slice(0, 500));
}

function _mcWrite(idx, qty, note) {
  var it = _mc.items[idx], base = mcBase(it, mcIndexRows(_mc.rows.filter(function(r) { return r.list_key === it.list; })), _mc.phase);
  var row = { list_key: it.list, phase: _mc.phase, item_key: it.key, item_name: it.name.slice(0, 300),
    soll: base, qty: qty, note: note || '', plan_date: _mc.date, plan_keys: _mc.planKeys, changed_at: new Date().toISOString() };
  _mcSaveQueue(mcQueuePut(_mcQueue(), row));
  _mcRender();
  _mcFlush();
}

var _mcFlushing = false;
async function _mcFlush() {
  if (_mcFlushing || typeof supabaseClient === 'undefined') return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) { _mcRenderStatus(); return; }
  var queue = _mcQueue();
  if (!queue.length) return;
  _mcFlushing = true;
  var again = false;
  var rowId = function(q) { return q.list_key + '|' + q.phase + '|' + q.item_key + '|' + q.changed_at; };
  var permanent = function(e) { return !!e && (e.code === '42501' || e.code === '23514' || e.code === '22P02' || e.code === '23502'); };
  var send = function(rows) { return supabaseClient.from('order_checks').upsert(rows, { onConflict: 'list_key,phase,item_key' }).select('*'); };
  // Only drop what was handled: a tick made while the request ran stays queued
  var drop = function(rows) {
    var gone = {};
    rows.forEach(function(q) { gone[rowId(q)] = true; });
    _mcSaveQueue(_mcQueue().filter(function(q) { return !gone[rowId(q)]; }));
  };
  var take = function(data) {
    if (!_mc) return;
    (data || []).forEach(function(row) {
      _mc.rows = _mc.rows.filter(function(x) { return !(x.list_key === row.list_key && x.phase === row.phase && x.item_key === row.item_key); });
      _mc.rows.push(row);
    });
    _mc.lastSync = new Date();
  };
  try {
    var r = await send(queue);
    if (r.error) throw r.error;
    drop(queue);
    take(r.data);
    again = _mcQueue().length > 0; // a tick made while this request ran
  } catch (e) {
    console.error('Material: senden', e);
    // One row the server refuses for good (no right, bad value) rejects the whole batch and would block the queue
    // forever: send the rows one by one, drop only the refused ones, keep the rest for later
    if (permanent(e)) {
      var refused = 0;
      for (var qi = 0; qi < queue.length; qi++) {
        try {
          var one = await send([queue[qi]]);
          if (one.error) throw one.error;
          drop([queue[qi]]);
          take(one.data);
        } catch (e2) {
          if (permanent(e2)) { drop([queue[qi]]); refused++; } else break; // network trouble: the rest waits
        }
      }
      if (refused && typeof showToast === 'function') showToast('Änderung abgelehnt: keine Berechtigung für diese Liste.', 'danger');
    }
  } finally {
    _mcFlushing = false;
    if (_mc) _mcRender();
    if (again) _mcFlush();
  }
}

// Back online: send what waited, then fetch what the others changed meanwhile
async function _mcOnline() {
  await _mcFlush();
  if (!_mc || typeof supabaseClient === 'undefined') return;
  try {
    var r = await supabaseClient.from('order_checks').select('*').in('list_key', _mc.listKeys);
    if (r.error) throw r.error;
    if (_mc) { _mc.rows = r.data || []; _mc.lastSync = new Date(); _mcRender(); }
  } catch (e) { console.error('Material: nachladen', e); }
  if (_mc && !_mc.live && _mc.channel) { try { supabaseClient.removeChannel(_mc.channel); } catch (e) { /* gone */ } _mcSubscribe(); }
}

if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('online', _mcOnline);
  window.addEventListener('offline', function() { if (_mc) { _mc.live = false; _mcRenderStatus(); } });
}

// For the protocol: shortages of a job (or plan list) and phase, [] when nothing is ticked or the table is missing
async function mcLoadShortages(jobNo, date, eventName, phase) {
  if (typeof supabaseClient === 'undefined') return { items: [], source: '' };
  try {
    var listKey = null, items = [], rows = [];
    if (mcIsJobNo(jobNo)) {
      // the protocol's job and the other rooms of the same Bestätigung ticked for that day (one sheet ticks them together)
      var q = supabaseClient.from('order_checks').select('*').like('list_key', 'job:' + jobNo.split('.')[0] + '.%');
      var r = await (date ? q.or('list_key.eq.' + mcJobKey(jobNo) + ',plan_date.eq.' + date) : q.eq('list_key', mcJobKey(jobNo)));
      if (r.error) throw r.error;
      rows = r.data || [];
      var lists = rows.map(function(x) { return x.list_key; }).filter(function(k, i, a) { return a.indexOf(k) === i; }).sort();
      for (var li = 0; li < lists.length; li++) {
        var ir = await supabaseClient.rpc('order_check_items', { p_job: lists[li].slice(4) });
        if (!ir.error && ir.data) mcJobItems(ir.data).forEach(function(it) { it.list = lists[li]; items.push(it); });
      }
      if (rows.length) listKey = mcJobKey(jobNo);
    }
    if (!rows.length && eventName && date) {
      var s = await _mcPlanShiftFor(date, eventName);
      if (s) {
        var parsed = planShiftFromDb(s), pk = mcPlanKey(s.date, planEventKey(parsed));
        var r2 = await supabaseClient.from('order_checks').select('*').eq('list_key', pk);
        if (r2.error) throw r2.error;
        if ((r2.data || []).length) { rows = r2.data; items = mcPlanItems(planMaterialLines(parsed)).map(function(it) { return Object.assign(it, { list: pk }); }); listKey = pk; }
      }
    }
    if (!rows.length) return { items: [], source: '' };
    var short = mcLinesMulti(items, rows, phase).filter(function(l) { return l.fehlt > 0 || (l.ist != null && l.note.trim()); })
      .map(function(l) { return { name: l.item.name, soll: l.base, ist: l.ist, fehlt: l.fehlt, note: l.note.trim() }; });
    return { items: short, source: listKey.indexOf('job:') === 0 ? 'Auftragsbestätigung ' + jobNo.split('.')[0] : 'Wochenplan' };
  } catch (e) {
    console.error('Material: Fehlmengen laden', e);
    return { items: [], source: '' };
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { mcDeferRender: mcDeferRender, mcRankProducts: mcRankProducts, mcNormName: mcNormName, mcPictureFor: mcPictureFor, mcPhaseOf: mcPhaseOf, mcJobKey: mcJobKey, mcPlanKey: mcPlanKey, mcIsJobNo: mcIsJobNo, mcJobItems: mcJobItems,
    mcPlanItems: mcPlanItems, mcIndexRows: mcIndexRows, mcBase: mcBase, mcLines: mcLines, mcSummary: mcSummary, mcShortages: mcShortages,
    mcShortageText: mcShortageText, mcQueuePut: mcQueuePut, mcWithPending: mcWithPending, mcPickSource: mcPickSource,
    mcJobsForShift: mcJobsForShift, mcLinesMulti: mcLinesMulti, mcJobLabel: mcJobLabel,
    mcPhaseDay: mcPhaseDay, mcDefaultView: mcDefaultView, mcSections: mcSections, mcFolderJob: mcFolderJob,
    mcCombine: mcCombine, mcComboTick: mcComboTick, mcComboQty: mcComboQty };
}
