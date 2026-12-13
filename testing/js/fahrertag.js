/**
 * Fahrertag: drivers enter their own day in the tab „Fahrten“, the same day and while driving:
 * start, stops (place, an, ab), Feierabend and the vehicle. Stored as their own shift (function Fahrer) with
 * shifts.stops / shifts.vehicle (migration 20261229); it counts once Daniel or Sonja („Gibt Fahrertage frei“) approved it.
 * The Protokoll's driver hours are not used here (a placeholder there).
 */

// Pure helpers (tested in tests/fahrertag.test.js)
function fahrNow(d) { d = d || new Date(); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }

// "Lager → Estrel → Messe"
function fahrRoute(stops) {
  return (stops || []).map(function(s) { return String(s.place || '').trim(); }).filter(Boolean).join(' → ');
}

// Rows from the form → stored stops: empty places dropped, times 'HH:MM' or null
function fahrCleanStops(rows) {
  var t = function(v) { return /^\d{2}:\d{2}$/.test(v || '') ? v : null; };
  return (rows || []).map(function(r) { return { place: String(r.place || '').trim().slice(0, 80), from: t(r.from), to: t(r.to) }; })
    .filter(function(r) { return r.place; });
}

// The shift row to save. form: { date, start, end, stops, vehicle }, user: { id, employment_type }, minor: under-18 break rule
function fahrPayload(form, user, minor) {
  var stops = fahrCleanStops(form.stops);
  var v = timeToMins(form.start), b = timeToMins(form.end);
  var pause = v !== null && b !== null ? autoPause((b < v ? b + 1440 : b) - v, !!minor) : 0;
  return {
    user_id: user.id, position_role: positionKey('Fahrer', user.employment_type), shift_date: form.date,
    start_time: form.start || null, end_time: form.end || null, pause_mins: pause, status: 'offen',
    stops: stops, vehicle: String(form.vehicle || '').trim() || null, ort: fahrRoute(stops).slice(0, 200) || null
  };
}

// One line for a day: "07:00–15:30 · Lager → Estrel · Sprinter" ("läuft seit 07:00" without end)
function fahrLine(s) {
  var st = (s.start_time || '').slice(0, 5), en = (s.end_time || '').slice(0, 5);
  return [en ? st + '–' + en : (st ? 'läuft seit ' + st : 'noch kein Beginn'), fahrRoute(s.stops), s.vehicle || ''].filter(Boolean).join(' · ');
}

// Paid hours of a finished day as text ("8,5 h"), '' while running: end − start − break (the 3 h rule is the office's)
function fahrHours(s) {
  var v = timeToMins((s.start_time || '').slice(0, 5)), b = timeToMins((s.end_time || '').slice(0, 5));
  if (v === null || b === null) return '';
  var m = (b < v ? b + 1440 : b) - v - (parseInt(s.pause_mins, 10) || 0);
  return m > 0 ? String(Math.round(m / 6) / 10).replace('.', ',') + ' h' : '';
}

// Route as a vertical timeline: Beginn, each stop (an–ab), Feierabend or „läuft“. → [{ kind, label, time }]
function fahrTimeline(s) {
  var t = function(v) { return (v || '').slice(0, 5); };
  var out = [{ kind: 'start', label: 'Beginn', time: t(s.start_time) }];
  (s.stops || []).forEach(function(st) {
    out.push({ kind: 'stop', label: st.place, time: [st.from, st.to].filter(Boolean).join('–') });
  });
  out.push(s.end_time ? { kind: 'end', label: 'Feierabend', time: t(s.end_time) } : { kind: 'open', label: 'unterwegs', time: '' });
  return out;
}
function fahrTimelineHtml(s) {
  return '<ol class="fahr-tl">' + fahrTimeline(s).map(function(n) {
    return '<li class="fahr-tl-' + n.kind + '"><span class="fahr-tl-label">' + escapeHtml(n.label || '') + '</span>' +
      (n.time ? '<span class="fahr-tl-time">' + escapeHtml(n.time) + '</span>' : '') + '</li>';
  }).join('') + '</ol>';
}

// Tab „Fahrten“: own days for drivers, the list to approve for „Gibt Fahrertage frei“
var _fahrApprover; // undefined = not asked yet this login

function fahrIsDriver() {
  return typeof currentUser !== 'undefined' && !!currentUser && typeof hasFunction === 'function' && hasFunction({ id: currentUser.id, can_drive: window.currentUserCanDrive }, 'Fahrer');
}
function fahrMayOpen() { return fahrIsDriver() || _fahrApprover === true; }

// After login (functions loaded): ask once whether the person approves driver days, then repaint the tab bar
async function fahrInitAccess() {
  _fahrApprover = undefined;
  try { var a = await supabaseClient.rpc('approves_drivers'); _fahrApprover = !a.error && a.data === true; } catch (e) { _fahrApprover = false; }
  if (typeof navPaint === 'function') navPaint();
}

async function fahrLoadDay(date) {
  var r = await supabaseClient.from('shifts').select('id, shift_date, start_time, end_time, pause_mins, stops, vehicle, approved_at, self_entered')
    .eq('user_id', currentUser.id).eq('shift_date', date).is('protocol_id', null).like('position_role', 'Fahrer%').limit(1);
  if (r.error) throw r.error;
  return (r.data || [])[0] || null;
}

function fahrDm(iso) { var p = String(iso || '').split('-'); return p.length === 3 ? ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][new Date(iso + 'T12:00:00').getDay()] + ' ' + p[2] + '.' + p[1] + '.' : ''; }

async function renderFahrten() {
  var box = document.getElementById('fahrten-body');
  if (!box || typeof supabaseClient === 'undefined' || !currentUser) return;
  screenHtmlPaint(box, 'fahrten');
  var html = '', failed = false;
  var meta = function(d) { return [fahrHours(d), d.vehicle || ''].filter(Boolean).join(' · '); };
  var dateBlock = function(iso) {
    var p = iso.split('-'); return '<span class="fahr-date"><b>' + p[2] + '.' + p[1] + '.</b><small>' + fahrDm(iso).split(' ')[0] + '</small></span>';
  };
  try {
    if (fahrIsDriver()) {
      var today = localDateStr(), from = new Date(); from.setDate(from.getDate() - 14);
      var r = await supabaseClient.from('shifts').select('id, shift_date, start_time, end_time, pause_mins, stops, vehicle, approved_at')
        .eq('user_id', currentUser.id).is('protocol_id', null).like('position_role', 'Fahrer%')
        .gte('shift_date', localDateStr(from)).lte('shift_date', today).order('shift_date', { ascending: false }).limit(30);
      if (r.error) throw r.error; // else a failed read looks like "no Fahrertag today"
      var days = (r.data || []), t = days.filter(function(d) { return d.shift_date === today; })[0];
      if (t) {
        html += '<section class="fahr-card fahr-card-today"><div class="fahr-card-head"><span><b>Heute</b><small>' +
          escapeHtml(t.end_time ? 'fertig · ' + meta(t) : 'läuft seit ' + (t.start_time || '').slice(0, 5) + (t.vehicle ? ' · ' + t.vehicle : '')) + '</small></span>' +
          (t.approved_at ? '<span class="ui-pill ui-pill-ok">freigegeben</span>' : '') + '</div>' + fahrTimelineHtml(t) +
          (t.approved_at ? '' : '<div class="fahr-actions">' + (t.end_time
            ? '<button type="button" class="ui-btn ui-btn-block" onclick="openFahrertag()">Tag bearbeiten</button>'
            : '<button type="button" class="ui-btn" onclick="fahrQuickStop()">+ Stopp</button><button type="button" class="ui-btn ui-btn-primary" onclick="fahrQuickEnd()">Feierabend</button>') +
          '</div>') + '</section>';
      } else {
        html += '<section class="fahr-card fahr-card-empty">' + uiIcon('truck') + '<b>Noch kein Fahrertag heute</b>' +
          '<small>Beginn, Stopps und Feierabend eintragen, auch unterwegs.</small>' +
          '<button type="button" class="ui-btn ui-btn-primary ui-btn-block" onclick="openFahrertag()">Fahrertag starten</button></section>';
      }
      var past = days.filter(function(d) { return d.shift_date !== today; });
      html += '<div class="fahr-section-head"><span class="w-label">Letzte 14 Tage</span><button type="button" class="ui-textbtn" onclick="openFahrertag(fahrYesterday())">Tag nachtragen</button></div>' +
        (past.length ? '<div class="fahr-list">' + past.map(function(d) {
          var st = d.approved_at ? '<span class="ui-pill ui-pill-ok">frei</span>' : !d.end_time ? '<span class="ui-pill">offen</span>' : '<span class="ui-pill ui-pill-warn">wartet</span>';
          return '<button type="button" class="fahr-day" onclick="openFahrertag(\'' + d.shift_date + '\')">' + dateBlock(d.shift_date) +
            '<span class="fahr-day-main"><b>' + escapeHtml(fahrRoute(d.stops) || 'ohne Stopps') + '</b><small>' +
            escapeHtml([(d.start_time || '').slice(0, 5) + (d.end_time ? '–' + d.end_time.slice(0, 5) : ''), meta(d)].filter(Boolean).join(' · ')) + '</small></span>' + st + '</button>';
        }).join('') + '</div>' : '<div class="ui-sub fahr-none">Noch keine Fahrertage in den letzten 14 Tagen.</div>');
    }
    if (_fahrApprover === undefined) await fahrInitAccess();
    if (_fahrApprover) {
      var p = await supabaseClient.rpc('driver_days_pending', { p_days: 31 });
      var rows = (!p.error && p.data) || [];
      html += '<div class="fahr-section-head"><span class="w-label">Fahrertage freigeben' + (rows.length ? ' · ' + rows.length : '') + '</span></div>' +
        (rows.length ? rows.map(function(d) {
          return '<section class="fahr-card"><div class="fahr-card-head"><span><b>' + escapeHtml(d.name || '') + '</b><small>' +
            escapeHtml([fahrDm(d.shift_date), d.end_time ? meta(d) : 'läuft noch'].filter(Boolean).join(' · ')) + '</small></span>' +
            (d.end_time ? '<button type="button" class="ui-btn ui-btn-primary dash-small-btn" onclick="fahrApprove(\'' + jsAttrArg(d.id) + '\')">Freigeben</button>'
              : '<span class="ui-pill">läuft</span>') + '</div>' + fahrTimelineHtml(d) + '</section>';
        }).join('') : '<div class="ui-sub fahr-none">Alles freigegeben.</div>');
    }
  } catch (e) { console.warn('Fahrten:', e); html += '<div class="ui-sub">Fahrten konnten nicht geladen werden.</div>'; failed = true; }
  box.innerHTML = html;
  if (!failed) screenHtmlSave(box, 'fahrten');
}

// Quick actions on today's card: a stop arriving now, or Feierabend now (the sheet opens to check and save)
async function fahrQuickStop() { await openFahrertag(); if (_fahr && _fahr.date === localDateStr()) fahrAddStop(); }
async function fahrQuickEnd() {
  await openFahrertag();
  if (!_fahr || _fahr.date !== localDateStr()) return; // loading failed: nothing to edit
  var last = _fahr.stops[_fahr.stops.length - 1];
  if (last && last.from && !last.to) last.to = fahrNow(); // leaving the last stop
  _fahr.end = fahrNow();
  fahrRender();
}

function fahrYesterday() { var d = new Date(); d.setDate(d.getDate() - 1); return localDateStr(d); }

async function fahrApprove(id) {
  var r;
  try { r = await supabaseClient.rpc('approve_driver_days', { p_ids: [id] }); } catch (e) { r = { error: e }; }
  if (r.error || !r.data) { showToast('Nicht freigegeben' + (r.error ? ': ' + r.error.message : ' – Tag noch nicht beendet?')); return; }
  showToast('Fahrertag freigegeben');
  renderFahrten();
}

// Sheet: one day with stops
var _fahr = null; // { id, date, approved, stops: [{place, from, to}] }

function fahrSheet() {
  var m = document.getElementById('fahr-sheet');
  if (m) return m;
  m = document.createElement('div');
  m.id = 'fahr-sheet';
  m.className = 'sig-modal ui-sheet';
  m.style.setProperty('--sheet-w', '480px');
  m.innerHTML = '<div class="sig-modal-inner" style="max-height:92vh; display:flex; flex-direction:column;"></div>';
  m.addEventListener('click', function(e) { if (e.target === m) m.classList.remove('open'); });
  document.body.appendChild(m);
  return m;
}

var _fahrSeq = 0;
async function openFahrertag(date) {
  date = date || localDateStr();
  var day = null, seq = ++_fahrSeq;
  try { day = await fahrLoadDay(date); } catch (e) { if (seq === _fahrSeq) showToast('Fahrertag konnte nicht geladen werden'); return; }
  var f = { id: day ? day.id : null, date: date, approved: !!(day && day.approved_at),
    start: day ? (day.start_time || '').slice(0, 5) : '', end: day ? (day.end_time || '').slice(0, 5) : '',
    vehicle: day ? day.vehicle || '' : '', stops: day && Array.isArray(day.stops) ? day.stops.slice() : [] };
  if (!day) { f.start = date === localDateStr() ? fahrNow() : ''; f.vehicle = await fahrGuessVehicle(date); }
  f.places = await fahrPlaces(date);
  if (seq !== _fahrSeq) return; // the date was changed again meanwhile: the newer load fills the sheet
  _fahr = f;
  fahrRender();
  fahrSheet().classList.add('open');
}

// Vehicle from that day's Protokoll where the person is the driver; else nothing (picked by hand)
async function fahrGuessVehicle(date) {
  try {
    var r = await supabaseClient.from('protocol_transports').select('vehicle_type, protocols!inner(date)')
      .eq('driver_user_id', currentUser.id).eq('protocols.date', date).limit(1);
    return (!r.error && r.data && r.data[0] && r.data[0].vehicle_type) || '';
  } catch (e) { return ''; }
}

// Suggestions for a stop: Lager plus the venues of that day's Wochenplan
async function fahrPlaces(date) {
  var out = ['Lager'];
  try {
    var r = await supabaseClient.from('plan_shifts').select('venue').eq('date', date).limit(50);
    (r.data || []).forEach(function(s) { if (s.venue && out.indexOf(s.venue) === -1) out.push(s.venue); });
  } catch (e) { /* offline: only Lager */ }
  return out;
}

function fahrVehicles() {
  var v = typeof appSetting === 'function' ? appSetting('vehicle_rates') : null;
  var names = v && typeof v === 'object' ? Object.keys(v) : [];
  if (_fahr && _fahr.vehicle && names.indexOf(_fahr.vehicle) === -1) names.push(_fahr.vehicle);
  return names;
}

function fahrRender() {
  var f = _fahr, ro = f.approved, dis = ro ? ' disabled' : '';
  var timeField = function(id, label, val) {
    return '<label class="ui-field fahr-time"><span>' + label + '</span><span class="fahr-time-row"><input type="time" id="' + id + '" value="' + escapeHtml(val || '') + '"' + dis + '>' +
      (ro ? '' : '<button type="button" class="ui-chip" onclick="fahrSetNow(\'' + id + '\')">jetzt</button>') + '</span></label>';
  };
  var stops = f.stops.map(function(s, i) {
    var t = function(k, label) {
      return '<label class="fahr-t"><span>' + label + '</span><input type="time" value="' + escapeHtml(s[k] || '') + '" oninput="_fahr.stops[' + i + '].' + k + '=this.value"' + dis + '>' +
        (ro ? '' : '<button type="button" class="ui-chip" onclick="fahrStopNow(' + i + ',\'' + k + '\')">jetzt</button>') + '</label>';
    };
    return '<div class="fahr-stop"><div class="fahr-stop-head"><input type="text" list="fahr-places" aria-label="Ort" placeholder="Ort, z. B. Estrel" value="' + escapeHtml(s.place || '') + '" oninput="_fahr.stops[' + i + '].place=this.value"' + dis + '>' +
      (ro ? '' : '<button type="button" class="ui-icon-btn" aria-label="Stopp entfernen" onclick="fahrRemoveStop(' + i + ')">×</button>') + '</div>' +
      '<div class="fahr-stop-times">' + t('from', 'an') + t('to', 'ab') + '</div></div>';
  }).join('');
  fahrSheet().firstChild.innerHTML =
    '<div class="ui-sheet-head"><h3 class="ui-title" style="font-size:18px;margin:0;">Fahrertag · ' + escapeHtml(f.date.split('-').reverse().join('.')) + '</h3>' +
      '<button type="button" class="ui-icon-btn" aria-label="Schließen" onclick="document.getElementById(\'fahr-sheet\').classList.remove(\'open\')">×</button></div>' +
    '<div style="overflow-y:auto; flex:1;">' +
    (ro ? '<div class="ui-sub" style="margin-bottom:10px;">Freigegeben – ändern kann das nur noch das Büro.</div>' : '') +
    '<label class="ui-field"><span>Datum</span><input type="date" id="fahr-date" value="' + f.date + '" max="' + localDateStr() + '" onchange="openFahrertag(this.value)"' + dis + '></label>' +
    '<label class="ui-field"><span>Fahrzeug</span><select id="fahr-vehicle"' + dis + '><option value="">– wählen –</option>' +
      fahrVehicles().map(function(n) { return '<option' + (n === f.vehicle ? ' selected' : '') + '>' + escapeHtml(n) + '</option>'; }).join('') + '</select></label>' +
    timeField('fahr-start', 'Beginn', f.start) +
    '<div class="w-label" style="margin-top:6px;">Stopps</div>' + (stops || '<div class="ui-sub">Noch keine Stopps.</div>') +
    (ro ? '' : '<button type="button" class="ui-btn dash-small-btn" style="margin:8px 0 14px;" onclick="fahrAddStop()">+ Stopp</button>') +
    timeField('fahr-end', 'Feierabend', f.end) +
    '<datalist id="fahr-places">' + (f.places || []).map(function(p) { return '<option value="' + escapeHtml(p) + '">'; }).join('') + '</datalist>' +
    '</div>' +
    (ro ? '' : '<div class="ui-sheet-actions"><button class="ui-btn ui-btn-primary" onclick="fahrSave()">Speichern</button></div>');
}

function fahrKeep() {
  ['start', 'end'].forEach(function(k) { var el = document.getElementById('fahr-' + k); if (el) _fahr[k] = el.value; });
  var veh = document.getElementById('fahr-vehicle'); if (veh) _fahr.vehicle = veh.value;
}
function fahrSetNow(id) { fahrKeep(); _fahr[id === 'fahr-start' ? 'start' : 'end'] = fahrNow(); fahrRender(); }
function fahrStopNow(i, k) { fahrKeep(); _fahr.stops[i][k] = fahrNow(); fahrRender(); }
function fahrRemoveStop(i) { fahrKeep(); _fahr.stops.splice(i, 1); fahrRender(); }
function fahrAddStop() { fahrKeep(); _fahr.stops.push({ place: '', from: _fahr.date === localDateStr() ? fahrNow() : '', to: '' }); fahrRender(); }

var _fahrSaving = false;
async function fahrSave() {
  if (_fahrSaving) return; // double tap on a new day would insert two Fahrertage
  fahrKeep();
  if (!_fahr.start) { showToast('Bitte den Beginn eintragen'); return; }
  var minor = typeof ownIsMinor === 'function' && ownIsMinor();
  var row = fahrPayload({ date: _fahr.date, start: _fahr.start, end: _fahr.end, stops: _fahr.stops, vehicle: _fahr.vehicle }, currentUser, minor);
  var q = _fahr.id ? supabaseClient.from('shifts').update(row).eq('id', _fahr.id).select('id') : supabaseClient.from('shifts').insert(row).select('id');
  var r;
  _fahrSaving = true;
  try { r = await q; } catch (e) { r = { error: e }; } finally { _fahrSaving = false; }
  if (r.error || !r.data || !r.data.length) { showToast('Nicht gespeichert' + (r.error ? ': ' + r.error.message : ' – keine Berechtigung')); return; }
  _fahr.id = r.data[0].id;
  showToast(_fahr.end ? 'Fahrertag gespeichert – wartet auf Freigabe' : 'Gespeichert – später einfach weiter eintragen');
  fahrSheet().classList.remove('open');
  renderFahrten();
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { fahrHours: fahrHours, fahrTimeline: fahrTimeline, fahrNow: fahrNow, fahrRoute: fahrRoute, fahrCleanStops: fahrCleanStops, fahrPayload: fahrPayload, fahrLine: fahrLine };
}
