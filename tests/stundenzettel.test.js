// Run from the repo root: node --test tests/stundenzettel.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '../js/' + f), 'utf8');
const grabFrom = src => name => { const m = src.match(new RegExp('function ' + name + '\\([\\s\\S]*?\\r?\\n}\\r?\\n')); if (!m) throw new Error(name + ' missing'); return m[0]; };
const gu = grabFrom(read('utils.js')), gs = grabFrom(read('stundenzettel.js')), gf = grabFrom(read('formulas.js'));
// the 3 h day logic (formulas.js + utils.js) is always there, as in the app
const DAY_LOGIC = ['dayPaidMins', 'dayMinOpts'].map(gf).join('\n') + ['dayShiftMins', 'sumMins'].map(gu).join('\n');
const load = (names, utilNames = []) => new Function(DAY_LOGIC + utilNames.map(gu).join('\n') + names.map(gs).join('\n') + '; return {' + names.join(',') + '};')();

const sh = (von, bis, dept, extra) => Object.assign({ von, bis, pause: '0', ort: '', al: '', dept }, extra || {});
const week = (abt, dayShifts, extra) => Object.assign({
  name: 'Erika', abt, weekStart: '2026-W44', weekLabel: 'KW 44', saved: 'T1',
  days: dayShifts.map((s, i) => ({ day: 'D' + i, date: pad2(26 + i) + '.10.2026', shifts: s })),
}, extra || {});
function pad2(n) { return String(n).padStart(2, '0'); }

test('weekPartKey: full department name, so "AL fest" and "AL frei" do not collide', () => {
  const { weekPartKey } = load(['weekPartKey']);
  assert.equal(weekPartKey('2026-W44', 'AL fest'), '2026-W44:AL fest');
  assert.notEqual(weekPartKey('2026-W44', 'AL fest'), weekPartKey('2026-W44', 'AL frei'));
});

test('removeWeekEntries: plain key and every dept part, nothing else', () => {
  const { removeWeekEntries } = load(['removeWeekEntries']);
  const all = { '2026-W44': { a: 1 }, '2026-W44:AL': { a: 2 }, '2026-W44:MA frei': { a: 3 }, '2026-W45': { a: 4 }, '2026-W4': { a: 5 } };
  const removed = removeWeekEntries(all, '2026-W44');
  assert.deepEqual(Object.keys(all).sort(), ['2026-W4', '2026-W45']);
  assert.deepEqual(removed.map(e => e.a).sort(), [1, 2, 3]);
});

test('buildWeekEntries: one dept → plain key; mixed → one part per full dept name', () => {
  const { buildWeekEntries } = load(['buildWeekEntries', 'splitWeekByDepts', 'weekPartKey', 'editorDept'], ['timeToMins']);
  const single = week('MA frei', [[sh('08:00', '12:00', 'MA frei')], [], [], [], [], [], []]);
  assert.deepEqual(Object.keys(buildWeekEntries(single)), ['2026-W44']);

  const mixed = week('AL frei', [[sh('08:00', '12:00', 'AL frei'), sh('13:00', '17:00', 'AL fest')], [sh('08:00', '16:00', 'MA frei', { pause: '30' })], [], [], [], [], []], { unsynced: true });
  const e = buildWeekEntries(mixed);
  assert.deepEqual(Object.keys(e).sort(), ['2026-W44:AL fest', '2026-W44:AL frei', '2026-W44:MA frei']);
  assert.equal(e['2026-W44:AL fest'].histKey, '2026-W44:AL fest');
  assert.equal(e['2026-W44:AL fest'].abt, 'AL fest');
  assert.equal(e['2026-W44:AL fest'].total, '4');
  assert.equal(e['2026-W44:MA frei'].total, '7.50');
  assert.equal(e['2026-W44:MA frei'].unsynced, true);
  assert.equal(e['2026-W44:MA frei'].days[0].shifts.length, 0);
});

test('mergeWeekParts: loading one dept card edits the whole week', () => {
  const { mergeWeekParts } = load(['mergeWeekParts']);
  const all = {
    '2026-W44:AL frei': week('AL frei', [[sh('08:00', '12:00', 'AL frei', { sig: 'SIG' })], [], [], [], [], [], []]),
    '2026-W44:MA frei': week('MA frei', [[sh('13:00', '17:00', undefined)], [sh('08:00', '16:00', 'MA frei')], [], [], [], [], []]),
    '2026-W45': week('MA frei', [[sh('09:00', '10:00', 'MA frei')], [], [], [], [], [], []], { weekStart: '2026-W45' }),
  };
  const w = mergeWeekParts(all, '2026-W44');
  assert.equal(w.weekStart, '2026-W44');
  assert.equal(w.days.length, 7);
  assert.deepEqual(w.days[0].shifts.map(s => [s.von, s.dept]), [['08:00', 'AL frei'], ['13:00', 'MA frei']]);
  assert.equal(w.days[0].shifts[0].sig, 'SIG');
  assert.deepEqual(w.days[1].shifts.map(s => s.von), ['08:00']);
  assert.equal(mergeWeekParts(all, '2026-W46'), null);
  // a single entry comes back unchanged (also keeps legacy day formats intact)
  assert.equal(mergeWeekParts(all, '2026-W45'), all['2026-W45']);
});

test('mergeWeekParts: a legacy plain key next to its part keys does not duplicate shifts', () => {
  const { mergeWeekParts } = load(['mergeWeekParts']);
  const all = {
    '2026-W44': week('AL frei', [[sh('08:00', '12:00', 'AL frei'), sh('13:00', '17:00', 'MA frei')], [], [], [], [], [], []]),
    '2026-W44:AL frei': week('AL frei', [[sh('08:00', '12:00', 'AL frei', { sig: 'SIG' })], [], [], [], [], [], []]),
    '2026-W44:MA frei': week('MA frei', [[sh('13:00', '17:00', 'MA frei')], [], [], [], [], [], []]),
  };
  const w = mergeWeekParts(all, '2026-W44');
  assert.deepEqual(w.days[0].shifts.map(s => [s.von, s.dept]), [['08:00', 'AL frei'], ['13:00', 'MA frei']]);
  assert.equal(w.days[0].shifts[0].sig, 'SIG', 'the copy with the signature is kept');
});

test('dropOverriddenShifts: a protocol shift replaces overlapping own shifts (any dept), others stay', () => {
  const { dropOverriddenShifts } = load(['dropOverriddenShifts'], ['timeToMins']);
  const P = { isProtocol: true };
  const out = dropOverriddenShifts([
    sh('08:15', '12:00', 'MA frei', P),
    sh('08:00', '12:00', 'MA frei'),   // overlaps → gone
    sh('11:00', '14:00', 'Lager'),     // overlaps, other dept → gone
    sh('12:00', '16:00', 'Lager'),     // touches only → stays
    sh('22:00', '02:00', 'AL frei'),   // no protocol overlap → stays
  ]);
  assert.deepEqual(out.map(s => s.von), ['08:15', '12:00', '22:00']);
  const night = dropOverriddenShifts([sh('20:00', '03:00', 'AL frei', P), sh('23:00', '01:00', 'MA frei'), sh('01:00', '02:00', 'MA frei')]);
  assert.deepEqual(night.map(s => s.von), ['20:00', '01:00'], 'over-midnight spans compare as one evening; 01:00 of the same date is the early morning');
  const own = [sh('08:00', '12:00', 'MA frei')];
  assert.equal(dropOverriddenShifts(own), own);
});

test('mergeWeekParts: equal shifts inside the dept parts both stay (mixed week must not drop a typed shift)', () => {
  const { mergeWeekParts } = load(['mergeWeekParts']);
  const all = {
    '2026-W44:MA frei': week('MA frei', [[sh('08:00', '12:00', 'MA frei', { isProtocol: true, protocolId: 'p1' }), sh('08:00', '12:00', 'MA frei')], [], [], [], [], [], []]),
    '2026-W44:Lager': week('Lager', [[], [sh('08:00', '12:00', 'Lager')], [], [], [], [], []]),
  };
  const w = mergeWeekParts(all, '2026-W44');
  assert.deepEqual(w.days[0].shifts.map(s => !!s.isProtocol), [true, false]);
  assert.equal(w.days[1].shifts.length, 1);
});

test('unsyncedWeekKeys: each waiting week once, parts collapsed to their week', () => {
  const { unsyncedWeekKeys } = load(['unsyncedWeekKeys']);
  const all = { '2026-W44:AL frei': { unsynced: true }, '2026-W44:MA frei': { unsynced: true }, '2026-W45': { unsynced: true }, '2026-W46': {} };
  assert.deepEqual(unsyncedWeekKeys(all), ['2026-W44', '2026-W45']);
  assert.deepEqual(unsyncedWeekKeys({}), []);
});

test('weekHasUnsynced / clearUnsyncedFlag', () => {
  const { weekHasUnsynced, clearUnsyncedFlag } = load(['weekHasUnsynced', 'clearUnsyncedFlag']);
  const all = { '2026-W44:AL frei': { saved: 'T1', unsynced: true }, '2026-W44:MA frei': { saved: 'T1', unsynced: true }, '2026-W45': { saved: 'T0' } };
  assert.equal(weekHasUnsynced(all, '2026-W44'), true);
  assert.equal(weekHasUnsynced(all, '2026-W45'), false);
  // an older sync finishing after a newer save must not clear the newer save's flag
  assert.equal(clearUnsyncedFlag(all, '2026-W44', 'T0'), false);
  assert.equal(weekHasUnsynced(all, '2026-W44'), true);
  assert.equal(clearUnsyncedFlag(all, '2026-W44', 'T1'), true);
  assert.equal(weekHasUnsynced(all, '2026-W44'), false);
});

test('planWeekSync: booked (eingetragen) shifts are never deleted nor re-inserted', () => {
  const { planWeekSync } = load(['planWeekSync']);
  const existing = [
    { id: 'e1', shift_date: '2026-10-26', start_time: '08:00:00', end_time: '12:00:00', status: 'eingetragen', position_role: 'MA frei', pause_mins: 0, ort: null },
    { id: 'o1', shift_date: '2026-10-27', start_time: '08:00:00', end_time: '16:00:00', status: 'offen', position_role: 'MA frei', pause_mins: 30, ort: 'Messe' },
    { id: 'o2', shift_date: '2026-10-28', start_time: '09:00:00', end_time: '13:00:00', status: 'offen', position_role: 'MA frei', pause_mins: 0, ort: null },
  ];
  const desired = [
    { shift_date: '2026-10-26', start_time: '08:00', end_time: '12:00', position_role: 'MA frei', pause_mins: 0, ort: null, status: 'offen' }, // booked → skip
    { shift_date: '2026-10-27', start_time: '08:00', end_time: '16:00', position_role: 'MA frei', pause_mins: 30, ort: 'Messe', status: 'offen' }, // unchanged → keep
    { shift_date: '2026-10-28', start_time: '09:00', end_time: '14:00', position_role: 'MA frei', pause_mins: 0, ort: null, status: 'offen' }, // changed
  ];
  const p = planWeekSync(existing, desired);
  assert.deepEqual(p.deleteIds, ['o2']);
  assert.deepEqual(p.insert, [desired[2]]);
});

test('planWeekSync: a booked shift removed locally stays; duplicates are matched one-to-one', () => {
  const { planWeekSync } = load(['planWeekSync']);
  const existing = [
    { id: 'e1', shift_date: '2026-10-26', start_time: '08:00:00', end_time: '12:00:00', status: 'eingetragen', position_role: 'MA frei' },
    { id: 'o1', shift_date: '2026-10-27', start_time: '08:00:00', end_time: '12:00:00', status: 'offen', position_role: 'MA frei', pause_mins: 0, ort: null },
  ];
  const d = { shift_date: '2026-10-27', start_time: '08:00', end_time: '12:00', position_role: 'MA frei', pause_mins: 0, ort: null };
  const p = planWeekSync(existing, [d, Object.assign({}, d)]);
  assert.deepEqual(p.deleteIds, []);
  assert.equal(p.insert.length, 1);
  assert.deepEqual(planWeekSync([], []), { deleteIds: [], insert: [] });
});

test('shiftWeekVal: ISO weeks across year boundaries', () => {
  const { shiftWeekVal } = load(['shiftWeekVal'], ['pad', 'getMondayFromWeekVal']);
  assert.equal(shiftWeekVal('2026-W44', 1), '2026-W45');
  assert.equal(shiftWeekVal('2026-W44', -1), '2026-W43');
  assert.equal(shiftWeekVal('2026-W53', 1), '2027-W01');
  assert.equal(shiftWeekVal('2027-W01', -1), '2026-W53');
  assert.equal(shiftWeekVal('2025-W01', -1), '2024-W52');
  assert.equal(shiftWeekVal('2026-W01', 0), '2026-W01');
});

test('dayStatus: empty / partial / done / signed', () => {
  const { dayStatus } = load(['dayStatus']);
  assert.equal(dayStatus([{ von: '', bis: '' }], 0), 'empty');
  assert.equal(dayStatus([], 0), 'empty');
  assert.equal(dayStatus([{ von: '08:00', bis: '' }], 0), 'partial');
  assert.equal(dayStatus([{ von: '08:00', bis: '16:00' }, { von: '17:00', bis: '' }], 0), 'partial');
  assert.equal(dayStatus([{ von: '08:00', bis: '16:00' }], 0), 'done');
  assert.equal(dayStatus([{ von: '08:00', bis: '16:00' }], 1), 'signed');
});

test('shiftSummaryLine: net hours (minimum 3 h, over midnight) and pause', () => {
  const { shiftSummaryLine } = load(['shiftSummaryLine'], ['timeToMins']);
  assert.equal(shiftSummaryLine('16:00', '23:30', 0), '7,5 h netto');
  assert.equal(shiftSummaryLine('08:00', '17:00', 30), '8,5 h netto · 30 min Pause');
  assert.equal(shiftSummaryLine('22:00', '02:00', 0), '4 h netto');
  assert.equal(shiftSummaryLine('08:00', '09:00', 0), '3 h netto');
  assert.equal(shiftSummaryLine('08:00', '', 0), '');
  assert.equal(shiftSummaryLine('', '16:00', 0), '');
});

test('openStundenWeekPicker: no invisible keyboard where type=week is unsupported (iPhone Safari)', () => {
  const calls = [];
  const input = type => ({ type, showPicker() { calls.push('picker'); }, focus() { calls.push('focus'); } });
  global.document = { getElementById: () => input('text') };
  const { openStundenWeekPicker } = load(['openStundenWeekPicker']);
  openStundenWeekPicker();
  assert.deepEqual(calls, []);
  global.document = { getElementById: () => input('week') };
  openStundenWeekPicker();
  assert.deepEqual(calls, ['picker']);
  delete global.document;
});

test('login refreshes the Stundenzettel name label (shared device: no stale name)', () => {
  const auth = fs.readFileSync(path.join(__dirname, '../js/auth.js'), 'utf8');
  assert.match(auth, /snInput\.value = user\.full_name;[\s\S]{0,200}syncStundenName\(\)/);
});

// Bug round 2026-10-30
test('weekToEditorState: a stored Mo–Mi week fills the editor (buildDays must not start empty)', () => {
  const { weekToEditorState } = load(['weekToEditorState', 'keptPause', 'editorDept', 'ownIsMinor'], ['timeToMins', 'autoPause']);
  const w = week('MA frei', [[sh('08:00', '16:00', 'MA frei', { sig: 'SIG', ort: 'Halle' })], [sh('09:00', '17:00', 'MA frei')], [sh('10:00', '14:00', undefined), sh('15:00', '18:00', 'AL frei', { isProtocol: true, protocolId: 'p1' })], [], [], [], []]);
  const st = weekToEditorState(w, 'MA frei');
  assert.equal(st.shiftCounts[0], 1);
  assert.equal(st.shiftCounts[2], 2);
  assert.equal(st.shiftValues[0][0].von, '08:00');
  assert.equal(st.shiftValues[0][0].ort, 'Halle');
  assert.equal(st.shiftSigData['0-0'], 'SIG');
  assert.equal(st.shiftValues[2][0].dept, 'MA frei');
  assert.equal(st.shiftValues[2][1].isProtocol, true);
  assert.equal(st.shiftValues[2][1].protocolId, 'p1');
  assert.deepEqual(st.shiftValues[3], []);
});

test('weekSnapshot: only real input changes it (pause is derived)', () => {
  const { weekSnapshot } = load(['weekSnapshot']);
  const a = [[{ von: '08:00', bis: '12:00', ort: '', al: '', dept: 'MA', sig: null, pause: '0' }], [{ von: '', bis: '', ort: '', al: '', dept: 'MA', sig: null, pause: '0' }]];
  const b = JSON.parse(JSON.stringify(a)); b[0][0].pause = '30';
  assert.equal(weekSnapshot(a), weekSnapshot(b));
  const c = JSON.parse(JSON.stringify(a)); c[1][0].von = '09:00';
  assert.notEqual(weekSnapshot(a), weekSnapshot(c));
  const d = JSON.parse(JSON.stringify(a)); d[0][0].sig = 'data:x';
  assert.notEqual(weekSnapshot(a), weekSnapshot(d));
});

test('splitLegacyStore: legacy weeks go only to the user whose name they carry', () => {
  const { splitLegacyStore } = load(['splitLegacyStore', 'szNameMatches']);
  const legacy = { '2026-W44': { name: 'Erika Muster' }, '2026-W43': { name: ' erika muster ' }, '2026-W42:AL': { name: 'Hans' }, '2026-W41': {} };
  const r = splitLegacyStore(legacy, 'Erika Muster');
  assert.deepEqual(Object.keys(r.mine).sort(), ['2026-W43', '2026-W44']);
  assert.deepEqual(Object.keys(r.rest).sort(), ['2026-W41', '2026-W42:AL']);
  assert.deepEqual(Object.keys(splitLegacyStore(legacy, '').mine), []);
});

test('splitLegacyStore: tolerant names – a shortened or reordered name still belongs to the user', () => {
  const { splitLegacyStore } = load(['splitLegacyStore', 'szNameMatches']);
  const legacy = { a: { name: 'Max' }, b: { name: 'Mustermann Max' }, c: { name: 'max müstermann' }, d: { name: 'Moritz' }, e: { name: 'Max Muster-Frau' } };
  const r = splitLegacyStore(legacy, 'Max Müstermann');
  assert.deepEqual(Object.keys(r.mine).sort(), ['a', 'b', 'c']);
  assert.deepEqual(Object.keys(r.rest).sort(), ['d', 'e']);
});

test('legacySummary: names and unsent count of weeks left in the old shared store', () => {
  const { legacySummary } = load(['legacySummary']);
  assert.equal(legacySummary(null), null);
  assert.equal(legacySummary({}), null);
  const s = legacySummary({ w1: { name: 'Moritz', unsynced: true }, w2: { name: 'Moritz' }, w3: { name: 'Hans', unsynced: true }, w4: {} });
  assert.deepEqual(s, { count: 4, unsent: 2, names: ['Hans', 'Moritz'] });
});

test('runSerial: syncs of one week run one after the other, other weeks are independent', async () => {
  const { runSerial, serialBusy } = load(['runSerial', 'serialBusy']);
  const chains = {}, log = [];
  const slow = (name, ms) => () => new Promise(r => { log.push('start ' + name); setTimeout(() => { log.push('end ' + name); r(); }, ms); });
  const p1 = runSerial(chains, 'W1', slow('a', 30));
  const p2 = runSerial(chains, 'W1', slow('b', 1));
  assert.equal(serialBusy(chains, 'W1'), true);
  assert.equal(serialBusy(chains, 'W2'), false);
  await Promise.all([p1, p2]);
  assert.deepEqual(log, ['start a', 'end a', 'start b', 'end b']);
  assert.equal(serialBusy(chains, 'W1'), false);
  await runSerial(chains, 'W1', () => Promise.reject(new Error('x'))).catch(() => {});
  await runSerial(chains, 'W1', slow('c', 1));
  assert.equal(log[log.length - 1], 'end c');
});

test('planWeekDelete: only open manual rows of the card, never booked ones', () => {
  const { planWeekDelete } = load(['planWeekDelete', 'editorDept']);
  const ex = [
    { id: 1, status: 'offen', position_role: 'MA frei' }, { id: 2, status: 'eingetragen', position_role: 'MA frei' },
    { id: 3, status: 'offen', position_role: 'AL frei' }, { id: 4, status: 'offen', position_role: null },
  ];
  assert.deepEqual(planWeekDelete(ex, 'MA frei'), [1]);
  assert.deepEqual(planWeekDelete(ex, null), [1, 3, 4]);
});

test('dropSyncedWeeks: empty server → synced weeks go, unsynced weeks stay', () => {
  const { dropSyncedWeeks, weekHasUnsynced } = load(['dropSyncedWeeks', 'weekHasUnsynced']);
  const all = { '2026-W44': { a: 1 }, '2026-W43:AL': { a: 2 }, '2026-W43:MA': { a: 3, unsynced: true }, '2026-W42': { a: 4, unsynced: true } };
  const removed = dropSyncedWeeks(all);
  assert.equal(removed, true);
  assert.deepEqual(Object.keys(all).sort(), ['2026-W42', '2026-W43:AL', '2026-W43:MA']);
  assert.equal(dropSyncedWeeks({ '2026-W42': { unsynced: true } }), false);
});

test('mergeUnseenShifts: server shifts the user never saw are added, typed entries kept, nothing duplicated', () => {
  const { mergeUnseenShifts } = load(['mergeUnseenShifts', 'editorDept']);
  const empty = () => sh('', '', 'MA frei');
  const local = week('MA frei', [[empty()], [empty()], [sh('08:00', '12:00', 'MA frei', { sig: 'S' })], [], [], [], []]);
  const server = week('MA frei', [[sh('08:00', '16:00', 'MA frei')], [sh('09:00', '10:00', 'MA frei', { isProtocol: true })], [sh('08:00', '12:00', 'MA frei')], [], [], [], []]);
  const r = mergeUnseenShifts(local, server);
  assert.equal(r.added, 2);
  assert.deepEqual(r.week.days[0].shifts.map(s => s.von), ['08:00']);
  assert.equal(r.week.days[1].shifts[0].isProtocol, true);
  assert.equal(r.week.days[2].shifts.length, 1);
  assert.equal(r.week.days[2].shifts[0].sig, 'S');
  assert.equal(mergeUnseenShifts(local, null).added, 0);
  assert.equal(mergeUnseenShifts(r.week, server).added, 0);
});

test('weekIsBlind: a local save made without having seen the server', () => {
  const { weekIsBlind } = load(['weekIsBlind']);
  assert.equal(weekIsBlind({ '2026-W44:AL': { unsynced: true, blind: true } }, '2026-W44'), true);
  assert.equal(weekIsBlind({ '2026-W44': { unsynced: true } }, '2026-W44'), false);
  assert.equal(weekIsBlind({ '2026-W45': { blind: true } }, '2026-W44'), false);
});

test('weekToEditorState: shifts of a mixed-dept week come back sorted by start time, signatures follow', () => {
  const { weekToEditorState, mergeWeekParts, buildWeekEntries } = load(['weekToEditorState', 'keptPause', 'editorDept', 'ownIsMinor', 'mergeWeekParts', 'buildWeekEntries', 'splitWeekByDepts', 'weekPartKey'], ['timeToMins', 'autoPause']);
  const w = week('AL frei', [[sh('12:00', '18:00', 'AL frei', { sig: 'S-AL' }), sh('07:00', '10:00', 'Lager')], [], [], [], [], [], []]);
  const st = weekToEditorState(mergeWeekParts(buildWeekEntries(w), '2026-W44'), 'MA frei');
  assert.deepEqual(st.shiftValues[0].map(s => [s.von, s.dept]), [['07:00', 'Lager'], ['12:00', 'AL frei']]);
  assert.deepEqual(st.shiftSigData, { '0-1': 'S-AL' });
});

test('shiftSyncRole: own shifts get the user\'s employment type; legacy and plain departments handled', () => {
  const { shiftSyncRole } = load(['shiftSyncRole']);
  global.positionKey = (f, t) => ['MA', 'AL', 'Fahrer'].includes(f) ? f + ' ' + (t || 'Minijob') : f;
  global.splitPosition = k => { const [f, r] = String(k || '').split(' '); return { func: ['MA', 'AL', 'Fahrer'].includes(f) ? f : String(k || ''), type: null, legacy: r || false }; };
  assert.equal(shiftSyncRole('MA', 'Midijob'), 'MA Midijob');
  assert.equal(shiftSyncRole('MA frei', 'Rechnung'), 'MA Rechnung');
  assert.equal(shiftSyncRole('AL', undefined), 'AL Minijob');
  assert.equal(shiftSyncRole('Lager', 'Fest'), 'Lager');
  delete global.positionKey; delete global.splitPosition;
});

test('weekToEditorState: old "MA frei" and new "AL Rechnung" show as function only (type comes from the person)', () => {
  const vm = require('vm'), c = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/formulas.js'), 'utf8'), c);
  global.splitPosition = c.splitPosition;
  const { weekToEditorState } = load(['weekToEditorState', 'keptPause', 'editorDept', 'ownIsMinor'], ['timeToMins', 'autoPause']);
  const st = weekToEditorState(week('MA frei', [[sh('08:00', '12:00', 'MA frei'), sh('13:00', '17:00', 'AL Rechnung'), sh('18:00', '20:00', 'Lager')], [], [], [], [], [], []]), 'MA');
  assert.deepEqual(st.shiftValues[0].map(s => s.dept), ['MA', 'AL', 'Lager']);
  delete global.splitPosition;
});

test('mergeUnseenShifts: a local "MA" shift and the same server shift as "MA Minijob"/"MA frei" are one shift (C1)', () => {
  const vm = require('vm'), c = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/formulas.js'), 'utf8'), c);
  global.splitPosition = c.splitPosition;
  const { mergeUnseenShifts } = load(['mergeUnseenShifts', 'editorDept']);
  const local = week('MA', [[sh('08:00', '16:00', 'MA')], [sh('09:00', '12:00', 'MA')], [], [], [], [], []]);
  assert.equal(mergeUnseenShifts(local, week('MA Minijob', [[sh('08:00', '16:00', 'MA Minijob')], [], [], [], [], [], []])).added, 0);
  assert.equal(mergeUnseenShifts(local, week('MA frei', [[sh('08:00', '16:00', 'MA frei')], [], [], [], [], [], []])).added, 0);
  assert.equal(mergeUnseenShifts(local, week('AL Minijob', [[sh('08:00', '16:00', 'AL Minijob')], [], [], [], [], [], []])).added, 1);
  delete global.splitPosition;
});

test('splitWeekByDepts / planWeekDelete group by function: "MA", "MA frei", "MA Minijob" are one department', () => {
  const vm = require('vm'), c = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/formulas.js'), 'utf8'), c);
  global.splitPosition = c.splitPosition;
  const { splitWeekByDepts, planWeekDelete } = load(['splitWeekByDepts', 'planWeekDelete', 'editorDept'], ['timeToMins']);
  const w = week('MA', [[sh('08:00', '12:00', 'MA'), sh('13:00', '17:00', 'MA Minijob')], [sh('08:00', '12:00', 'MA frei')], [sh('08:00', '12:00', 'AL Minijob')], [], [], [], []]);
  const pages = splitWeekByDepts(w);
  assert.deepEqual(pages.map(p => p.abt), ['MA', 'AL']);
  assert.equal(pages[0].total, '12');
  const rows = [{ id: 'a', status: 'offen', position_role: 'MA Minijob' }, { id: 'b', status: 'offen', position_role: 'MA frei' }, { id: 'c', status: 'offen', position_role: 'AL Minijob' }];
  assert.deepEqual(planWeekDelete(rows, 'MA'), ['a', 'b']);
  delete global.splitPosition;
});

test('weekEarningsTotal: one amount for the whole week (sum of the department parts)', () => {
  const { weekEarningsTotal } = load(['weekEarningsTotal']);
  global.getDeptWage = d => ({ MA: 15, AL: 20 })[d] || 0;
  assert.equal(weekEarningsTotal([{ abt: 'MA', total: '4' }, { abt: 'AL', total: '2.5' }, { abt: 'Lager', total: '3' }]), 110);
  assert.equal(weekEarningsTotal([{ abt: 'Lager', total: '3' }]), 0);
  delete global.getDeptWage;
});

test('weekBillingSplit: pay per billing month, split day by day at the cutoff like the hours', () => {
  global.MONTHS_DE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  global.pad = n => String(n).padStart(2, '0');
  global.billingCutoff = 20;
  const days = [];
  global.getDeptWage = (d, day) => { days.push(day); return ({ MA: 15, AL: 20 })[d] || 0; };
  const { weekBillingSplit } = load(['weekBillingSplit', 'editorDept'], ['getBillingKeyForDate', 'parseDayDate', 'shiftNetHours', 'timeToMins', 'getMonthKeyFromWeek', 'localDateStr']);
  // Mon 19.10. (October period) + Tue 20.10. (November period, cutoff 20)
  const w = { weekStart: '2026-W43', abt: 'MA', days: [
    { day: 'Montag', date: '19.10.2026', shifts: [sh('08:00', '12:00', 'MA')] },
    { day: 'Dienstag', date: '20.10.2026', shifts: [sh('08:00', '10:00', 'AL'), sh('12:00', '16:00', 'MA')] }] };
  const p = JSON.parse(JSON.stringify(weekBillingSplit(w)));
  assert.equal(p['2026-10'].hours, 4);
  assert.equal(p['2026-10'].eur, 60);
  assert.equal(p['2026-11'].hours, 7, 'AL 2 h counts as the 3 h minimum');
  assert.equal(p['2026-11'].eur, 3 * 20 + 4 * 15);
  assert.deepEqual(days, ['2026-10-19', '2026-10-20', '2026-10-20'], 'the wage of each work day (Stufe from 2027)');
  ['MONTHS_DE', 'pad', 'billingCutoff', 'getDeptWage'].forEach(k => delete global[k]);
});

test('serverShiftPause: the stored pause wins (also 0), automatic pause only when none is stored', () => {
  const f = new Function(gu('timeToMins') + gu('autoPause') + gs('serverShiftPause') + gs('ownIsMinor') + '; return serverShiftPause;')();
  assert.equal(f({ start_time: '16:00:00', end_time: '23:00:00', pause_mins: 0 }), '0');   // AL wrote no pause in the protocol
  assert.equal(f({ start_time: '08:00:00', end_time: '12:00:00', pause_mins: 15 }), '15');
  assert.equal(f({ start_time: '16:00:00', end_time: '23:00:00', pause_mins: null }), '30');
  assert.equal(f({ start_time: '20:00:00', end_time: '06:00:00' }), '45');                 // over midnight, 10 h
  assert.equal(f({ start_time: null, end_time: null }), '0');
});

test('szFutureDayIdx: own shifts after today are refused, today (also later today) and protocol shifts are fine', () => {
  const f = new Function(gs('szFutureDayIdx') + '; return szFutureDayIdx;')();
  const mon = new Date(2026, 10, 16), now = new Date(2026, 10, 20, 16, 0); // Fri 20.11. 16:00
  const days = Array.from({ length: 7 }, () => ({ shifts: [{ von: '', bis: '' }] }));
  days[3].shifts = [{ von: '08:00', bis: '16:00' }]; // Thu yesterday
  days[4].shifts = [{ von: '08:00', bis: '16:00' }, { von: '18:00', bis: '22:00' }]; // Fri today, also later
  days[5].shifts = [{ von: '23:00', bis: '07:30' }]; // Sat tomorrow
  assert.deepEqual(f(mon, days, now), [5]);
  assert.deepEqual(f(new Date(2026, 11, 7), days, now), [3, 4, 5]); // a December week
  days[5].shifts = [{ von: '23:00', bis: '07:30', isProtocol: true }];
  assert.deepEqual(f(mon, days, now), []);
});

test('weekToEditorState: a synced day with no shifts still has one (empty) shift, so its break is calculated', () => {
  const { weekToEditorState } = load(['weekToEditorState', 'keptPause', 'editorDept', 'ownIsMinor'], ['timeToMins', 'autoPause']);
  const st = weekToEditorState({ days: [{ shifts: [] }, { shifts: [{ von: '08:00', bis: '16:30' }] }] }, 'MA');
  assert.equal(st.shiftCounts[0], 1);
  assert.equal(st.shiftCounts[1], 1);
});

test('3 h day logic in the Stundenzettel: badges and week total share one minimum per day', () => {
  const { shiftSummaryLine } = load(['shiftSummaryLine'], ['timeToMins']);
  const day = new Function(DAY_LOGIC + '; return dayShiftMins;')();
  const paid = day([{ von: '08:00', bis: '09:00', pause: 0 }, { von: '09:30', bis: '10:30', pause: '0' }, { von: '', bis: '' }]);
  assert.deepEqual(paid, [120, 60, 0]);
  assert.equal(shiftSummaryLine('08:00', '09:00', 0, paid[0]), '2 h netto');
  assert.equal(shiftSummaryLine('09:30', '10:30', 0, paid[1]), '1 h netto');
  assert.deepEqual(day([{ von: '08:00', bis: '09:00' }, { von: '12:00', bis: '13:00' }]), [180, 180]); // long break
  const { splitWeekByDepts } = load(['splitWeekByDepts', 'editorDept'], ['timeToMins']);
  const parts = splitWeekByDepts(week('MA', [[sh('08:00', '09:00', 'MA'), sh('09:30', '10:30', 'MA'), sh('14:00', '20:00', 'AL')]]));
  assert.deepEqual(parts.map(p => [p.abt, p.total]), [['MA', '3'], ['AL', '6']]);
});

test('pdfPageRate: from 2027 the level rate also applies to weeks saved from the editor (dates only as dd.mm.yyyy)', () => {
  const f = new Function('window', read('formulas.js') + ['pad', 'localDateStr', 'parseDayDate', 'dayShiftMins', 'sumMins'].map(gu).join('\n') +
    ['editorDept', 'shiftSyncRole', 'pdfPageRate'].map(gs).join('\n') + '; return pdfPageRate;');
  const pdfPageRate = f({ _pdfRateUser: { id: 'u1', employment_type: 'Minijob', hourly_rate_conni: 13, pay_levels: [{ from: '2027-01-01', level: 'Hand' }] } });
  const days = [{ day: 'Montag', date: '04.01.2027', shifts: [] }, { day: 'Dienstag', date: '05.01.2027', shifts: [] }];
  assert.equal(pdfPageRate({ abt: 'MA', days }), 17); // level Hand, not the old general Lohn 13
  assert.equal(pdfPageRate({ abt: 'MA', days: [{ isoDate: '2027-01-05' }] }), 17);
  assert.equal(pdfPageRate({ abt: 'MA', days: [{ day: 'Montag', date: '28.12.2026' }] }), 13); // before 2027: general Lohn
  // Audit round 3: KW 53 2026 (28.12.–03.01.) – the level applies per day, not by the week's last day
  const s8 = [{ von: '08:00', bis: '16:00', pause: '0' }];
  assert.equal(pdfPageRate({ abt: 'MA', days: [{ isoDate: '2026-12-28', shifts: s8 }, { isoDate: '2027-01-03', shifts: [] }] }), 13);
  assert.equal(pdfPageRate({ abt: 'MA', days: [{ isoDate: '2026-12-31', shifts: s8 }, { isoDate: '2027-01-02', shifts: s8 }] }), 15); // (8·13 + 8·17) / 16
  assert.equal(pdfPageRate({ abt: 'MA', days: [{ isoDate: '2027-01-04', shifts: s8 }, { day: 'Dienstag', date: '05.01.2027', shifts: s8 }] }), 17);
});

// Audit round 3: an office pause correction on an 'offen' shift survives opening and saving the week
test('keptPause / weekToEditorState: stored pause stays while the times are unchanged, new times get the automatic pause', () => {
  const { weekToEditorState, keptPause } = load(['weekToEditorState', 'keptPause', 'editorDept', 'ownIsMinor'], ['timeToMins', 'autoPause']);
  const st = weekToEditorState(week('MA', [[sh('08:00', '17:00', 'MA', { pause: '15' })], [sh('08:00', '17:00', 'MA', { pause: undefined })], [], [], [], [], []]), 'MA');
  assert.equal(st.shiftValues[0][0].pause, '15');  // office set 15 min on a 9 h shift
  assert.equal(st.shiftValues[1][0].pause, '30');  // nothing stored → automatic
  const stored = st.shiftValues[0][0];
  assert.equal(keptPause(stored, '08:00', '17:00', 540), 15);
  assert.equal(keptPause(stored, '08:00', '18:00', 600), 45);  // user changed Bis → recalculated
  assert.equal(keptPause(undefined, '08:00', '17:00', 540), 30);
  assert.equal(keptPause({ von: '08:00', bis: '17:00', pause: 'x' }, '08:00', '17:00', 540), 30);
});
