/**
 * Wochenplan (experimental): the weekly plan PDFs as a table.
 * Everyone sees the whole week with their own shifts highlighted ("Meine Schichten").
 * PL/Admin upload a PDF → plan-pdf.js reads it → plan-parser.js builds shifts → preview with name
 * assignment → saved to plan_weeks/plan_shifts/plan_assignments; changes get a push (notify-plan-change).
 * Styles: .wp-* rules in index.html.
 */

var WP_UPLOAD_ROLES = ['Admin', 'PL'];
var WP_WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
var WP_WEEKDAYS_LONG = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
var WP_AGENCY = ['Zenjob', 'ROCKiT'];
var wpBadges = {};       // user id → plan_badges row { pay_levels, shifts }: Stufe + „Neu“ (empty before the migration)
var wpDurations = {};    // plan shift id → plan_duration_estimate row { hours_from, hours_to, jobs } (test builds only)
var wpUsers = [];        // app_users (also inactive, for names of old assignments)
var wpAliases = {};      // alias (lowercase) → user id
var wpWeeks = [];        // plan_weeks, newest first
var wpWeekId = null;     // week shown in "Ganze Woche"
var wpView = 'mine';
var wpImport = null;     // { parsed, fileName, existing, unresolved, orphanWeekId }
var _wpShiftCache = {};
var _wpRenderSeq = 0;    // bumped per render; a slower earlier render must not overwrite a newer one

var WP_ICON = {
  pin: '<svg class="wp-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6-5.5-6-10a6 6 0 1 1 12 0c0 4.5-6 10-6 10z"/><circle cx="12" cy="11" r="2.2"/></svg>',
  clip: '<svg class="wp-ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="4" width="12" height="17" rx="2"/><path d="M9 4h6v3H9zM9 12h6M9 16h4"/></svg>',
  truck: '<svg class="wp-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h11v9H3zM14 10h4l3 3v3h-7"/><circle cx="7" cy="17.5" r="1.6"/><circle cx="17" cy="17.5" r="1.6"/></svg>',
  bell: '<svg class="wp-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0"/></svg>',
  upload: '<svg class="wp-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V5M7 10l5-5 5 5M5 19h14"/></svg>',
  chevron: '<svg class="wp-ico wp-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 10l4 4 4-4"/></svg>'
};

function wpParts(iso) {
  var p = iso.split('-').map(Number);
  return { y: p[0], m: p[1], d: p[2], dow: new Date(p[0], p[1] - 1, p[2]).getDay() };
}

function wpDayLabel(iso) {
  var p = wpParts(iso);
  return WP_WEEKDAYS[p.dow] + ' ' + ('0' + p.d).slice(-2) + '.' + ('0' + p.m).slice(-2) + '.';
}

function wpAddDays(iso, n) {
  var p = wpParts(iso), d = new Date(p.y, p.m - 1, p.d + n);
  return localDateStr(d);
}

function wpUserName(id) {
  var u = wpUsers.find(function(x) { return x.id === id; });
  return u ? u.full_name : null;
}

function wpInitials(name) {
  var w = String(name || '?').trim().split(/\s+/);
  return ((w[0] || '?')[0] + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase();
}

function wpCanUpload() {
  return typeof userRole !== 'undefined' && WP_UPLOAD_ROLES.indexOf(userRole) !== -1;
}

function wpMe() { return (typeof currentUser !== 'undefined' && currentUser) ? currentUser.id : null; }

function wpMyAssignment(s) {
  var me = wpMe();
  return me ? (s.plan_assignments || []).find(function(a) { return a.user_id === me; }) || null : null;
}

// Time column: own start time from my plan note ("ab 17 Uhr"), else the shift's start time, else a word from the plan
// ("tagsüber"), else a dash
function wpTimeCol(s) {
  var lines = s.wann ? String(s.wann).split('\n') : [];
  var w = planWhen(lines), mine = wpMyAssignment(s), own = mine && mine.note ? planWhen([mine.note]) : null;
  if (own && own.time && own.prefix !== 'bis') return { big: own.time, small: own.end ? 'bis ' + own.end : (w.label || '') };
  if (w.time) return { big: (w.prefix === 'bis' ? 'bis ' : w.prefix === 'ab' ? 'ab ' : '') + w.time, small: w.label || (w.end ? 'bis ' + w.end : '') };
  var word = (lines[0] || '').split(':').slice(1).join(':').trim() || (lines[0] || '');
  return { big: word && word.length <= 11 ? word : '—', small: w.label || '', fuzzy: true };
}

// Remaining "Wann" lines after the one shown in the time column (the first line with a time, else the first line);
// a note line before the timed line must not vanish from the details
function wpWannRest(s) {
  var lines = s.wann ? String(s.wann).split('\n') : [];
  var i = lines.findIndex(function(l) { return planWhen([l]).time; });
  if (i < 0) i = 0;
  return lines.filter(function(_, j) { return j !== i; });
}

function wpPeopleSummary(s) {
  var me = wpMe(), agency = {}, internal = [];
  (s.plan_assignments || []).forEach(function(a) {
    if (WP_AGENCY.indexOf(a.role) !== -1) { agency[a.role] = (agency[a.role] || 0) + 1; return; }
    internal.push({ uid: a.user_id || null, label: a.user_id ? (wpUserName(a.user_id) || a.name) : a.name, role: a.role, isMe: a.user_id && a.user_id === me, note: a.note });
  });
  return { internal: internal, agency: agency };
}

function wpOpenPills(s) {
  if (s._orders && s._orders.length) return ''; // the Auftrag block shows how full it is (with the PL's number)
  return (s.open_slots || []).map(function(o) {
    if (o.note === 'Anzahl offen') return '<span class="ui-pill ui-pill-warn">' + escapeHtml(o.role) + ' fehlen</span>';
    return '<span class="ui-pill ui-pill-warn">' + o.count + ' ' + escapeHtml(o.role) + ' ' + (o.count === 1 ? 'fehlt' : 'fehlen') + '</span>';
  }).join('');
}

// "geändert: Wann, Wer": what changed since the last Stand (plan_shifts.change_fields; older rows have none). More than three
// parts would crowd the row, the full list is in the title either way.
function wpStatusLabel(s) {
  var f = s.change_status === 'geändert' && Array.isArray(s.change_fields) ? s.change_fields : [];
  return s.change_status + (f.length && f.length <= 3 ? ': ' + f.join(', ') : '');
}

function wpStatusPill(s) {
  if (!s.change_status) return '';
  var f = Array.isArray(s.change_fields) ? s.change_fields : [];
  return '<span class="ui-pill ' + (s.change_status === 'neu' ? 'ui-pill-ok' : 'ui-pill-warn') + '"' +
    (f.length ? ' title="Geändert: ' + escapeHtml(f.join(', ')) + '"' : '') + '>' + escapeHtml(wpStatusLabel(s)) + '</span>';
}

function wpAvatars(people, max) {
  var shown = people.slice(0, max);
  return shown.map(function(p) {
    var inner = escapeHtml(wpInitials(p.label));
    return '<span class="ui-avatar' + (p.isMe ? ' ui-avatar-me' : '') + '" title="' + escapeHtml(p.label) + '">' + (typeof mitAvatarInner === 'function' ? mitAvatarInner(p.uid, inner) : inner) + '</span>';
  }).join('') + (people.length > max ? '<span class="ui-avatar wp-av-more">+' + (people.length - max) + '</span>' : '');
}

function wpTeamLine(s) {
  var t = wpPeopleSummary(s);
  var names = t.internal.map(function(p) { return p.isMe ? 'du' : p.label.split(' ')[0]; });
  var agency = Object.keys(t.agency).map(function(k) { return t.agency[k] + ' ' + k; });
  var text = names.slice(0, 3).join(', ') + (names.length > 3 ? ' +' + (names.length - 3) : '');
  if (agency.length) text += (text ? ' · ' : '') + agency.join(', ');
  if (!t.internal.length && !agency.length && !(s.open_slots || []).length) text = s.notes && /folgt/i.test(s.notes) ? 'Team folgt' : '';
  if (!text && !(s.open_slots || []).length) return '';
  return '<div class="wp-team">' + (t.internal.length ? '<span class="wp-avs">' + wpAvatars(t.internal, 4) + '</span>' : '') +
    (text ? '<span class="wp-team-text">' + escapeHtml(text) + '</span>' : '') + wpOpenPills(s) + '</div>';
}

// Full details shown when a row is expanded
// Stufe + „Neu“ of the people asked about into wpBadges (Jenni 03.12.2026); a failure just leaves the colours out
async function wpLoadBadges(ids) {
  ids = (ids || []).filter(Boolean);
  if (!ids.length) return;
  try {
    var r = await supabaseClient.rpc('plan_badges', { p_ids: ids });
    ((r && !r.error && r.data) || []).forEach(function(b) { wpBadges[b.user_id] = b; });
  } catch (e) { /* offline or before the migration */ }
}

// Team chip: dot in the Stufe colour and „Neu“; the legend below names the colours
function wpChipBadge(uid, date) {
  var bd = uid && typeof pnBadge === 'function' ? pnBadge(uid, date) : null;
  if (!bd) return { pre: '', post: '' };
  return { level: bd.level, pre: bd.level ? '<i class="wp-dot pn-lvl-' + PAY_LEVELS.indexOf(bd.level) + '" title="' + escapeHtml(bd.level) + '" aria-hidden="true"></i>' : '',
    post: (bd.level ? '<span class="sr-only"> (' + escapeHtml(bd.level) + ')</span>' : '') + (bd.neu ? '<span class="ord-pill ord-pill-new">Neu</span>' : '') };
}
function wpLegendHtml(levels) {
  var shown = PAY_LEVELS.filter(function(l) { return levels.indexOf(l) !== -1; });
  return shown.length ? '<div class="wp-legend" aria-hidden="true">' + shown.map(function(l) {
    return '<span><i class="wp-dot pn-lvl-' + PAY_LEVELS.indexOf(l) + '"></i>' + escapeHtml(l) + '</span>'; }).join('') + '</div>' : '';
}

// How long an upcoming entry probably takes: the logged day length of similar past material lists (plan_duration_estimate)
function wpDurationText(d) {
  if (!d || !(d.jobs > 0)) return '';
  var h = function(x) { return String(+x).replace('.', ','); };
  return 'ca. ' + (+d.hours_from === +d.hours_to ? h(d.hours_from) : h(d.hours_from) + '–' + h(d.hours_to)) + ' Std. · ' +
    (d.jobs === 1 ? 'wie 1 ähnlicher Einsatz' : 'wie ' + d.jobs + ' ähnliche Einsätze');
}

// Estimates for the upcoming entries not asked about yet; a failure (offline, before the migration) just shows none.
// Only in /testing/ and /testinglive/ (Patryk 13.12.2026): the live app never asks
async function wpLoadDurations(shifts) {
  if (!window.IS_TEST_BUILD) return;
  var today = localDateStr();
  var ids = (shifts || []).filter(function(s) { return s && s.id && s.date >= today && !(s.id in wpDurations); }).map(function(s) { return s.id; });
  if (!ids.length) return;
  ids.forEach(function(id) { wpDurations[id] = null; });
  try {
    var r = await supabaseClient.rpc('plan_duration_estimate', { p_ids: ids });
    if (r && r.error) { ids.forEach(function(id) { delete wpDurations[id]; }); return; }
    ((r && r.data) || []).forEach(function(d) { wpDurations[d.shift_id] = d; });
  } catch (e) { ids.forEach(function(id) { delete wpDurations[id]; }); }
}

function wpDetails(s) {
  var t = wpPeopleSummary(s), lines = function(x) { return x ? escapeHtml(x).replace(/\n/g, '<br>') : ''; };
  var levels = [];
  var people = (s.plan_assignments || []).map(function(a) {
    var label = a.user_id ? (wpUserName(a.user_id) || a.name) : a.name, isMe = a.user_id && a.user_id === wpMe();
    var bd = wpChipBadge(a.user_id, s.date);
    if (bd.level) levels.push(bd.level);
    return '<span class="wp-chip' + (isMe ? ' wp-chip-me' : '') + '">' + bd.pre + escapeHtml(label) + bd.post +
      (a.role && a.role !== 'MA' ? ' <span class="wp-chip-role">' + escapeHtml(a.role) + '</span>' : '') +
      (a.note ? ' <span class="wp-chip-role">· ' + escapeHtml(a.note) + '</span>' : '') + '</span>';
  }).join('');
  var rest = wpWannRest(s), mat = planMaterialLines(s), dur = wpDurationText(wpDurations[s.id]);
  return '<div class="wp-details">' +
    (rest.length ? '<div class="wp-d-block"><div class="wp-d-label">Zeiten & Hinweise</div>' + rest.map(escapeHtml).join('<br>') + '</div>' : '') +
    (dur ? '<div class="wp-d-block"><div class="wp-d-label">Dauer (Erfahrung)</div>' + escapeHtml(dur) + '</div>' : '') +
    (people ? '<div class="wp-d-block"><div class="wp-d-label">Team</div>' + people + wpLegendHtml(levels) + '</div>' : '') +
    (s.notes ? '<div class="wp-d-block"><div class="wp-d-label">' + WP_ICON.truck + ' Fahrzeuge & Infos</div>' + lines(s.notes) + '</div>' : '') +
    (s.location ? '<div class="wp-d-block"><div class="wp-d-label">' + WP_ICON.pin + ' Ort</div>' + escapeHtml(s.venue || '') + '<br>' + lines(s.location) + '</div>' : '') +
    (mat.length ? '<div class="wp-d-block"><div class="wp-d-label">Material</div>' + mat.map(escapeHtml).join('<br>') + '</div>' : '') +
  '</div>';
}

function wpProtButton(s, cls) {
  var mine = wpMyAssignment(s);
  if (!mine || mine.role !== 'AL') return '';
  return '<button type="button" class="btn ' + (cls || '') + ' wp-prot-btn" onclick="event.stopPropagation(); wpStartProtokoll(\'' + s.id + '\')">' + WP_ICON.clip + ' Protokoll starten</button>';
}

// Open slot the person may apply for (same rule as public.fits_plan_slot): AL slot for AL/PL/Admin,
// Fahrer slot only with the "Kann Fahrer" switch, MA/Zenjob/ROCKiT/other slots for everyone
function wpSlotFits(role, who) {
  who = who || {};
  if (role === 'AL') return ['AL', 'PL', 'Admin'].indexOf(who.role) !== -1 || (who.functions || []).indexOf('AL') !== -1; // or the function AL
  if (role === 'Fahrer') return !!who.canDrive;
  return true;
}

function wpWho() {
  return { role: typeof userRole !== 'undefined' ? userRole : null, canDrive: !!window.currentUserCanDrive,
    functions: typeof personFunctions === 'function' && typeof currentUser !== 'undefined' && currentUser ? personFunctions({ id: currentUser.id }) : [] };
}

function wpCanApply(s, me, today, who) {
  return !!(me && s._interest && (s.open_slots || []).some(function(o) { return wpSlotFits(o && o.role, who); }) && s.date >= today &&
    !(s.plan_assignments || []).some(function(a) { return a.user_id === me; }));
}

// My Meldung on a shift of the weekly plan (plan_shift_interest): 'offen' | 'angenommen' | 'abgelehnt' | null
function wpMyInterest(s) {
  var me = wpMe(), row = (s._interest || []).find(function(r) { return r.user_id === me; });
  return row ? row.status : null;
}

// Status pill of an own Meldung (a plan shift or Auftrag phase)
function wpMeldungPill(status) {
  return status === 'angenommen' ? '<span class="ord-pill ord-pill-ok">Angenommen ✓</span>'
    : status === 'offen' ? '<span class="ord-pill ord-pill-new">Gemeldet</span>'
    : status === 'abgelehnt' ? '<span class="ord-pill ord-pill-muted">Abgelehnt</span>' : '';
}

// „Ich kann“ on a shift of the weekly plan with a fitting open slot; a shift with an Auftrag uses wpOrderBlock instead
function wpInterestBlock(s) {
  if ((s._orders && s._orders.length) || !s._interest) return '';
  var mine = wpMyInterest(s), call = 'event.stopPropagation(); wpToggleInterest(this, \'' + s.id + '\')';
  if (mine) {
    var vb = ((s._interest || []).find(function(r) { return r.user_id === wpMe(); }) || {}).vorbehalt;
    return '<div class="wp-ord-action wp-int-action" onclick="event.stopPropagation()">' + wpMeldungPill(mine) + (vb ? '<span class="ui-sub">' + escapeHtml(vb) + '</span>' : '') +
      (mine === 'offen' ? '<button type="button" class="ord-textbtn" onclick="' + call + '">Zurückziehen</button>' : '') + '</div>';
  }
  if (!wpCanApply(s, wpMe(), localDateStr(), wpWho())) return '';
  if (window.currentUserIsMinor && (typeof mitNightForMinor === 'function') && mitNightForMinor(null, null, s.wann)) return ''; // unter 18: no night work
  return '<div class="wp-ord-action wp-int-action"><button type="button" class="wp-ord-apply" onclick="' + call + '">Ich kann</button></div>';
}

// Absagen: "Ich kann doch nicht" on an own shift (plan_cancellations). _wpCancels = { 'weekId|key': status } of my
// own Absagen; null while the table is missing or could not be read → no button at all
var _wpCancels = null;
async function wpLoadMyCancels() {
  var me = wpMe();
  if (!me) { _wpCancels = null; return; }
  try {
    var r = await supabaseClient.from('plan_cancellations').select('week_id, shift_key, status').eq('user_id', me);
    if (r.error) throw r.error;
    _wpCancels = {};
    (r.data || []).forEach(function(c) { _wpCancels[c.week_id + '|' + c.shift_key] = c.status; });
  } catch (err) { _wpCancels = null; }
}
function wpCanCancel(s, me, today) {
  return !!(me && s && s.week_id && s.key && s.date >= today && (s.plan_assignments || []).some(function(a) { return a.user_id === me; }));
}
function wpCancelSoon(date, today) { return date <= wpAddDays(today, 1); }
// Who hears about an Absage first: the AL of the shift (they run the site); Daniel (Planung) when you are the AL or
// none is named. Never the PL.
function wpCancelContact(s, me) {
  var al = ((s && s.plan_assignments) || []).find(function(a) { return a.role === 'AL' && a.user_id !== me && a.name; });
  return al ? { role: 'AL', name: al.name } : { role: 'Planung', name: 'Daniel' };
}
function wpCancelText(c) {
  return 'Ruf bitte ' + c.name + ' (' + c.role + ') an oder schreib eine Nachricht, damit vor Ort alle Bescheid wissen.';
}
function wpCancelBlock(s) {
  if (!_wpCancels || !s || !s.week_id) return '';
  var st = _wpCancels[s.week_id + '|' + s.key], call = function(fn) { return 'event.stopPropagation(); ' + fn + '(this, \'' + s.id + '\')'; };
  var who = wpCancelContact(s, wpMe());
  if (st === 'offen')
    return '<div class="wp-ord-action wp-cancel-action" onclick="event.stopPropagation()"><span class="ord-pill ord-pill-danger">Abgesagt · wartet auf Ersatz</span>' +
      (who ? '<span class="ui-sub">' + escapeHtml(who.name) + ' (' + who.role + ') Bescheid geben</span>' : '') +
      '<button type="button" class="ord-textbtn" onclick="' + call('wpWithdrawCancel') + '">Zurückziehen</button></div>';
  if (st === 'erledigt') return '<div class="wp-ord-action wp-cancel-action"><span class="ord-pill ord-pill-muted">Abgesagt · erledigt</span></div>';
  if (!wpCanCancel(s, wpMe(), localDateStr())) return '';
  return '<div class="wp-ord-action wp-cancel-action"><button type="button" class="ord-textbtn wp-cancel-btn" onclick="' + call('wpCancelShift') + '">Ich kann doch nicht</button></div>';
}
async function wpCancelShift(btn, shiftId) {
  var s = _wpShiftCache[shiftId], me = wpMe();
  if (!s || !me) return;
  var soon = wpCancelSoon(s.date, localDateStr()), contact = wpCancelContact(s, me);
  if (!confirm('Für ' + wpDayLabel(s.date) + ' (' + (s.venue || 'Einsatz') + ') absagen?\n\nDie Planung sieht das und trägt Ersatz ein. Einen Grund musst du nicht angeben.\n\n' +
      (soon ? 'Der Einsatz ist schon ' + (s.date <= localDateStr() ? 'heute' : 'morgen') + '. ' : '') + wpCancelText(contact))) return;
  btn.disabled = true;
  var r;
  try { r = await supabaseClient.from('plan_cancellations').insert({ week_id: s.week_id, shift_key: s.key, user_id: me }).select('user_id'); } catch (e) { r = { error: e }; }
  if (r.error || !r.data || !r.data.length) {
    console.error('Absagen:', r.error);
    showToast('Nicht gespeichert. Prüf deine Verbindung.', 'danger');
    btn.disabled = false;
    return;
  }
  if (_wpCancels) _wpCancels[s.week_id + '|' + s.key] = 'offen';
  showToast('Abgesagt. Gib noch ' + contact.name + ' (' + contact.role + ') Bescheid.', 'success');
  wpSetView(wpView);
}
async function wpWithdrawCancel(btn, shiftId) {
  var s = _wpShiftCache[shiftId], me = wpMe();
  if (!s || !me) return;
  btn.disabled = true;
  var r;
  try { r = await supabaseClient.from('plan_cancellations').delete().eq('week_id', s.week_id).eq('shift_key', s.key).eq('user_id', me).eq('status', 'offen').select('user_id'); } catch (e) { r = { error: e }; }
  if (r.error || !r.data || !r.data.length) {
    showToast('Nicht zurückgezogen, vielleicht hat die Planung schon Ersatz eingetragen.', 'danger');
    btn.disabled = false;
    return;
  }
  if (_wpCancels) delete _wpCancels[s.week_id + '|' + s.key];
  showToast('Absage zurückgezogen. Du bist wieder dabei.', 'success');
  wpSetView(wpView);
}

// Admin always, everyone else (PL included) only when "Sieht Bewerbungen" is switched on for them
function wpSeesInterest() { return (typeof userRole !== 'undefined' && userRole === 'Admin') || !!window.currentUserSeesInterest; }

// „Mit Vorbehalt“: after „Ich kann“ an optional limit (only until / only from), shown to whoever decides
// kind null → no limit (null); a bad time → undefined
function wpVorbehalt(kind, time) {
  if (!kind) return null;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time || '')) return undefined;
  return (kind === 'bis' ? 'nur bis ' : 'erst ab ') + time + ' Uhr';
}
var _wpVbThen = null;
function wpAskVorbehalt(then) {
  _wpVbThen = then;
  var row = function(kind, label) {
    return '<div class="wp-vb-row"><label class="ui-field"><span>' + label + '</span><input type="time" id="wp-vb-' + kind + '"></label>' +
      '<button type="button" class="ui-btn" onclick="wpVorbehaltPick(\'' + kind + '\')">Melden</button></div>';
  };
  pinSheetOpen({ title: 'Ich kann', body: '<p class="ui-sub" style="margin:0 0 12px;">Kannst du die ganze Zeit?</p>' +
    '<button type="button" class="ui-btn ui-btn-primary ui-btn-block" onclick="wpVorbehaltPick(null)">Ja, die ganze Zeit</button>' +
    '<p class="ui-sub" style="margin:16px 0 4px;">Oder nur einen Teil:</p>' + row('bis', 'Nur bis') + row('ab', 'Erst ab') });
}
function wpVorbehaltPick(kind) {
  var v = wpVorbehalt(kind, kind ? (document.getElementById('wp-vb-' + kind) || {}).value : '');
  if (v === undefined) { showToast('Bitte eine Uhrzeit eintragen.', 'danger'); return; }
  var then = _wpVbThen;
  _wpVbThen = null;
  closePinSheet();
  if (then) then(v);
}

async function wpToggleInterest(btn, shiftId, vorbehalt) {
  var s = _wpShiftCache[shiftId], me = wpMe();
  if (!s || !s._interest || !me) return;
  var on = !!wpMyInterest(s), q = supabaseClient.from('plan_shift_interest');
  if (!on && vorbehalt === undefined) { wpAskVorbehalt(function(v) { wpToggleInterest(btn, shiftId, v); }); return; }
  btn.disabled = true;
  // .select(): RLS answers a blocked write with 0 rows and no error; only an undecided Meldung can be withdrawn
  var r;
  try { // offline can throw instead of answering with an error: the button must not stay locked
    r = on ? await q.delete().eq('week_id', s.week_id).eq('shift_key', s.key).eq('user_id', me).eq('status', 'offen').select('user_id')
           : await q.insert(Object.assign({ week_id: s.week_id, shift_key: s.key, user_id: me }, vorbehalt ? { vorbehalt: vorbehalt } : {})).select('user_id');
  } catch (e) { r = { error: e }; }
  if (r.error || !r.data || !r.data.length) {
    console.error('Ich kann (Schicht):', r.error);
    showToast(on ? 'Nicht zurückgezogen – vielleicht wurde schon entschieden.' : 'Nicht gespeichert. Prüf deine Verbindung.', 'danger');
    btn.disabled = false;
    return;
  }
  showToast(on ? 'Zurückgezogen.' : 'Gemeldet. Ob du dabei bist, siehst du hier im Wochenplan.', 'success');
  wpRenderWeek();
}

// Verfügbarkeit: unlocked people block days; no row = available (table availability)
var WP_AVAIL_LEVELS = { nein: { label: 'geht nicht', mark: '✕' }, notfall: { label: 'nur im Notfall', mark: '!' } };
var WP_AVAIL_WEEKS = 8;

function wpAvailNext(level) { return level === '' || !level ? 'notfall' : level === 'notfall' ? 'nein' : ''; }

// ISO-8601 week number of a YYYY-MM-DD day (the week's Thursday decides the year)
function wpIsoWeek(iso) {
  var p = wpParts(iso), d = new Date(Date.UTC(p.y, p.m - 1, p.d));
  d.setUTCDate(d.getUTCDate() + 3 - (d.getUTCDay() + 6) % 7);
  var jan4 = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((d - jan4) / 86400000 - 3 + (jan4.getUTCDay() + 6) % 7) / 7);
}

// n weeks from the Monday of today's week: [{ monday, kw, days[7] }]
function wpAvailWeeks(today, n) {
  var monday = wpAddDays(today, -((wpParts(today).dow + 6) % 7)), out = [];
  for (var w = 0; w < n; w++) {
    var mon = wpAddDays(monday, w * 7), days = [];
    for (var i = 0; i < 7; i++) days.push(wpAddDays(mon, i));
    out.push({ monday: mon, kw: wpIsoWeek(mon), days: days });
  }
  return out;
}

function wpCanSetAvail(user, forAll) {
  return !!user && user.role !== 'Gast' && (!!user.availability_enabled || !!forAll);
}

// Planner grid: one row per person (by name), cells Mo–So with '' | 'notfall' | 'nein'
function wpAvailGrid(people, rows, monday) {
  var days = [0, 1, 2, 3, 4, 5, 6].map(function(i) { return wpAddDays(monday, i); }), lv = {};
  (rows || []).forEach(function(r) { lv[r.user_id + '|' + r.day] = r.level; });
  return (people || []).map(function(p) {
    return { id: p.id, name: p.full_name || 'Unbekannt', cells: days.map(function(d) { return lv[p.id + '|' + d] || ''; }) };
  }).sort(function(a, b) { return a.name.localeCompare(b.name, 'de'); });
}

var wpAvailRows = {};        // own blocked days: { 'YYYY-MM-DD': 'nein' | 'notfall' }
var _wpAvailChain = {};      // per day: the last pending write, so writes reach the server in tap order
var _wpAvailSaved = {};      // per day: last level the server confirmed (load or successful save)
var wpAvailGridMonday = null; // week shown in the planner grid

function wpAvailMode() {
  var role = typeof userRole !== 'undefined' ? userRole : null;
  var forAll = typeof appSetting === 'function' && appSetting('availability_for_all') === true;
  return {
    own: wpCanSetAvail({ role: role, availability_enabled: !!window.currentUserAvailability }, forAll),
    grid: role !== 'Gast' && wpSeesInterest()
  };
}

function wpAvailDayHtml(day, today) {
  var lv = wpAvailRows[day] || '', meta = WP_AVAIL_LEVELS[lv], p = wpParts(day), past = day < today;
  var label = WP_WEEKDAYS_LONG[p.dow] + ', ' + p.d + '.' + p.m + '.: ' + (meta ? meta.label : 'verfügbar') + (past ? ' (vorbei)' : '');
  return '<button type="button" class="wp-av-day' + (lv ? ' wp-av-' + lv : past ? '' : ' wp-av-frei') + (day === today ? ' wp-av-today' : '') + '" data-day="' + day + '"' +
    (past ? ' disabled' : ' onclick="wpToggleAvail(\'' + day + '\')"') + ' aria-label="' + escapeHtml(label) + '">' +
    '<span class="wp-av-dow">' + WP_WEEKDAYS[p.dow] + '</span><span class="wp-av-num">' + p.d + '</span>' +
    '<span class="wp-av-mark" aria-hidden="true">' + (meta ? meta.mark : past ? '' : '✓') + '</span></button>';
}

function wpAvailLegendHtml() {
  return '<div class="wp-av-legend" aria-hidden="true"><span><i class="wp-av-sw wp-av-frei">✓</i>verfügbar</span>' +
    '<span><i class="wp-av-sw wp-av-notfall">!</i>nur im Notfall</span><span><i class="wp-av-sw wp-av-nein">✕</i>geht nicht</span></div>';
}

function wpAvailCalendarHtml(today) {
  return '<div class="wp-hint">Trag bitte mindestens 2 Wochen vorher ein, wann du nicht kannst. Grüne Tage = verfügbar, das ist die Voreinstellung. ' +
    'Tippen wechselt: verfügbar → nur im Notfall → geht nicht.</div>' + wpAvailLegendHtml() +
    '<div class="wp-av-cal">' + wpAvailWeeks(today, WP_AVAIL_WEEKS).map(function(w) {
      return '<div class="wp-av-week"><div class="wp-av-kw">KW ' + w.kw + ' · ' + wpDayLabel(w.days[0]).slice(3) + ' – ' + wpDayLabel(w.days[6]).slice(3) + '</div>' +
        '<div class="wp-av-row">' + w.days.map(function(d) { return wpAvailDayHtml(d, today); }).join('') + '</div></div>';
    }).join('') + '</div>';
}

function wpAvailSave(day, level) {
  var me = wpMe(), q = supabaseClient.from('availability');
  // .select(): RLS answers a blocked write with 0 rows and no error
  return level ? q.upsert({ user_id: me, day: day, level: level, updated_at: new Date().toISOString() }, { onConflict: 'user_id,day' }).select('day')
               : q.delete().eq('user_id', me).eq('day', day).select('day');
}

// Tap on a day: next level shown at once, saved in tap order; a failed save puts back the last SAVED level
async function wpToggleAvail(day) {
  if (!wpMe() || day < localDateStr()) return;
  var prev = wpAvailRows[day] || '', next = wpAvailNext(prev);
  if (!(day in _wpAvailSaved)) _wpAvailSaved[day] = prev;
  if (next) wpAvailRows[day] = next; else delete wpAvailRows[day];
  wpAvailRepaint(day);
  var run = (_wpAvailChain[day] || Promise.resolve()).then(function() { return wpAvailSave(day, next); });
  _wpAvailChain[day] = run.catch(function() {});
  var r;
  try { r = await run; } catch (e) { r = { error: e }; }
  if (r.error || (next && (!r.data || !r.data.length))) {
    console.error('Verfügbarkeit speichern:', r.error);
    if ((wpAvailRows[day] || '') === next) {
      var saved = _wpAvailSaved[day];
      if (saved) wpAvailRows[day] = saved; else delete wpAvailRows[day];
      wpAvailRepaint(day);
    }
    showToast('Nicht gespeichert. Prüf deine Verbindung und tipp nochmal.', 'danger');
  } else {
    _wpAvailSaved[day] = next;
  }
}

// Planner grid weeks: the current week up to the last week the calendar offers
function wpAvailGridBounds() {
  var weeks = wpAvailWeeks(localDateStr(), WP_AVAIL_WEEKS);
  return { min: weeks[0].monday, max: weeks[weeks.length - 1].monday };
}

function wpAvailGridStep(dir) {
  var b = wpAvailGridBounds(), next = wpAddDays(wpAvailGridMonday || b.min, dir * 7);
  if (next >= b.min && next <= b.max) wpRenderAvailGrid(next);
}

async function wpRenderAvailGrid(monday) {
  var box = document.getElementById('wp-av-planner');
  if (!box) return;
  wpAvailGridMonday = monday;
  var sunday = wpAddDays(monday, 6), b = wpAvailGridBounds();
  var [p, r] = await Promise.all([
    supabaseClient.rpc('availability_people'),
    supabaseClient.from('availability').select('user_id, day, level').gte('day', monday).lte('day', sunday)
  ]);
  if (wpAvailGridMonday !== monday) return; // a newer week was picked meanwhile
  var nav = '<div class="wp-av-planner-head"><div><div class="ui-label" style="margin:0;">Team</div>' +
    '<b>KW ' + wpIsoWeek(monday) + ' · ' + wpDayLabel(monday).slice(3) + ' – ' + wpDayLabel(sunday).slice(3) + '</b></div>' +
    '<div class="wp-weeknav" style="display:flex;">' +
    '<button type="button" aria-label="Vorige Woche" onclick="wpAvailGridStep(-1)"' + (monday <= b.min ? ' disabled' : '') + '><svg class="wp-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 6l-6 6 6 6"/></svg></button>' +
    '<button type="button" aria-label="Nächste Woche" onclick="wpAvailGridStep(1)"' + (monday >= b.max ? ' disabled' : '') + '><svg class="wp-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 6l6 6-6 6"/></svg></button></div></div>';
  if (p.error || r.error) {
    console.error('Verfügbarkeit Team:', p.error || r.error);
    box.innerHTML = nav + '<div class="wp-empty">Die Übersicht konnte nicht geladen werden. Prüf deine Verbindung.</div>';
    return;
  }
  var rows = wpAvailGrid(p.data, r.data, monday);
  if (!rows.length) {
    box.innerHTML = nav + uiEmptyHtml('Noch niemand freigeschaltet', 'Im Mitarbeiter-Dialog „Verfügbarkeit eintragen“ anhaken oder in den Einstellungen für alle einschalten.');
    return;
  }
  var days = [0, 1, 2, 3, 4, 5, 6].map(function(i) { return wpAddDays(monday, i); });
  box.innerHTML = nav + '<div class="wp-av-scroll"><table class="wp-av-grid"><caption class="sr-only">Wer an welchem Tag nicht oder nur im Notfall kann</caption>' +
    '<thead><tr><th scope="col"><span class="sr-only">Name</span></th>' + days.map(function(d) {
      var x = wpParts(d);
      return '<th scope="col">' + WP_WEEKDAYS[x.dow] + '<br>' + x.d + '.' + x.m + '.</th>';
    }).join('') + '</tr></thead><tbody>' + rows.map(function(row) {
      return '<tr><th scope="row">' + escapeHtml(row.name) + '</th>' + row.cells.map(function(lv) {
        var meta = WP_AVAIL_LEVELS[lv];
        return meta ? '<td class="wp-av-' + lv + '" title="' + meta.label + '"><span aria-hidden="true">' + meta.mark + '</span><span class="sr-only">' + meta.label + '</span></td>'
                    : '<td class="wp-av-frei" title="verfügbar"><span aria-hidden="true">✓</span><span class="sr-only">verfügbar</span></td>';
      }).join('') + '</tr>';
    }).join('') + '</tbody></table></div>' + wpAvailLegendHtml();
}

function wpAvailRepaint(day) {
  var el = document.querySelector('.wp-av-day[data-day="' + day + '"]');
  if (!el) return;
  el.outerHTML = wpAvailDayHtml(day, localDateStr());
  var again = document.querySelector('.wp-av-day[data-day="' + day + '"]');
  if (again) again.focus(); // keep keyboard focus on the tapped day
}

// Compact, expandable shift row (week view and "Danach" list)
function wpRow(s, opts) {
  opts = opts || {};
  var tc = wpTimeCol(s), mine = wpMyAssignment(s), head = planShiftHeading(s);
  var sub = [head && head !== s.venue ? head : null, s.ap ? 'PL ' + s.ap : null].filter(Boolean).join(' · ');
  return '<div class="ui-row' + (mine ? ' ui-row-me' : '') + '" data-sid="' + s.id + '" onclick="wpToggle(this)" role="button" tabindex="0" aria-expanded="false">' +
    '<div class="wp-time' + (tc.fuzzy ? ' wp-time-fuzzy' : '') + '"><b>' + escapeHtml(tc.big) + '</b><span>' + escapeHtml(tc.small) + '</span></div>' +
    '<div class="wp-main">' +
      '<div class="wp-head"><div class="wp-venue">' + (s.color ? '<span class="wp-dot" style="background:' + escapeHtml(s.color) + '"></span>' : '') + escapeHtml(s.venue || '—') +
        // A blue row is an Angebot (planer.js, the plan colours): say so, a dot alone does not tell people it may still fall away
        (s.color && typeof plKindOfColor === 'function' && plKindOfColor(s.color) === 'angebot' ? ' <span class="ui-pill ui-pill-info wp-angebot">Angebot</span>' : '') + '</div>' +
        '<div class="wp-badges">' + wpStatusPill(s) + (mine ? '<span class="ui-pill ui-pill-info">Du' + (mine.role && mine.role !== 'MA' ? ' · ' + escapeHtml(mine.role) : '') + '</span>' : '') + WP_ICON.chevron + '</div></div>' +
      (opts.showDate ? '<div class="wp-sub">' + wpDayLabel(s.date) + (sub ? ' · ' + escapeHtml(sub) : '') + '</div>' : (sub ? '<div class="wp-sub">' + escapeHtml(sub) + '</div>' : '')) +
      wpTeamLine(s) +
      wpDetails(s) +
      (s._orders || []).map(function(o) { return wpOrderBlock(o, s); }).join('') +
      wpProtButton(s) + (typeof mcButtonHtml === 'function' ? mcButtonHtml(s) : '') + wpInterestBlock(s) + wpCancelBlock(s) +
    '</div>' +
  '</div>';
}

function wpToggle(el) {
  var open = el.classList.toggle('wp-open');
  el.setAttribute('aria-expanded', open ? 'true' : 'false');
}

// Large card for the next own shift
function wpHero(s) {
  var tc = wpTimeCol(s), mine = wpMyAssignment(s), p = wpParts(s.date), head = planShiftHeading(s);
  var today = localDateStr(), tomorrow = wpAddDays(today, 1);
  // A bare weekday is only clear within the next 6 days; further out the date is shown
  // Yesterday's date: the night shift (Abbau 0.30 Uhr) that is running right now
  var when = s.date === today ? 'heute' : s.date === wpAddDays(today, -1) ? 'heute Nacht' : s.date === tomorrow ? 'morgen' :
    s.date < wpAddDays(today, 7) ? 'am ' + WP_WEEKDAYS_LONG[p.dow] : 'am ' + ('0' + p.d).slice(-2) + '.' + ('0' + p.m).slice(-2) + '.';
  // Room/building line plus the street ("Staatsoper, Unter den Linden 7"); postcode lines are left out
  var loc = s.location ? String(s.location).split('\n') : [];
  var street = loc.find(function(l) { return /\d/.test(l) && !/^\d{5}\b/.test(l); });
  var addr = [loc[0], street].filter(function(x, i, a) { return x && a.indexOf(x) === i; }).join(', ');
  return '<div class="wp-hero-label">Nächster Einsatz · ' + when + '</div>' +
    '<div class="ui-hero" onclick="wpToggle(this)" role="button" tabindex="0" aria-expanded="false">' +
      '<div class="wp-head"><div class="wp-hero-date">' + wpDayLabel(s.date) + '</div><div class="wp-badges">' + wpStatusPill(s) +
        '<span class="ui-pill ui-pill-info">Du' + (mine && mine.role && mine.role !== 'MA' ? ' · ' + escapeHtml(mine.role) : '') + '</span></div></div>' +
      '<div class="wp-hero-time">' + escapeHtml(tc.big) + (tc.small ? ' <span>' + escapeHtml(tc.small) + '</span>' : '') + '</div>' +
      '<div class="wp-hero-venue">' + escapeHtml(s.venue || '—') + (head && head !== s.venue ? ' · ' + escapeHtml(head) : '') + '</div>' +
      (addr ? '<div class="wp-sub">' + WP_ICON.pin + ' ' + escapeHtml(addr) + '</div>' : '') +
      wpTeamLine(s) +
      (s.ap ? '<div class="wp-sub">PL ' + escapeHtml(s.ap) + '</div>' : '') +
      (typeof voBlockHtml === 'function' ? voBlockHtml(s) : (typeof mcButtonHtml === 'function' ? mcButtonHtml(s, 'wp-prot-wide') : '')) +
      '<div class="wp-more">Details ' + WP_ICON.chevron + '</div>' +
      wpDetails(s) +
      wpProtButton(s, 'primary wp-prot-wide') +
      wpCancelBlock(s) +
    '</div>';
}

async function initWochenplan() {
  document.getElementById('wp-import').style.display = 'none';
  document.getElementById('wp-main').style.display = '';
  document.getElementById('wp-upload-btn').style.display = wpCanUpload() ? '' : 'none';
  var content = document.getElementById('wp-content');
  // The saved copy of the last visit at once instead of „Lädt…“ (the view's render replaces it)
  if (!screenHtmlPaint(content, 'wp_' + wpView)) content.innerHTML = '<div class="wp-empty">Lädt…</div>';
  var [u, a, w, sl] = await Promise.all([
    supabaseClient.rpc('user_directory'),
    supabaseClient.from('plan_name_aliases').select('alias, user_id'),
    supabaseClient.from('plan_weeks').select('*').order('week_start', { ascending: false }),
    wpLoadSlots(),
    typeof plLoadFlag === 'function' ? plLoadFlag() : null, // Besetzungsplaner: "Plant den Wochenplan" (never throws)
    typeof mitLoadPhotos === 'function' ? mitLoadPhotos() : null // Profilbilder for the avatars (never throws)
  ]);
  if (u.error || a.error || w.error) {
    console.error('Wochenplan laden:', u.error || a.error || w.error);
    content.innerHTML = '<div class="wp-empty">Der Wochenplan konnte nicht geladen werden. Prüf deine Verbindung und öffne ihn erneut.</div>';
    return;
  }
  _wpInitSlots = sl; // the first view render uses these instead of asking order_slots a second time
  wpUsers = (u.data || []).slice().sort(function(x, y) { return (x.full_name || '').localeCompare(y.full_name || ''); });
  await wpLoadBadges(wpUsers.filter(function(x) { return x.is_active !== false; }).map(function(x) { return x.id; }));
  wpAliases = {};
  // Same normalisation as planMatchPerson (older entries were saved with a trailing dot)
  (a.data || []).forEach(function(r) { wpAliases[planAliasKey(r.alias)] = r.user_id; });
  // KWs with Auftrag slots but no plan from the scheduler yet show as empty weeks, so people can already say "Ich kann"
  wpWeeks = (w.data || []).concat(wpVirtualWeeks(w.data || [], sl, localDateStr()))
    .sort(function(x, y) { return x.week_start < y.week_start ? 1 : x.week_start > y.week_start ? -1 : 0; });
  // Default: the week containing today, else the next upcoming one, else the newest
  var today = localDateStr();
  if (!wpWeeks.some(function(x) { return x.id === wpWeekId; })) {
    var cur = wpWeeks.find(function(x) { return x.week_start <= today && x.week_end >= today; }) ||
      wpWeeks.slice().reverse().find(function(x) { return x.week_start > today; }) || wpWeeks[0];
    wpWeekId = cur ? cur.id : null;
  }
  if (typeof syncPushSubscription === 'function') syncPushSubscription();
  await wpRenderPushHint();
  wpSetView(wpView);
  wpLoadInbox(); // not awaited: the banner fills in when ready (never throws)
}

// Future ISO weeks (Mo–So) that have order slots but no plan_weeks row; ascending, ids 'v-<ISO year>-<KW>'
function wpVirtualWeeks(realWeeks, slots, today) {
  var day = 864e5, seen = {}, out = [];
  (slots || []).forEach(function(sl) {
    var d = ordSlotDate(sl);
    if (!d) return;
    var t = Date.parse(d + 'T00:00:00Z'), mon = t - ((new Date(t).getUTCDay() + 6) % 7) * day;
    var ws = new Date(mon).toISOString().slice(0, 10), we = new Date(mon + 6 * day).toISOString().slice(0, 10);
    if (we < today || seen[ws] || realWeeks.some(function(w) { return w.week_start <= d && w.week_end >= d; })) return;
    seen[ws] = true;
    var thu = new Date(mon + 3 * day), y = thu.getUTCFullYear(); // ISO week belongs to the year of its Thursday
    var kw = Math.floor((thu - Date.UTC(y, 0, 1)) / day / 7) + 1;
    out.push({ id: 'v-' + y + '-' + kw, year: y, kw: kw, week_start: ws, week_end: we, _virtual: true });
  });
  return out.sort(function(x, y) { return x.week_start < y.week_start ? -1 : 1; });
}

async function wpRenderPushHint() {
  var box = document.getElementById('wp-push-hint');
  box.innerHTML = '';
  if (typeof pushSupported !== 'function') return;
  if (isIosWithoutHomescreen()) {
    box.innerHTML = '<div class="wp-hint">' + WP_ICON.bell + ' Für Benachrichtigungen bei Planänderungen: Teilen → „Zum Home-Bildschirm“, dann die App von dort öffnen.</div>';
  } else if (pushSupported() && Notification.permission !== 'denied' && !(await hasPushSubscription())) {
    box.innerHTML = '<button type="button" class="btn wp-hint-btn" onclick="wpEnablePush()">' + WP_ICON.bell + ' Bei Planänderungen benachrichtigen</button>';
  }
}

async function wpEnablePush() {
  var res = await enablePushReminders();
  if (res === 'granted') { showToast('Benachrichtigungen aktiviert'); wpRenderPushHint(); }
  else if (res === 'denied') showToast('Benachrichtigungen sind blockiert. Du kannst sie in den Browser-Einstellungen erlauben.', 'danger');
  else if (res === 'ios_needs_install') showToast('Füg die App zuerst zum Home-Bildschirm hinzu.', 'info');
  else showToast('Benachrichtigungen werden auf diesem Gerät nicht unterstützt.', 'danger');
}

function wpSetView(v) {
  var mode = wpAvailMode(), availTab = document.getElementById('wp-tab-avail');
  if (availTab) availTab.hidden = !(mode.own || mode.grid);
  if (v === 'avail' && !(mode.own || mode.grid)) v = 'mine';
  // Besetzungsplaner (planer.js): planners and PLs only, and only once its tables exist
  var planOk = typeof plTabVisible === 'function' && plTabVisible(), planTab = document.getElementById('wp-tab-plan');
  if (planTab) planTab.hidden = !planOk;
  if (v === 'plan' && !planOk) v = 'mine';
  wpView = v;
  ['mine', 'all', 'avail', 'plan'].forEach(function(t) {
    var b = document.getElementById('wp-tab-' + t);
    if (!b) return;
    b.classList.toggle('active', v === t);
    b.setAttribute('aria-selected', v === t ? 'true' : 'false');
  });
  document.getElementById('wp-week-nav').style.display = v === 'all' ? 'flex' : 'none';
  document.getElementById('wp-days').style.display = v === 'all' ? 'flex' : 'none';
  if (v === 'mine') wpRenderMine(); else if (v === 'avail') wpRenderAvail(); else if (v === 'plan') initPlanen(); else wpRenderWeek();
}

// Verfügbarkeit tab: own calendar (unlocked people) and/or the planner grid
async function wpRenderAvail() {
  var content = document.getElementById('wp-content'), mode = wpAvailMode(), today = localDateStr(), seq = ++_wpRenderSeq;
  if (!screenHtmlPaint(content, 'wp_avail')) content.innerHTML = '<div class="wp-empty">Lädt…</div>';
  var html = '';
  if (mode.own) {
    var r = await supabaseClient.from('availability').select('day, level').eq('user_id', wpMe()).gte('day', today);
    if (seq !== _wpRenderSeq) return;
    if (r.error) {
      console.error('Verfügbarkeit laden:', r.error);
      content.innerHTML = '<div class="wp-empty">Deine Verfügbarkeit konnte nicht geladen werden. Prüf deine Verbindung und öffne den Tab erneut.</div>';
      return;
    }
    wpAvailRows = {}; _wpAvailSaved = {};
    (r.data || []).forEach(function(x) { wpAvailRows[x.day] = x.level; });
    html += '<section aria-label="Meine Verfügbarkeit">' + wpAvailCalendarHtml(today) + '</section>';
  }
  if (mode.grid) html += '<section class="wp-av-planner" aria-label="Verfügbarkeit im Team" id="wp-av-planner"></section>';
  content.innerHTML = html;
  screenHtmlSave(content, 'wp_avail');
  if (mode.grid) wpRenderAvailGrid(wpAvailGridMonday || wpAvailWeeks(today, 1)[0].monday);
}

function wpStepWeek(dir) {
  // wpWeeks is newest first → "next week" is the previous index
  var i = wpWeeks.findIndex(function(w) { return w.id === wpWeekId; });
  var n = wpWeeks[i - dir];
  if (n) { wpWeekId = n.id; wpRenderWeek(); }
}

// "Meine Schichten": accepted Meldungen that are not one of my plan shifts yet (open ones are in "Ganze Woche").
// acceptedShifts = the plan's shifts with my accepted Meldung (wpLoadAcceptedShifts), slots = order_slots()
function wpMineOrdersHtml(slots, myShifts, acceptedShifts) {
  var att = ordAttachSlots(slots, myShifts), onMine = {};
  Object.keys(att.bySid).forEach(function(id) { att.bySid[id].forEach(function(sl) { onMine[sl.job_no + sl.phase] = true; }); });
  var accepted = slots.filter(function(sl) { return sl.my_status === 'angenommen' && !onMine[sl.job_no + sl.phase]; });
  var shifts = acceptedShifts || [];
  return accepted.length || shifts.length ? '<div class="ui-label">Angenommen</div>' +
    shifts.map(function(s) { return wpRow(s, { showDate: true }); }).join('') +
    accepted.map(function(sl) { return wpOrderCard(sl, { showDate: true }); }).join('') : '';
}

// Shifts of the weekly plan where my Meldung was accepted and he has not put me in yet; null on a load error
async function wpLoadAcceptedShifts() {
  var me = wpMe();
  try {
    var r = await supabaseClient.from('plan_shift_interest').select('week_id, shift_key, status').eq('user_id', me).eq('status', 'angenommen');
    if (r.error) throw r.error;
    var rows = r.data || [];
    if (!rows.length) return [];
    var yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
    var weeks = rows.map(function(x) { return x.week_id; }).filter(function(w, i, all) { return all.indexOf(w) === i; });
    var q = await supabaseClient.from('plan_shifts').select('*, plan_assignments(*)').in('week_id', weeks).gte('date', localDateStr(yesterday));
    if (q.error) throw q.error;
    return (q.data || []).filter(function(s) {
      return rows.some(function(x) { return x.week_id === s.week_id && x.shift_key === s.key; }) &&
        !(s.plan_assignments || []).some(function(a) { return a.user_id === me; });
    }).map(function(s) { s._interest = [{ user_id: me, status: 'angenommen' }]; _wpShiftCache[s.id] = s; return s; });
  } catch (err) {
    console.error('Angenommene Schichten laden:', err); // "Meine Schichten" still shows, just without them
    return null;
  }
}

var _wpInitSlots; // order_slots answer of initWochenplan, used once by the following view render
function wpSlotsOnce() {
  var sl = _wpInitSlots;
  _wpInitSlots = undefined;
  return sl !== undefined ? sl : wpLoadSlots();
}
async function wpRenderMine() {
  var content = document.getElementById('wp-content');
  if (!wpMe()) return;
  var seq = ++_wpRenderSeq;
  // From yesterday on: a night shift (Abbau 0.30 Uhr) of the day before is still running after midnight (planShiftOrder filters)
  var yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
  var from = localDateStr(yesterday);
  var [mineRes, slots, acceptedShifts] = await Promise.all([
    supabaseClient.from('plan_assignments')
      .select('shift:plan_shifts!inner(*, plan_assignments(*), plan_weeks(kw))')
      .eq('user_id', wpMe())
      .gte('shift.date', from),
    wpSlotsOnce(),
    wpLoadAcceptedShifts(),
    wpLoadMyCancels()
  ]);
  var data = mineRes.data, error = mineRes.error;
  // The user switched tab/week or another render started meanwhile → drop this result
  if (seq !== _wpRenderSeq || wpView !== 'mine') return;
  if (error) { console.error('Meine Schichten:', error); content.innerHTML = '<div class="wp-empty">Deine Schichten konnten nicht geladen werden.</div>'; return; }
  var seen = {};
  var shifts = planShiftOrder((data || []).map(function(r) { return r.shift; })
    .filter(function(s) { if (!s || seen[s.id]) return false; seen[s.id] = true; return true; }), new Date(), true);
  shifts.forEach(function(s) { _wpShiftCache[s.id] = s; });
  await wpLoadDurations(shifts); // test builds only, returns at once in the live app
  if (seq !== _wpRenderSeq || wpView !== 'mine') return;
  _wpSlots = slots;
  var orderHtml = wpMineOrdersHtml(slots || [], shifts, acceptedShifts);
  if (!shifts.length) {
    content.innerHTML = '<div class="wp-empty"><div class="wp-empty-title">Keine anstehenden Schichten</div>' +
      'Sobald du im Wochenplan eingeteilt bist, steht dein nächster Einsatz hier.' +
      (wpWeeks.length ? '<br><button type="button" class="btn wp-empty-btn" onclick="wpSetView(\'all\')">Ganze Woche ansehen</button>' : '') + '</div>' + orderHtml;
    screenHtmlSave(content, 'wp_mine');
    return;
  }
  _wpMineShifts = shifts;
  content.innerHTML = wpHero(shifts[0]) +
    (shifts.length > 1 ? '<div class="ui-label">Danach</div>' + shifts.slice(1).map(function(s) { return wpRow(s, { showDate: true }); }).join('') : '') +
    orderHtml +
    '<button type="button" class="ui-btn wp-cal-btn" onclick="wpCalendarSheet()">' + uiIcon('calendar') + ' In Kalender übernehmen</button>' +
    '<div class="ui-sub wp-cal-hint" id="wp-cal-hint">Nach Planänderungen erneut tippen – vorhandene Einträge werden aktualisiert.</div>';
  screenHtmlSave(content, 'wp_mine');
  // With a subscription link the calendar updates itself → say so (hint stays as is without a token)
  wpLoadCalendarToken().then(function(token) {
    var hint = document.getElementById('wp-cal-hint');
    if (token && hint && seq === _wpRenderSeq) hint.textContent = 'Abonniert – Planänderungen kommen automatisch (Android/Google: kann bis zu einem Tag dauern)';
  });
}

// Calendar subscription: feed URL of the Edge Function calendar-feed (token = app_users.calendar_token)
function wpCalendarUrls(supabaseUrl, token) {
  if (!token) return null;
  var https = supabaseUrl + '/functions/v1/calendar-feed?t=' + token + '.ics';
  var webcal = 'webcal://' + https.replace(/^https?:\/\//, '');
  return { https: https, webcal: webcal, google: 'https://calendar.google.com/calendar/render?cid=' + encodeURIComponent(webcal) };
}

// iPhone/iPad, also iPadOS with a desktop user agent ("MacIntel" with a touch screen)
function wpIsIos(ua, platform, touchPoints) {
  return /iPad|iPhone|iPod/.test(ua || '') || (platform === 'MacIntel' && touchPoints > 1);
}

function wpCalendarMenuItems(hasToken) {
  var download = { label: 'Datei herunterladen', action: 'wpDownloadCalendar' };
  if (!hasToken) return [{ label: 'In Kalender übernehmen (Datei)', action: 'wpDownloadCalendar' }];
  return [{ label: 'Kalender abonnieren', action: 'wpSubscribeCalendar' }, { label: 'Link kopieren', action: 'wpCopyCalendarLink' },
    download, { label: 'Neuen Link erzeugen', action: 'wpRenewCalendarToken', danger: true }];
}

var _wpCalToken = null; // { userId, token }
// Token of the current user; null when the column doesn't exist yet or the read fails (then only the download is offered)
async function wpLoadCalendarToken(force) {
  var me = wpMe();
  if (!me) return null;
  if (!force && _wpCalToken && _wpCalToken.userId === me) return _wpCalToken.token;
  try {
    var { data, error } = await supabaseClient.from('app_users').select('calendar_token').eq('id', me).maybeSingle();
    if (error || !data || !data.calendar_token) return null;
    _wpCalToken = { userId: me, token: data.calendar_token };
    return data.calendar_token;
  } catch (e) { return null; }
}

async function wpCalendarSheet() {
  var token = await wpLoadCalendarToken();
  openUiMenu(wpCalendarMenuItems(!!token));
}

async function wpCalendarLinks() {
  return wpCalendarUrls(SUPABASE_URL, await wpLoadCalendarToken());
}

async function wpSubscribeCalendar() {
  var urls = await wpCalendarLinks();
  if (!urls) { showToast('Abo-Link nicht verfügbar', 'danger'); return; }
  if (wpIsIos(navigator.userAgent, navigator.platform, navigator.maxTouchPoints)) location.href = urls.webcal;
  else window.open(urls.google, '_blank');
}

async function wpCopyCalendarLink() {
  var urls = await wpCalendarLinks();
  if (!urls) { showToast('Abo-Link nicht verfügbar', 'danger'); return; }
  try {
    await navigator.clipboard.writeText(urls.https);
    showToast('Link kopiert', 'success');
  } catch (e) {
    prompt('Link zum Abonnieren kopieren:', urls.https);
  }
}

async function wpRenewCalendarToken() {
  if (!confirm('Der alte Link funktioniert dann nicht mehr; abonnierte Kalender müssen neu abonniert werden. Neuen Link erzeugen?')) return;
  var me = wpMe();
  if (!me) return;
  var { data: token, error } = await supabaseClient.rpc('renew_calendar_token');
  if (error || !token) { console.error('Kalender-Link erneuern:', error); showToast('Neuer Link konnte nicht erzeugt werden', 'danger'); return; }
  _wpCalToken = { userId: me, token: token };
  showToast('Neuer Link erzeugt', 'success');
}

// Download of the upcoming own shifts as .ics; re-importing updates entries (UID from the plan key)
var _wpMineShifts = [];
function wpDownloadCalendar() {
  if (!_wpMineShifts.length) return;
  var stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  var blob = new Blob([planIcs(_wpMineShifts, wpMe(), stamp)], { type: 'text/calendar;charset=utf-8' });
  var url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = 'Luebbert-Schichten.ics';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function() { URL.revokeObjectURL(url); }, 10000);
  showToast(_wpMineShifts.length + (_wpMineShifts.length === 1 ? ' Schicht' : ' Schichten') + ' für den Kalender exportiert', 'success');
}

function wpRenderDays(week, byDay) {
  var bar = document.getElementById('wp-days');
  var today = localDateStr(), me = wpMe(), html = '';
  for (var d = week.week_start; d <= week.week_end; d = wpAddDays(d, 1)) {
    var list = byDay[d] || [], p = wpParts(d);
    var mine = list.some(function(s) { return (s.plan_assignments || []).some(function(a) { return a.user_id === me; }); });
    var dots = '';
    for (var i = 0; i < Math.min(list.length, 4); i++) dots += '<i></i>';
    html += '<button type="button" class="wp-day' + (d === today ? ' wp-today' : '') + (list.length ? '' : ' wp-day-empty') + (mine ? ' wp-day-mine' : '') + '"' +
      (list.length ? ' onclick="wpJumpTo(\'' + d + '\')"' : ' disabled') + ' aria-label="' + WP_WEEKDAYS_LONG[p.dow] + ', ' + list.length + ' Einsätze">' +
      '<span>' + WP_WEEKDAYS[p.dow] + '</span><b>' + ('0' + p.d).slice(-2) + '</b><em>' + dots + '</em></button>';
  }
  bar.innerHTML = html;
}

function wpJumpTo(date) {
  var el = document.getElementById('wp-day-' + date);
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function wpRenderWeek() {
  var content = document.getElementById('wp-content');
  var seq = ++_wpRenderSeq;
  var week = wpWeeks.find(function(w) { return w.id === wpWeekId; });
  var label = document.getElementById('wp-week-label');
  var i = wpWeeks.indexOf(week);
  document.getElementById('wp-prev').disabled = !week || i >= wpWeeks.length - 1;
  document.getElementById('wp-next').disabled = !week || i <= 0;
  if (!week) {
    label.textContent = 'Kein Plan';
    document.getElementById('wp-days').innerHTML = '';
    content.innerHTML = '<div class="wp-empty"><div class="wp-empty-title">Noch kein Wochenplan</div>' +
      (wpCanUpload() ? 'Lade Daniels PDF über „Plan hochladen“ hoch.' : 'Sobald ein Plan hochgeladen ist, erscheint er hier.') + '</div>';
    return;
  }
  var s0 = wpParts(week.week_start), s1 = wpParts(week.week_end);
  label.innerHTML = 'KW ' + week.kw + ' <span>' + s0.d + '.' + (s0.m !== s1.m ? s0.m + '.' : '') + '–' + s1.d + '.' + s1.m + '.' +
    (week.version > 1 ? ' · Stand ' + week.version : '') + '</span>';
  if (!screenHtmlPaint(content, 'wp_week_' + week.id)) content.innerHTML = '<div class="wp-empty">Lädt…</div>';
  var none = Promise.resolve({ data: [], error: null }); // virtual week: nothing from the scheduler yet
  var [res, iq, slots] = await Promise.all([
    week._virtual ? none : supabaseClient.from('plan_shifts').select('*, plan_assignments(*)').eq('week_id', week.id).order('date').order('sort'),
    week._virtual ? none : supabaseClient.from('plan_shift_interest').select('*').eq('week_id', week.id), // '*': the vorbehalt column only exists after its migration
    wpSlotsOnce(),
    wpLoadMyCancels()
  ]);
  var data = res.data, error = res.error;
  if (seq !== _wpRenderSeq || wpView !== 'all' || wpWeekId !== week.id) return;
  if (error) { console.error('Woche laden:', error); content.innerHTML = '<div class="wp-empty">Die Woche konnte nicht geladen werden.</div>'; return; }
  if (iq.error) console.error('Interesse laden:', iq.error); // plan still shows, just no buttons/list
  (data || []).forEach(function(s) {
    s._interest = iq.error ? null : (iq.data || []).filter(function(r) { return r.shift_key === s.key; }).map(function(r) { return { user_id: r.user_id, status: r.status || 'offen', vorbehalt: r.vorbehalt || null }; });
  });
  (data || []).forEach(function(s) { _wpShiftCache[s.id] = s; });
  await wpLoadDurations(data); // test builds only
  if (seq !== _wpRenderSeq || wpView !== 'all' || wpWeekId !== week.id) return;
  _wpSlots = slots;
  var att = ordAttachSlots(slots || [], data || []), orderByDay = {};
  (data || []).forEach(function(s) { s._orders = att.bySid[s.id] || []; });
  att.unlinked.forEach(function(sl) {
    var d = ordSlotDate(sl);
    if (d >= week.week_start && d <= week.week_end) (orderByDay[d] = orderByDay[d] || []).push(sl);
  });
  var byDay = {};
  (data || []).forEach(function(s) { (byDay[s.date] = byDay[s.date] || []).push(s); });
  wpRenderDays(week, byDay);
  var html = slots === null ? '<div class="ui-sub wp-ord-fail">Aufträge konnten nicht geladen werden.</div>' : '';
  if (week._virtual) html += '<div class="ui-sub wp-virtual-hint">Noch kein Plan von Daniel – hier stehen nur die Aufträge. Melde dich schon mit „Ich kann“.</div>';
  // Entries with kind 'unassigned' only drive the push ("nicht mehr eingeteilt"); that shift still exists
  var gone = (week.removed || []).filter(function(r) { return r.kind !== 'unassigned'; });
  if (gone.length) {
    html += '<div class="wp-removed"><div class="wp-removed-title">Entfallen seit dem letzten Stand</div>' +
      gone.map(function(r) { return '<div>' + wpDayLabel(r.date) + ' · ' + escapeHtml(r.venue) + (planShiftHeading(r) ? ' – ' + escapeHtml(planShiftHeading(r)) : '') + '</div>'; }).join('') + '</div>';
  }
  Object.keys(Object.assign({}, byDay, orderByDay)).sort().forEach(function(d) {
    var p = wpParts(d), list = byDay[d] || [], orders = orderByDay[d] || [], n = list.length + orders.length;
    html += '<div class="wp-dayhead" id="wp-day-' + d + '">' + WP_WEEKDAYS_LONG[p.dow] + ' <span>' + ('0' + p.d).slice(-2) + '.' + ('0' + p.m).slice(-2) + '. · ' +
      n + (n === 1 ? ' Einsatz' : ' Einsätze') + '</span></div>' +
      list.map(function(s) { return wpRow(s); }).join('') + orders.map(function(sl) { return wpOrderCard(sl); }).join('');
  });
  content.innerHTML = html || '<div class="wp-empty">Keine Einsätze in dieser Woche.</div>';
  screenHtmlSave(content, 'wp_week_' + week.id);
  screenHtmlSave(content, 'wp_all'); // opening the plan on „Ganze Woche“ starts with the last week seen
}

function wpStartProtokoll(shiftId) {
  var s = _wpShiftCache[shiftId];
  if (!s) return;
  var parsed = planShiftFromDb(s);
  openProtokollPrefilled({
    event: planEventName(parsed), date: s.date, action: planGuessAction(parsed.wann),
    alId: wpMe(), location: planPlace(parsed), shift: parsed
  });
}

// Aufträge (order_slots): "Ich kann" on phases from the Auftragsbestätigungen; the planner decides in "Planen" (planer.js)
var _wpSlots = null; // last order_slots() result; null = not loaded / failed

async function wpLoadSlots() {
  try {
    var r = await supabaseClient.rpc('order_slots');
    if (r.error) throw r.error;
    return r.data || [];
  } catch (err) {
    console.error('Aufträge laden:', err); // the plan still shows, just without the Auftrag blocks
    return null;
  }
}

var WP_PHASE = { setup: 'Aufbau', teardown: 'Abbau' };

function wpSlotTime(t) { return t && t.length > 10 ? t.slice(11, 16) : ''; }

// Auftrag info and the "Ich kann" button for one phase; planShift = the linked plan entry or null.
// A full phase offers no "Ich kann"; an own open application can still be withdrawn.
function wpOrderBlock(slot, planShift) {
  var me = wpMe(), role = typeof userRole !== 'undefined' ? userRole : null;
  var free = slot.needed - ordTakenCount(slot, planShift);
  var mats = slot.materials || [], count = mats.reduce(function(n, g) { return n + (g.items || []).length; }, 0);
  var args = "'" + jsAttrArg(slot.job_no) + "', '" + slot.phase + "'";
  var status = slot.my_status ? wpMeldungPill(slot.my_status)
    : free > 0 ? '<span class="ord-pill ord-pill-warn">' + (free === 1 ? '1 Platz frei' : free + ' Plätze frei') + '</span>'
    : '<span class="ord-pill ord-pill-ok">voll</span>';
  var action = slot.my_status === 'offen'
    ? '<button type="button" class="ord-textbtn" onclick="event.stopPropagation(); wpOrderApply(' + args + ', false)">Zurückziehen</button>'
    : free > 0 && ordCanApply(slot, me, localDateStr(), role, planShift) &&
      !(window.currentUserIsMinor && (typeof mitNightForMinor === 'function') && mitNightForMinor(wpSlotTime(slot.start_at), wpSlotTime(slot.end_at), slot.phase === 'teardown' ? (planShift && planShift.wann) || '' : ''))
      ? '<button type="button" class="wp-ord-apply" onclick="event.stopPropagation(); wpOrderApply(' + args + ', true)">Ich kann</button>' : '';
  var chips = (count ? '<details class="ord-chip-d"><summary class="ord-chip">Material <b>' + count + '</b></summary><div class="ord-chip-body">' +
      mats.map(function(g) {
        return '<div class="ord-group">' + escapeHtml(g.group) + '</div><ul class="ord-items">' + (g.items || []).map(function(it) {
          return '<li><b>' + escapeHtml(it.qty) + '×</b> ' + escapeHtml(it.name) + '</li>'; }).join('') + '</ul>';
      }).join('') + '</div></details>' : '') +
    (slot.notes ? '<details class="ord-chip-d"><summary class="ord-chip">Hinweise</summary><div class="ord-chip-body">' + escapeHtml(slot.notes).replace(/\n/g, '<br>') + '</div></details>' : '');
  return '<div class="wp-ord-block" onclick="event.stopPropagation()">' +
    '<div class="wp-ord-head"><span class="wp-ord-tag">Auftrag</span><span class="wp-ord-meta">' + WP_PHASE[slot.phase] + ' · ' + slot.needed + ' MA</span>' + status + '</div>' +
    (chips ? '<div class="ord-chips wp-ord-chips">' + chips + '</div>' : '') +
    (action ? '<div class="wp-ord-action">' + action + '</div>' : '') +
  '</div>';
}

// Phase without an entry in the weekly plan: its own row
function wpOrderCard(slot, opts) {
  return '<div class="ui-row wp-ord-row">' +
    '<div class="wp-time"><b>' + escapeHtml(wpSlotTime(slot.start_at) || '—') + '</b><span>' + WP_PHASE[slot.phase] + '</span></div>' +
    '<div class="wp-main">' +
      '<div class="wp-head"><div class="wp-venue">' + escapeHtml(ordVenueLabel(slot.title) || '—') + '</div></div>' +
      '<div class="wp-sub">' + (opts && opts.showDate ? wpDayLabel(ordSlotDate(slot)) + ' · ' : '') +
        escapeHtml([slot.name, slot.room].filter(Boolean).join(' · ')) + '</div>' +
      wpOrderBlock(slot, null) +
    '</div></div>';
}

async function wpOrderApply(jobNo, phase, on, vorbehalt) {
  var me = wpMe(), slot = (_wpSlots || []).find(function(x) { return x.job_no === jobNo && x.phase === phase; });
  if (!me || !slot) return;
  if (on && vorbehalt === undefined) { wpAskVorbehalt(function(v) { wpOrderApply(jobNo, phase, true, v); }); return; }
  try {
    var q = supabaseClient.from('order_applications');
    var r = on ? await q.insert(Object.assign({ job_no: jobNo, phase: phase, user_id: me }, vorbehalt ? { vorbehalt: vorbehalt } : {})).select('job_no')
      : await q.delete().eq('job_no', jobNo).eq('phase', phase).eq('user_id', me).eq('status', 'offen').select('job_no');
    if (r.error || !r.data || !r.data.length) throw r.error || new Error(on ? 'nicht gespeichert' : 'schon entschieden');
    slot.my_status = on ? 'offen' : null;
    showToast(on ? 'Gemeldet. Ob du dabei bist, siehst du hier im Wochenplan.' : 'Zurückgezogen.', 'success');
  } catch (err) {
    console.error('Auftrag melden:', err);
    showToast(on ? 'Nicht gespeichert. Prüf deine Verbindung.' : 'Nicht zurückgezogen – vielleicht hat die PL schon entschieden.', 'danger');
    return;
  }
  if (wpView === 'all') wpRenderWeek(); else if (wpView === 'mine') wpRenderMine();
}

// Import

// PLAN-POSTFACH: PDFs that poll-plan-inbox took from the app's mailbox, waiting for PL/Admin
var wpInboxRows = [];
var wpInboxPolled = 0;

async function wpLoadInbox() {
  var box = document.getElementById('wp-inbox');
  if (!box) return;
  if (!wpCanUpload()) { box.innerHTML = ''; return; }
  try {
    await wpRenderInbox();
    // Cron fills the inbox every 15 min; also look when the page opens (at most every 5 min)
    if (Date.now() - wpInboxPolled > 300000) {
      wpInboxPolled = Date.now();
      var p = await supabaseClient.functions.invoke('poll-plan-inbox', { body: {} });
      if (!p.error && p.data && p.data.stored) await wpRenderInbox();
    }
  } catch (e) { console.error('Plan-Postfach:', e); }
}

async function wpRenderInbox() {
  var box = document.getElementById('wp-inbox');
  var r = await supabaseClient.from('plan_inbox').select('id, file_name, storage_path, received_at').eq('status', 'neu').order('received_at', { ascending: false });
  if (r.error) { box.innerHTML = ''; return; } // table not there yet or no right to read: no banner
  wpInboxRows = r.data || [];
  box.innerHTML = wpInboxRows.map(function(x) {
    return '<div class="ui-card" style="margin-bottom:10px;"><div class="wp-card-title">Neuer Plan per Mail</div>' +
      '<div class="wp-sub" style="margin-bottom:10px;">' + escapeHtml(x.file_name) + ' · ' + escapeHtml(new Date(x.received_at).toLocaleDateString('de-DE')) + '</div>' +
      '<button class="btn" data-id="' + x.id + '" onclick="wpInboxOpen(this.dataset.id)">Prüfen</button> ' +
      '<button class="btn" data-id="' + x.id + '" onclick="wpInboxDiscard(this.dataset.id)">Verwerfen</button></div>';
  }).join('');
}

async function wpInboxOpen(id) {
  var row = wpInboxRows.find(function(x) { return x.id === id; });
  if (!row) return;
  var d = await supabaseClient.storage.from('plan-inbox').download(row.storage_path);
  if (d.error || !d.data) { console.error('Plan-Postfach laden:', d.error); showToast('Die PDF konnte nicht geladen werden.', 'danger'); return; }
  await wpImportFile(new File([d.data], row.file_name, { type: 'application/pdf' }), id);
}

async function wpInboxMark(id, status) {
  var r = await supabaseClient.from('plan_inbox').update({ status: status, handled_by: wpMe(), handled_at: new Date().toISOString() }).eq('id', id).select('id');
  if (r.error) console.error('Plan-Postfach markieren:', r.error);
  return !r.error;
}

async function wpInboxDiscard(id) {
  if (!confirm('Diesen Plan aus dem Postfach verwerfen?')) return;
  if (await wpInboxMark(id, 'verworfen')) await wpRenderInbox(); else showToast('Nicht verworfen. Prüf deine Verbindung.', 'danger');
}

// One upload button for both ways a week gets filled: an Auftragsbestätigung (its Aufbau/Abbau land in "Planen" with
// the MA number) or a finished plan PDF (Daniel's Excel export). Both end up as the same plan entries.
function wpUploadMenu() {
  if (!wpCanUpload()) { showToast('Nur PL und Admin können hochladen.', 'danger'); return; }
  openUiMenu([
    { label: 'Auftragsbestätigung – neuer Auftrag', action: 'wpUploadAb' },
    { label: 'Fertiger Wochenplan (PDF)', action: 'wpPickFile' }
  ]);
}

// The Auftrag gets its project folder like before (the PDF is kept there, AL and MA come out of it);
// after saving, the Wochenplan reloads so its phases show up in "Planen" and for the crew's "Ich kann"
async function wpUploadAb() {
  if (typeof openOrdnerForm !== 'function') return;
  window.ordnerFormFromPlan = true;
  await openOrdnerForm();
  var title = document.getElementById('ordner-form-title');
  if (title) title.textContent = 'Neuer Auftrag';
  var form = document.getElementById('ordner-form');
  if (form) form.classList.add('ordner-from-plan'); // PDF first: it fills name, Einsätze, AL and MA
}

function wpPickFile() {
  if (!wpCanUpload()) { showToast('Nur PL und Admin können Pläne hochladen.', 'danger'); return; }
  var inp = document.getElementById('wp-file');
  inp.value = '';
  inp.click();
}

async function wpFileChosen(input) {
  var file = input.files && input.files[0];
  if (!file) return;
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { showToast('Wähl eine PDF-Datei aus.', 'danger'); return; }
  return wpImportFile(file, null);
}

// Reads a plan PDF and opens the import preview. inboxId: the plan_inbox row it came from (marked importiert on save).
async function wpImportFile(file, inboxId) {
  showToast('Plan wird gelesen…', 'info');
  var parsed;
  try {
    parsed = planParse(await readPlanPdf(await file.arrayBuffer()));
  } catch (e) {
    console.error('Plan lesen:', e);
    showToast('Die PDF konnte nicht gelesen werden.', 'danger');
    return;
  }
  if (!parsed.shifts.length) { showToast(parsed.warnings[0] || 'Keine Einsätze erkannt.', 'danger'); return; }
  // Same KW, or a stored week covering most of the same days (imported under an older KW rule)
  var { data: cand, error } = await supabaseClient.from('plan_weeks')
    .select('id, year, kw, week_start, week_end')
    .or('and(year.eq.' + parsed.year + ',kw.eq.' + parsed.kw + '),and(week_start.lte.' + parsed.weekEnd + ',week_end.gte.' + parsed.weekStart + ')');
  var ex = null;
  if (!error) {
    var pick = planPickExistingWeek(cand || [], parsed);
    if (pick) {
      var full = await supabaseClient.from('plan_weeks').select('*, plan_shifts(*, plan_assignments(*))').eq('id', pick.id).maybeSingle();
      error = full.error; ex = full.data || null;
    }
  }
  if (error) { console.error('Woche prüfen:', error); showToast('Server nicht erreichbar.', 'danger'); return; }

  // Names that could not be matched automatically (agency workers are never matched)
  var unresolved = {};
  parsed.shifts.forEach(function(s) {
    s.people.forEach(function(p) {
      var m = planMatchPerson(p, wpUsers, wpAliases);
      p.userId = m.userId;
      if (!m.userId && WP_AGENCY.indexOf(p.role) === -1) {
        var k = planAliasKey(p.name);
        if (!unresolved[k]) unresolved[k] = { name: p.name, candidates: m.candidates, count: 0 };
        unresolved[k].count++;
      }
    });
    // The AP column is the PL, needed for the day-6 reminder mail. It gets its own "ap:" alias entry, so
    // choosing the PL for "Sabine" never maps a team member "Sabine" to that PL.
    s.apUserId = null;
    if (s.ap) {
      var pm = planMatchPerson({ name: s.ap, role: 'PL' }, wpUsers, wpAliases);
      s.apUserId = pm.userId;
      if (!pm.userId) {
        var ak = planAliasKey(s.ap, true);
        if (!unresolved[ak]) unresolved[ak] = { name: s.ap, candidates: pm.candidates, count: 0 };
        unresolved[ak].count++;
        unresolved[ak].pl = true;
      }
    }
  });
  // A week built in the Besetzungsplaner: say so before the PDF replaces it (table missing or no right to read it → no hint)
  if (ex) {
    try {
      var dw = await supabaseClient.from('plan_draft_weeks').select('published_version').eq('year', ex.year).eq('kw', ex.kw).maybeSingle();
      if (!dw.error && dw.data && dw.data.published_version != null && dw.data.published_version === ex.version)
        parsed.warnings.push('Diese Woche wurde im Besetzungsplaner gebaut. Mit „Übernehmen“ ersetzt die PDF den veröffentlichten Plan; der Entwurf unter „Planen“ passt danach nicht mehr dazu.');
    } catch (dwErr) { /* hint only */ }
  }
  wpImport = { parsed: parsed, fileName: file.name, existing: ex || null, unresolved: unresolved, inboxId: inboxId || null };
  wpRenderImport();
}

// Parsed shift → the DB row shape the list renderer expects (preview only, nothing saved)
function wpPreviewShift(s, i, status) {
  return Object.assign(planShiftRow(s, null, status), { id: 'preview-' + i,
    plan_assignments: s.people.map(function(p) { return { name: p.name, role: p.role, note: p.note, user_id: p.userId || null }; }) });
}

// Availability of the week for the check in the preview ('userId|day' → level), and the saved shifts of the day before and
// after the week (Sunday night Abbau → Monday morning is a Ruhezeit across weeks); loaded once per import, then the preview redraws
async function wpLoadImportAvail(imp) {
  var avail = {}, near = [];
  try {
    var res = await Promise.all([
      supabaseClient.from('availability').select('user_id, day, level').gte('day', imp.parsed.weekStart).lte('day', imp.parsed.weekEnd),
      supabaseClient.from('plan_shifts').select('id, week_id, key, date, venue, title, location, details, wann, notes, color, open_slots, plan_assignments(name, role, note, user_id)')
        .in('date', [wpAddDays(imp.parsed.weekStart, -1), wpAddDays(imp.parsed.weekEnd, 1)])
    ]);
    if (!res[0].error) (res[0].data || []).forEach(function(a) { avail[a.user_id + '|' + a.day] = a.level; });
    // rows of the week being replaced (a day the new PDF no longer has) go on save: not a neighbour
    var exId = imp.existing && imp.existing.id;
    if (!res[1].error) near = (res[1].data || []).filter(function(r) { return !exId || r.week_id !== exId; }).map(planShiftFromDb);
  } catch (err) { /* the check runs without it */ }
  imp.avail = avail;
  imp.near = near;
  if (wpImport === imp) wpRenderImport();
}

// The week's checks with the neighbour days' shifts: a Ruhezeit across the week border counts, anything else only inside the week
function wpImportChecks(parsed, near, avail) {
  return planChecks(parsed.shifts.concat(near || []), avail).filter(function(c) {
    return c.kind === 'ruhe' || (c.date >= parsed.weekStart && c.date <= parsed.weekEnd);
  });
}

var WP_CHECK_LABEL = { ruhe: 'Ruhezeit', doppelt: 'Doppelt eingeplant', fahrzeug: 'Fahrzeug doppelt', al: 'Keine AL', nein: 'Geht nicht', notfall: 'Nur im Notfall' };
function wpChecksHtml(checks) {
  if (!checks.length) return '<div class="ui-card wp-check wp-check-ok"><div class="wp-card-title">Prüfung</div><div class="wp-sub">Keine Ruhezeit unter 11 Stunden, niemand doppelt, kein Fahrzeug doppelt.</div></div>';
  var shown = checks.slice(0, 15);
  return '<div class="ui-card wp-check"><div class="wp-card-title">Bitte prüfen <span class="wp-sub-inline">' + checks.length + (checks.length === 1 ? ' Hinweis' : ' Hinweise') + '</span></div>' +
    '<div class="wp-sub" style="margin-bottom:8px;">Nur Hinweise, speichern geht trotzdem. Zeiten liest die App aus „Wann“ und den Notizen an den Namen.</div>' +
    shown.map(function(c) { return '<div class="wp-check-row"><span class="ui-pill wp-check-' + c.kind + '">' + WP_CHECK_LABEL[c.kind] + '</span> ' + escapeHtml(c.text) + '</div>'; }).join('') +
    (checks.length > shown.length ? '<div class="wp-sub">… und ' + (checks.length - shown.length) + ' weitere.</div>' : '') + '</div>';
}

function wpRenderImport() {
  var p = wpImport.parsed, ex = wpImport.existing;
  if (wpImport.avail === undefined) { wpImport.avail = null; wpLoadImportAvail(wpImport); }
  var checks = [];
  try { checks = wpImportChecks(p, wpImport.near, wpImport.avail); } catch (chkErr) { console.error('Prüfung:', chkErr); }
  var active = wpUsers.filter(function(u) { return u.is_active !== false && u.role !== 'Gast'; });
  var status = p.shifts.map(function() { return null; }), fields = [], diffInfo = '';
  if (ex) {
    var d = planDiff((ex.plan_shifts || []).map(planShiftFromDb), p.shifts);
    status = d.status; fields = d.fields || [];
    var cnt = function(st) { return d.status.filter(function(x) { return x === st; }).length; };
    diffInfo = '<div class="wp-stats">' +
      '<div><b>' + cnt('geändert') + '</b><span>geändert</span></div>' +
      '<div><b>' + cnt('neu') + '</b><span>neu</span></div>' +
      '<div><b>' + d.removed.length + '</b><span>entfallen</span></div></div>' +
      '<div class="wp-sub">Ersetzt Stand ' + ex.version + ' dieser Woche.</div>';
  }
  var names = Object.keys(wpImport.unresolved).sort(function(a, b) {
    return wpImport.unresolved[a].name.localeCompare(wpImport.unresolved[b].name, 'de') || (a < b ? -1 : 1);
  });
  var nameRows = names.map(function(k) {
    var r = wpImport.unresolved[k];
    // The AP column may only be mapped to PL, Admin or Buchhaltung (planMatchPerson ignores anything else)
    var pool = r.pl ? active.filter(function(u) { return ['PL', 'Admin', 'Buchhaltung'].indexOf(u.role) !== -1; }) : active;
    var cands = r.candidates.map(function(id) { return pool.find(function(u) { return u.id === id; }); }).filter(Boolean);
    var rest = pool.filter(function(u) { return r.candidates.indexOf(u.id) === -1; });
    var opt = function(u) { return '<option value="' + u.id + '">' + escapeHtml(u.full_name) + '</option>'; };
    return '<label class="wp-map">' +
      '<span class="wp-map-name">„' + escapeHtml(r.name) + '“' + (r.pl ? ' <small>(PL)</small>' : '') + ' <small>' + r.count + '×</small></span>' +
      '<select class="meta-input" data-alias="' + escapeHtml(k) + '">' +
        '<option value="">Nicht zuordnen (nur Name)</option>' +
        (cands.length ? '<optgroup label="Vorschläge">' + cands.map(opt).join('') + '</optgroup>' : '') +
        '<optgroup label="Alle">' + rest.map(opt).join('') + '</optgroup>' +
      '</select></label>';
  }).join('');
  var byDay = {};
  p.shifts.forEach(function(s, i) {
    var row = wpPreviewShift(s, i, status[i]);
    row.change_fields = fields[i] && fields[i].length ? fields[i] : null;
    _wpShiftCache[row.id] = row;
    (byDay[s.date] = byDay[s.date] || []).push(row);
  });
  var preview = Object.keys(byDay).sort().map(function(d) {
    var dp = wpParts(d);
    return '<div class="wp-dayhead wp-dayhead-static">' + WP_WEEKDAYS_LONG[dp.dow] + ' <span>' + ('0' + dp.d).slice(-2) + '.' + ('0' + dp.m).slice(-2) + '.</span></div>' +
      byDay[d].map(function(s) { return wpRow(s); }).join('');
  }).join('');

  document.getElementById('wp-import-body').innerHTML =
    '<div class="ui-card">' +
      '<div class="wp-hero-date">KW ' + p.kw + ' <span class="wp-sub-inline">' + wpDayLabel(p.weekStart) + ' – ' + wpDayLabel(p.weekEnd) + '</span></div>' +
      '<div class="wp-sub">' + p.shifts.length + ' Einsätze aus „' + escapeHtml(wpImport.fileName) + '“. Telefonnummern werden nicht gespeichert.</div>' +
      diffInfo +
      (p.warnings.length ? '<div class="wp-warn-text">' + p.warnings.map(escapeHtml).join('<br>') + '</div>' : '') +
    '</div>' +
    wpChecksHtml(checks) +
    (names.length ? '<div class="ui-card"><div class="wp-card-title">Namen zuordnen</div>' +
      '<div class="wp-sub" style="margin-bottom:10px;">Die App merkt sich deine Auswahl für die nächsten Pläne.</div>' + nameRows + '</div>' : '') +
    '<div class="ui-label">Vorschau</div>' + preview;
  document.getElementById('wp-main').style.display = 'none';
  document.getElementById('wp-import').style.display = '';
  document.getElementById('page-wochenplan').scrollTop = 0;
}

function wpCancelImport() {
  wpImport = null;
  document.getElementById('wp-import').style.display = 'none';
  document.getElementById('wp-main').style.display = '';
}

async function wpSaveImport() {
  if (typeof breadcrumb === 'function') breadcrumb('save:plan');
  if (!wpImport) return;
  var btn = document.getElementById('wp-save-btn');
  btn.disabled = true; btn.textContent = 'Speichert…';
  try {
    var p = wpImport.parsed;
    // Names chosen in the preview → remembered as aliases (data-alias already holds planAliasKey)
    var newAliases = [];
    document.querySelectorAll('#wp-import-body select[data-alias]').forEach(function(sel) {
      if (sel.value) { wpAliases[sel.dataset.alias] = sel.value; newAliases.push({ alias: sel.dataset.alias, user_id: sel.value }); }
    });
    var res = await wpCommitPlan(wpImport, newAliases);
    showToast('Wochenplan KW ' + p.kw + ' gespeichert');
    if (res.oldNotDeleted) showToast('Die alten Einsätze der Woche konnten nicht gelöscht werden – Einsätze erscheinen doppelt. Bitte beim Admin melden.', 'danger');
    wpImport = null;
    wpWeekId = res.weekId;
    wpView = 'all';
    await initWochenplan();
  } catch (e) {
    console.error('Plan speichern:', e);
    showToast('Speichern fehlgeschlagen: ' + (e.message || e), 'danger');
  } finally {
    btn.disabled = false; btn.textContent = 'Übernehmen';
  }
}

// Saves a plan as the new Stand of its week (PDF upload through the preview, or PLANEN's „Veröffentlichen“), no DOM:
// new shifts and assignments first, then the week row (version check against imp.existing), then the old shifts go;
// pushes via notify-plan-change, then imp.afterSave(weekId). imp = { parsed, existing, fileName, afterSave?, inboxId?,
// orphanWeekId? }. → { weekId, oldNotDeleted }. On a failure before the commit everything inserted is removed again and
// the error is thrown.
async function wpCommitPlan(imp, newAliases) {
  var insertedIds = [], createdWeekId = null, committed = false, oldNotDeleted = false;
  newAliases = newAliases || [];
  try {
    var p = imp.parsed, ex = imp.existing;
    p.shifts.forEach(function(s) {
      s.people.forEach(function(x) { if (!x.userId && WP_AGENCY.indexOf(x.role) === -1) x.userId = wpAliases[planAliasKey(x.name)] || null; });
      if (!s.apUserId && s.ap) s.apUserId = wpAliases[planAliasKey(s.ap, true)] || null;
    });

    var oldShifts = ex ? (ex.plan_shifts || []).map(planShiftFromDb) : [];
    var diff = ex ? planDiff(oldShifts, p.shifts) : { status: p.shifts.map(function() { return null; }), matched: [], removed: [] };
    var removed = diff.removed.map(function(r) {
      return { date: r.date, venue: r.venue, title: r.title,
        user_ids: r.people.map(function(x) { return x.userId; }).filter(Boolean) };
    }).concat(planUnassigned(p.shifts, diff)); // people taken off a shift that stays → push only
    var weekRow = { year: p.year, kw: p.kw, week_start: p.weekStart, week_end: p.weekEnd, removed: removed,
      file_name: imp.fileName, uploaded_by: wpMe(), uploaded_at: new Date().toISOString() };

    // Order matters: an existing week's row (version, removed) is only touched after all shifts and
    // assignments are in, so a failure leaves the old Stand as it was. A new week needs its row first;
    // on failure it is deleted again, so a retry doesn't run into UNIQUE (year, kw).
    var weekId;
    if (ex) {
      weekId = ex.id;
    } else if (imp.orphanWeekId) {
      // An earlier attempt created the row but could not delete it again → reuse it
      weekId = createdWeekId = imp.orphanWeekId;
    } else {
      var ins = await supabaseClient.from('plan_weeks').insert(weekRow).select('id').single();
      if (ins.error) throw ins.error;
      weekId = createdWeekId = ins.data.id;
    }

    // New shifts first, old ones deleted afterwards → a failed upload never leaves an empty week
    // What changed is stored when the column exists (migration plan_change_fields); without it the upload works as before
    var hasFields = false;
    try { hasFields = !(await supabaseClient.from('plan_shifts').select('change_fields, added_user_ids').limit(1)).error; } catch (cfErr) { hasFields = false; }
    // Who joined an existing entry: the push tells them (and only them) that they are newly planned there
    var added = ex ? planAssigned(p.shifts, diff) : [];
    var rows = p.shifts.map(function(s, i) {
      var r = planShiftRow(s, weekId, diff.status[i]);
      if (hasFields) {
        // [] = compared and nothing to name (a renamed row can be 'geändert' with no part); null = not compared (first Stand)
        r.change_fields = diff.status[i] === 'geändert' ? (diff.fields && diff.fields[i]) || [] : null;
        r.added_user_ids = added[i] && added[i].length ? added[i] : null;
      }
      return r;
    });
    var sh = await supabaseClient.from('plan_shifts').insert(rows).select('id, key');
    if (sh.data) insertedIds = sh.data.map(function(r) { return r.id; });
    if (sh.error || !sh.data || sh.data.length !== rows.length) throw sh.error || new Error('Einsätze nicht gespeichert');
    var idByKey = {};
    sh.data.forEach(function(r) { idByKey[r.key] = r.id; });
    var asg = [];
    p.shifts.forEach(function(s) {
      s.people.forEach(function(x) {
        asg.push({ shift_id: idByKey[s.key], user_id: x.userId || null, name: x.name, role: x.role, note: x.note || null });
      });
    });
    if (asg.length) {
      var as = await supabaseClient.from('plan_assignments').insert(asg).select('id');
      if (as.error || !as.data || as.data.length !== asg.length) throw as.error || new Error('Personal nicht gespeichert');
    }
    if (ex) {
      // Only bump the Stand this preview was based on (a parallel upload of the same week fails here)
      weekRow.version = ex.version + 1;
      var up = await supabaseClient.from('plan_weeks').update(weekRow).eq('id', ex.id).eq('version', ex.version).select('id');
      if (up.error || !up.data || !up.data.length) throw up.error || new Error('Die Woche wurde inzwischen geändert. Lade die PDF erneut hoch.');
    }
    committed = true;
    imp.orphanWeekId = null;
    if (oldShifts.length) {
      // RLS answers a blocked delete with 0 rows and no error: count them, or every shift would exist twice
      var del = await supabaseClient.from('plan_shifts').delete().in('id', oldShifts.map(function(s) { return s.id; })).select('id');
      if (del.error || !del.data || del.data.length !== oldShifts.length) {
        console.error('Alte Einsätze löschen:', del.error || ((del.data ? del.data.length : 0) + ' von ' + oldShifts.length + ' gelöscht'));
        oldNotDeleted = true;
      }
    }
    if (newAliases.length) {
      var al = await supabaseClient.from('plan_name_aliases').upsert(newAliases, { onConflict: 'alias' });
      if (al.error) console.error('Zuordnungen merken:', al.error);
    }

    // Push to everyone affected (the function decides who and sends at most once per version)
    supabaseClient.functions.invoke('notify-plan-change', { body: { week_id: weekId } })
      .then(function(r) { if (r.error) console.error('Plan-Push:', r.error); })
      .catch(function(e) { console.error('Plan-Push:', e); });

    // Besetzungsplaner: a published draft remembers its Stand (the plan itself is saved at this point, so a failure here never undoes it)
    if (imp.afterSave) {
      try { await imp.afterSave(weekId); } catch (hookErr) { console.error('Nach dem Speichern:', hookErr); }
    }

    if (imp.inboxId) await wpInboxMark(imp.inboxId, 'importiert');
    return { weekId: weekId, oldNotDeleted: oldNotDeleted };
  } catch (e) {
    if (!committed) await wpRollbackImport(insertedIds, createdWeekId, imp);
    throw e;
  }
}

// Undoes a failed save: deletes the shifts it inserted (their assignments go by cascade) and a week row
// it created. If that row can't be deleted, the next attempt reuses it (wpImport.orphanWeekId).
async function wpRollbackImport(shiftIds, createdWeekId, imp) {
  imp = imp || wpImport;
  if (shiftIds.length) {
    var d = await supabaseClient.from('plan_shifts').delete().in('id', shiftIds).select('id');
    if (d.error || !d.data || d.data.length !== shiftIds.length) {
      console.error('Rückgängig (Einsätze):', d.error || ((d.data ? d.data.length : 0) + ' von ' + shiftIds.length + ' gelöscht'));
      showToast('Rückgängig machen fehlgeschlagen: Einsätze der Woche sind evtl. doppelt. Bitte beim Admin melden.', 'danger');
    }
  }
  if (createdWeekId) {
    var w = await supabaseClient.from('plan_weeks').delete().eq('id', createdWeekId).select('id');
    if (w.error) console.error('Rückgängig (Woche):', w.error);
    if (imp) imp.orphanWeekId = (!w.error && w.data && w.data.length) ? null : createdWeekId;
  }
}

// Notification tap opens ./index.html?open=wochenplan
function handleWochenplanDeepLink() {
  var params = new URLSearchParams(location.search);
  if (params.get('open') !== 'wochenplan') return;
  history.replaceState(null, '', location.pathname);
  if (typeof currentUser === 'undefined' || !currentUser || userRole === 'Gast') return;
  wpView = 'mine';
  selectMode('wochenplan');
}
