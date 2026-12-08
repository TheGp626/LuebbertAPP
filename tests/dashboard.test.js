// Run from the repo root: node --test tests/dashboard.test.js
// Loads formulas.js, utils.js, protokoll.js and dashboard.js into one sandbox (as in index.html).
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const fs = require('fs');
const path = require('path');

let ctx;
beforeEach(() => {
  ctx = vm.createContext({
    console: { log() {}, warn() {}, error() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: { getElementById: () => null, querySelector: () => null, addEventListener() {} },
    navigator: { onLine: true },
    setTimeout: () => 0,
  });
  ctx.window = ctx;
  for (const f of ['formulas.js', 'utils.js', 'protokoll.js', 'dashboard.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', f), 'utf8'), ctx, { filename: f });
  }
});
const run = code => vm.runInContext(code, ctx);
const plain = v => JSON.parse(JSON.stringify(v));

// Finding 8: effective personnel rate like the app
test('dashShiftCosts uses the employee rate (role_rates / hourly_rate_internal)', () => {
  run(`appUsers = [
    { id: 'u1', role_rates: [{ role: 'MA frei', rate_internal: '19' }] },
    { id: 'u2', hourly_rate_internal: 24 }
  ]`);
  const f = run('dashShiftCosts');
  const s1 = { user_id: 'u1', position_role: 'MA frei', start_time: '08:00:00', end_time: '16:00:00', pause_mins: 0 };
  assert.equal(plain(f('2026-10-28', false, s1))[0].rate, 19);
  const s2 = Object.assign({}, s1, { user_id: 'u2' });
  assert.equal(plain(f('2026-10-28', false, s2))[0].rate, 24);
  const s3 = Object.assign({}, s1, { user_id: null, temp_worker_name: 'X' });
  assert.equal(plain(f('2026-10-28', false, s3))[0].rate, 21.5);
  assert.deepEqual(plain(f('2026-10-28', false, { position_role: 'MA frei', start_time: null })), []);
});

test('calcDashProtTotal matches the app formula (date-dependent transport, holiday, minimum hours)', () => {
  const f = run('calcDashProtTotal');
  // Bischoff on a Sunday costs 837.50; Zenjob 2h on a holiday → 4h minimum × 35.92
  const total = f('2026-11-01', true, [{ type: 'Bischoff' }], [
    { position_role: 'Zenjob', start_time: '10:00', end_time: '12:00', pause_mins: 0 },
  ]);
  assert.equal(total.toFixed(2), '981.18');
});

test('calcDashProtTotal: driver hours count like in the form; old rows without hours do not', () => {
  run("appUsers = [{ id: 'd1', role_rates: [{ role: 'Fahrer frei', rate_internal: '28' }] }]");
  const f = run('calcDashProtTotal');
  const transports = [{ type: 'Sprinter', hours: 5, driverUserId: 'd1', driver: 'Tom' }, { type: 'PKW', hours: null, driver: 'Zoe' }];
  const shifts = [{ position_role: 'MA frei', start_time: '08:00', end_time: '16:00', pause_mins: 0 }];
  const dash = f('2026-10-28', false, transports, shifts);
  assert.equal(dash, 40 + 20 + 5 * 28 + 8 * 21.5);
  const form = run('protCostLines')({ transports, personnel: [{ pos: 'MA', isTemp: true, name: 'X', start: '08:00', end: '16:00', pause: '0' }] }, '2026-10-28', false);
  assert.equal(dash, Math.round(form.total * 100) / 100);
  assert.equal(f('2026-10-28', false, [{ type: 'PKW', driver: 'Zoe' }], []), 20);
});

// Finding 10: AL/PL names typed in the edit modal
test('dashResolvePerson', () => {
  const f = run('dashResolvePerson');
  const users = [{ id: 'a', full_name: 'Anna Alt' }, { id: 'b', full_name: 'Bert' }, { id: 'c', full_name: 'Bert' }];
  assert.deepEqual(plain(f('Anna Alt', 'Anna Alt', 'a', users)), { id: 'a', fallback: 'Anna Alt' });  // unchanged
  assert.deepEqual(plain(f('anna alt ', 'Bert', 'b', users)), { id: 'a', fallback: 'anna alt' });      // exact match
  assert.deepEqual(plain(f('Bert', 'Anna Alt', 'a', users)), { id: null, fallback: 'Bert' });         // ambiguous
  assert.deepEqual(plain(f('Neu', 'Anna Alt', 'a', users)), { id: null, fallback: 'Neu' });           // unknown
  assert.deepEqual(plain(f('', 'Anna Alt', 'a', users)), { id: null, fallback: null });               // cleared
  assert.deepEqual(plain(f('Anna Alt', 'Anna Alt', 'a', [])), { id: 'a', fallback: 'Anna Alt' });     // list not loaded
});

// Finding 7: dashboard PDF reuses the app builder
test('dashProtToEntry maps the dashboard row to the archive shape', () => {
  const e = plain(run('dashProtToEntry')({
    id: 'P1', date: '2026-10-28', action: 'Aufbau', is_holiday: true, total_cost: 10,
    projects: { name: 'Gala', location: null }, al_id: 'a', al: { full_name: 'Anna' },
    shifts: [{ id: 's', user_id: 'u1', position_role: 'MA fest', start_time: '08:00:00', end_time: '16:00:00', pause_mins: 0, app_users: { full_name: 'Max' } }],
    protocol_equipments: [{ category_id: 'stoffe', status: 'okay' }],
  }, 'data:image/png;base64,xx'));
  assert.equal(e.holiday, true);
  assert.equal(e.location, '—');
  assert.equal(e.signature, 'data:image/png;base64,xx');
  assert.equal(e.personnel[0].pos, 'MA');
  assert.equal(e.personnel[0].fest, true);
  assert.equal(e.alId, 'a');
});

test('dashMonthStats: protocols and costs of the calendar month of `now`', () => {
  const r = plain(ctx.dashMonthStats([{ date: '2026-10-03', total_cost: 100 }, { date: '2026-10-29', total_cost: 50.5 }, { date: '2026-09-30', total_cost: 9 }, { date: '2025-10-15', total_cost: 7 }], new Date(2026, 9, 29)));
  assert.deepEqual(r, { count: 2, cost: 150.5 });
  assert.deepEqual(plain(ctx.dashMonthStats([], new Date(2026, 9, 29))), { count: 0, cost: 0 });
  assert.deepEqual(plain(ctx.dashMonthStats([{ date: '2026-10-01', total_cost: null }], new Date(2026, 9, 1))), { count: 1, cost: 0 });
});

test('dashWorkerList: people with new hours first, then by name; search by name', () => {
  const w = [{ id: 'a', full_name: 'Zoe', role: 'MA' }, { id: 'b', full_name: 'Anna', role: 'AL' }, { id: 'c', full_name: 'Ben', role: 'MA' }, { id: 'd', full_name: null, role: 'MA' }];
  const all = plain(ctx.dashWorkerList(w, { c: 2 }, ''));
  assert.deepEqual(all.map(x => x.id), ['c', 'b', 'd', 'a']); // 'Unbekannt' sorts by its displayed name
  assert.deepEqual(all.map(x => x.pending), [2, 0, 0, 0]);
  assert.equal(all[2].name, 'Unbekannt');
  assert.deepEqual(plain(ctx.dashWorkerList(w, {}, 'AN')).map(x => x.id), ['b']);
  assert.deepEqual(plain(ctx.dashWorkerList(w, {}, '  ')).length, 4);
});

test('incomeLimitShare: share of the income limit, null without pay or limit', () => {
  assert.deepEqual(plain(ctx.incomeLimitShare(390, 520)), { pct: 75, over: false });
  assert.deepEqual(plain(ctx.incomeLimitShare(600, 520)), { pct: 115, over: true });
  assert.deepEqual(plain(ctx.incomeLimitShare(520, 520)), { pct: 100, over: false });
  assert.deepEqual(plain(ctx.incomeLimitShare(0, 520)), { pct: 0, over: false });
  assert.equal(ctx.incomeLimitShare(null, 520), null);
  assert.equal(ctx.incomeLimitShare(100, null), null);
  assert.equal(ctx.incomeLimitShare(100, 0), null);
  assert.equal(ctx.incomeLimitShare(null, null), null); // AL/PL: no private row
});

test('loadDashboardWorkers keeps the selected employee (the list rebuild must not drop the selection)', async () => {
  const sel = {
    _v: 'w1', options: [],
    get value() { return this._v; },
    set value(v) { this._v = this.options.some(o => o.value === v) ? v : ''; },
    set innerHTML(h) { this.options = []; this._v = ''; },
    appendChild(o) { this.options.push(o); }
  };
  ctx.document.getElementById = id => (id === 'dash-worker-select' ? sel : null);
  ctx.document.createElement = () => ({});
  ctx.supabaseClient = { from: t => ({
    select() { return this; },
    eq() { return t === 'app_users' ? this : Promise.resolve({ data: [{ user_id: 'w1' }], error: null }); },
    order() { return Promise.resolve({ data: [{ id: 'w1', full_name: 'A' }, { id: 'w2', full_name: 'B' }], error: null }); }
  }) };
  await ctx.loadDashboardWorkers();
  assert.equal(sel.value, 'w1');
});

test('recalcAllProtocolCosts: a second tap while it runs does nothing', async () => {
  let updates = 0;
  const b = { update() { updates++; return b; }, eq() { return b; }, select() { return Promise.resolve({ data: [{ id: 'p1' }], error: null }); } };
  ctx.supabaseClient = { from: () => b };
  ctx.showToast = () => {};
  run('appUsers = [{ id: "x" }]; dashboardProtocols = [{ id: "p1", date: "2026-10-28", shifts: [], protocol_transports: [] }]');
  await Promise.all([run('recalcAllProtocolCosts()'), run('recalcAllProtocolCosts()')]);
  assert.equal(updates, 1);
  await run('recalcAllProtocolCosts()');
  assert.equal(updates, 2, 'runs again once the first run is done');
});

// Protokoll bearbeiten: shifts are edited in place
const OLD_SHIFTS = [
  { id: 's1', user_id: 'u1', temp_worker_name: null, position_role: 'AL fest', start_time: '08:00:00', end_time: '16:00:00', pause_mins: 30, status: 'verbucht' },
  { id: 's2', user_id: null, temp_worker_name: 'Zora', position_role: 'Zenjob', start_time: '09:00:00', end_time: '15:00:00', pause_mins: 0, status: 'offen' },
  { id: 's3', user_id: 'u2', temp_worker_name: null, position_role: 'MA', start_time: '10:00:00', end_time: '14:00:00', pause_mins: 0, status: 'verbucht' },
];
const USERS = [{ id: 'u1', full_name: 'Anna Alt', is_fest: true }, { id: 'u2', full_name: 'Max Muster', is_fest: false }, { id: 'u3', full_name: 'Nora Neu', is_fest: true }];
const rowsOf = () => plain(run('(' + JSON.stringify(OLD_SHIFTS) + ').map(dashShiftToRow)'));

test('dashShiftToRow: stored shift becomes an editor row (base position, fest kept, HH:MM)', () => {
  run('appUsers = ' + JSON.stringify(USERS));
  const r = rowsOf();
  assert.deepEqual(r[0], { id: 's1', userId: 'u1', name: 'Anna Alt', pos: 'AL', fest: true, type: null, legacy: 'fest', start: '08:00', end: '16:00', pause: 30 });
  assert.deepEqual([r[1].userId, r[1].name, r[1].pos], ['', 'Zora', 'Zenjob']);
});

function changes(mutate, users) {
  const rows = rowsOf();
  mutate(rows);
  ctx.__rows = rows; ctx.__old = OLD_SHIFTS; ctx.__users = users || USERS;
  return plain(run('dashShiftChanges(__old, __rows, __users)'));
}

test('dashShiftChanges: nothing edited → nothing to write (status and ids survive)', () => {
  assert.deepEqual(changes(() => {}), { updates: [], inserts: [], deletes: [] });
});

test('dashShiftChanges: changing only one name is exactly one update with only that name', () => {
  const c = changes(rows => { rows[0].userId = 'u3'; rows[0].name = 'Nora Neu'; rows[0].fest = true; });
  assert.equal(c.updates.length, 1);
  assert.deepEqual(c.updates[0], { id: 's1', patch: { user_id: 'u3', temp_worker_name: null, status: 'offen' } });
  assert.deepEqual([c.inserts.length, c.deletes.length], [0, 0]);
});

test('dashShiftChanges: free text name sets temp_worker_name and clears user_id', () => {
  const c = changes(rows => { rows[2].userId = ''; rows[2].name = 'Gast Person'; });
  assert.deepEqual(c.updates, [{ id: 's3', patch: { user_id: null, temp_worker_name: 'Gast Person', position_role: 'MA Minijob', status: 'offen' } }]);
});

test('dashShiftChanges: unchanged position keeps the stored role (legacy "MA" without fest/frei)', () => {
  const c = changes(rows => { rows[2].start = '11:00'; });
  assert.deepEqual(c.updates, [{ id: 's3', patch: { start_time: '11:00', status: 'offen' } }]);
});

test('dashShiftChanges: position change recomputes fest/frei, time and pause patch only what changed', () => {
  // pos changed the way updateDashPeShift does it (clears the old frei/fest marker)
  const c = changes(rows => { rows[0].pos = 'MA'; rows[0].legacy = false; rows[0].end = '17:00'; rows[0].pause = '45'; });
  assert.deepEqual(c.updates, [{ id: 's1', patch: { position_role: 'MA Fest', end_time: '17:00', pause_mins: 45, status: 'offen' } }]);
});

test('dashShiftChanges: removed rows are deleted, new rows are inserted as offen', () => {
  const c = changes(rows => {
    rows.splice(1, 1);
    rows.push({ userId: 'u3', name: 'Nora Neu', pos: 'MA', fest: true, start: '08:00', end: '12:00', pause: 0 });
  });
  assert.deepEqual(c.deletes, ['s2']);
  assert.deepEqual(c.inserts, [{ user_id: 'u3', temp_worker_name: null, position_role: 'MA Fest', start_time: '08:00', end_time: '12:00', pause_mins: 0, status: 'offen' }]);
  assert.equal(c.updates.length, 0);
});

test('dashShiftRowToDb: edited rows give the shifts the total is recalculated from', () => {
  run('appUsers = ' + JSON.stringify(USERS));
  const rows = rowsOf();
  rows[1].end = '19:00';
  ctx.__rows = rows;
  const edited = run('__rows.map(function(r) { return dashShiftRowToDb(r, appUsers); })');
  const stale = OLD_SHIFTS;
  const f = run('calcDashProtTotal');
  assert.ok(f('2026-10-28', false, [], edited) > f('2026-10-28', false, [], stale));
});

test('saveDashProtEdit: one renamed person = one shift update; no shift delete/insert, status and created_by untouched', async () => {
  const calls = [];
  const sb = {
    from(table) {
      const q = { table, op: 'select', payload: null, filters: [] };
      const b = {
        select() { return b; }, order() { return b; },
        eq(k, v) { q.filters.push([k, v]); return b; }, in(k, v) { q.filters.push([k, v]); return b; },
        insert(p) { q.op = 'insert'; q.payload = p; return b; }, upsert(p, o) { q.op = 'upsert'; q.payload = p; q.onConflict = o && o.onConflict; return b; }, update(p) { q.op = 'update'; q.payload = p; return b; }, delete() { q.op = 'delete'; return b; },
        then(res, rej) { calls.push(q); return Promise.resolve({ data: [{ id: 'x' }], error: null }).then(res, rej); },
      };
      return b;
    },
  };
  const dom = {
    'pe-date': { value: '2026-10-28' }, 'pe-action': { value: 'Aufbau' }, 'pe-holiday': { checked: false },
    'pe-al': { value: 'Anna Alt' }, 'pe-pl': { value: '' }, 'pe-damages': { value: '' }, 'pe-incidents': { value: '' }, 'pe-feedback': { value: '' },
    'pe-save-btn': { disabled: false }, 'pe-side-on': { checked: false }, 'pe-side-of': { value: '' },
    'pe-sh-0': { value: 'Nora Neu' }, 'pe-sh-1': { value: 'Zora' }, 'pe-sh-2': { value: 'Max Muster' },
  };
  ctx.document.getElementById = id => dom[id] || null;
  ctx.supabaseClient = sb;
  ctx.showToast = () => {};
  run('appUsers = ' + JSON.stringify(USERS));
  run('ensureRateUsers = async function() {}; refreshDashboard = async function() {}; openDashDetail = function() {}; closeDashProtEdit = function() {};');
  ctx.__p = { id: 'p1', date: '2026-10-28', is_holiday: false, al_id: 'u1', pl_id: null, al: { full_name: 'Anna Alt' }, shifts: OLD_SHIFTS, protocol_transports: [], protocol_equipments: [] };
  run('dashboardProtocols = [__p]; _editProtId = "p1"; _editProtTransports = []; _editProtShifts = __p.shifts.map(dashShiftToRow);');
  await run('saveDashProtEdit()');
  const shiftCalls = calls.filter(c => c.table === 'shifts');
  assert.equal(shiftCalls.length, 1);
  assert.equal(shiftCalls[0].op, 'update');
  assert.deepEqual(plain(shiftCalls[0].payload), { user_id: 'u3', temp_worker_name: null, position_role: 'AL Fest', status: 'offen' }); // booked hours of the old person are not the new person's
  assert.deepEqual(shiftCalls[0].filters, [['id', 's1']]);
  const prot = calls.find(c => c.table === 'protocols');
  assert.ok(!('created_by' in prot.payload));
  assert.equal(prot.payload.al_id, 'u1');
});

test('dashMergePlanPeople: everyone of all plan rows once; other start times become personal notes', () => {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/plan-parser.js'), 'utf8'), ctx, { filename: 'plan-parser.js' });
  const main = { wann: ['Aufbau: 8 Uhr'], people: [{ name: 'Anna', role: 'AL', userId: 'u1' }, { name: 'Bert', role: 'MA' }] };
  const other = { wann: ['Aufbau: 14 Uhr'], people: [{ name: 'bert', role: 'MA' }, { name: 'Carla', role: 'MA' }, { name: 'Dino', role: 'MA', note: 'ab 16 Uhr' }] };
  const out = plain(run('dashMergePlanPeople')([main, other], main));
  assert.deepEqual(out.map(p => [p.name, p.note || null]), [['Anna', null], ['Bert', null], ['Carla', 'ab 14:00 Uhr'], ['Dino', 'ab 16 Uhr']]);
});

// Bug round 2026-10-30
// Supabase mock: records every query; respond(q) may return { data, error }, default = ok with one id per written row
function mkSb(respond) {
  const calls = [];
  let n = 0;
  return {
    calls,
    from(table) {
      const q = { table, op: 'select', payload: null, filters: [], selected: false };
      const b = {
        select() { q.selected = true; return b; }, order() { return b; },
        eq(k, v) { q.filters.push([k, v]); return b; }, in(k, v) { q.filters.push([k, v]); return b; }, neq() { return b; },
        insert(p) { q.op = 'insert'; q.payload = p; return b; }, upsert(p, o) { q.op = 'upsert'; q.payload = p; q.onConflict = o && o.onConflict; return b; }, update(p) { q.op = 'update'; q.payload = p; return b; }, delete() { q.op = 'delete'; return b; },
        then(res, rej) {
          calls.push(q);
          let r = respond && respond(q);
          if (!r) {
            const rows = (q.op === 'insert' || q.op === 'upsert') ? [].concat(q.payload).map(() => ({ id: 'n' + (++n) })) : [{ id: 'x' }];
            r = { data: rows, error: null };
          }
          return Promise.resolve(r).then(res, rej);
        },
      };
      return b;
    },
  };
}

function setupEdit(sb, p, extraDom) {
  const dom = Object.assign({
    'pe-date': { value: p.date }, 'pe-action': { value: 'Aufbau' }, 'pe-holiday': { checked: !!p.is_holiday },
    'pe-al': { value: '' }, 'pe-pl': { value: '' }, 'pe-damages': { value: '' }, 'pe-incidents': { value: '' }, 'pe-feedback': { value: '' },
    'pe-save-btn': { disabled: false }, 'pe-side-on': { checked: false }, 'pe-side-of': { value: '' },
  }, ['mobiliar', 'stoffe', 'floristik', 'tischlerei', 'logistik'].reduce((o, c) => { o['pe-st-' + c] = { value: '' }; return o; }, {}), extraDom || {});
  ctx.document.getElementById = id => dom[id] || null;
  ctx.supabaseClient = sb;
  const toasts = [];
  ctx.showToast = (m, t) => toasts.push([m, t]);
  run('appUsers = ' + JSON.stringify(USERS));
  run('ensureRateUsers = async function() {}; refreshDashboard = async function() {}; openDashDetail = function() {}; closeDashProtEdit = function() {};');
  ctx.__p = p;
  run('dashboardProtocols = [__p]; _editProtId = __p.id; _editProtTransports = dashTransportsFromRows(__p.protocol_transports).map(function(t) { return Object.assign({ punctuality: "pünktlich", delay: "" }, t); }); _editProtShifts = (__p.shifts || []).map(dashShiftToRow);');
  return { dom, toasts };
}
const baseProt = (over) => Object.assign({ id: 'p1', date: '2026-10-28', is_holiday: false, total_cost: 123.45, al_id: null, pl_id: null, shifts: [], protocol_transports: [], protocol_equipments: [] }, over);

test('refreshDashboard: a refresh requested while one runs is rerun afterwards (no stale snapshot)', async () => {
  let loads = 0, release;
  const gate = new Promise(r => { release = r; });
  ctx.supabaseClient = { from: t => ({ select() { return this; }, order() { return this; }, range() { if (t !== 'protocols') return Promise.resolve({ data: [], error: null }); loads++; const n = loads; return n === 1 ? gate.then(() => ({ data: [{ id: 'old' }], error: null })) : Promise.resolve({ data: [{ id: 'new' }], error: null }); } }) };
  ctx.showToast = () => {};
  run('ensureRateUsers = async function() {}');
  const first = run('refreshDashboard()');
  const second = run('refreshDashboard()'); // realtime event during the running refresh
  release();
  await Promise.all([first, second]);
  assert.equal(loads, 2);
  assert.equal(run('dashboardProtocols')[0].id, 'new');
});

test('dashShiftChanges: reassigning a booked shift (or changing its times) sets it back to offen', () => {
  const old = [{ id: 's1', user_id: 'u1', position_role: 'MA frei', start_time: '08:00:00', end_time: '16:00:00', pause_mins: 0, status: 'eingetragen' },
    { id: 's2', user_id: 'u2', position_role: 'MA frei', start_time: '08:00:00', end_time: '16:00:00', pause_mins: 0, status: 'eingetragen' },
    { id: 's3', user_id: 'u1', position_role: 'MA frei', start_time: '08:00:00', end_time: '16:00:00', pause_mins: 0, status: 'eingetragen' }];
  run('appUsers = ' + JSON.stringify(USERS));
  const rows = plain(run('(' + JSON.stringify(old) + ').map(dashShiftToRow)'));
  rows[0].userId = 'u3'; rows[0].name = 'Nora Neu';
  rows[1].end = '18:00';
  ctx.__rows = rows; ctx.__old = old; ctx.__users = USERS;
  const c = plain(run('dashShiftChanges(__old, __rows, __users)'));
  assert.equal(c.updates.find(u => u.id === 's1').patch.status, 'offen');
  assert.equal(c.updates.find(u => u.id === 's2').patch.status, 'offen');
  assert.ok(!c.updates.find(u => u.id === 's3'));
});

test('saveDashProtEdit: ids of inserted rows are kept, a second Speichern after a partial failure does not insert them again', async () => {
  let transportFails = true;
  const sb = mkSb(q => (q.table === 'protocol_transports' && q.op === 'insert' && transportFails) ? { data: null, error: { message: 'boom' } } : null);
  const p = baseProt({ shifts: [OLD_SHIFTS[0]] });
  setupEdit(sb, p, { 'pe-sh-0': { value: 'Anna Alt' }, 'pe-sh-1': { value: 'Nora Neu' } });
  run("_editProtShifts.push({ userId: 'u3', name: 'Nora Neu', pos: 'MA', fest: true, start: '08:00', end: '12:00', pause: 0 }); _editProtTransports = [{ type: 'Sprinter', driver: '', driverUserId: '', hours: 5, punctuality: 'pünktlich', delay: '' }]");
  await run('saveDashProtEdit()');
  const shiftInserts = () => sb.calls.filter(c => c.table === 'shifts' && c.op === 'insert').length;
  assert.equal(shiftInserts(), 1);
  assert.ok(run('_editProtShifts')[1].id, 'row got its id');
  transportFails = false;
  await run('saveDashProtEdit()');
  assert.equal(shiftInserts(), 1, 'not paid twice');
  assert.equal(sb.calls.filter(c => c.table === 'protocol_transports' && c.op === 'insert').length, 2);
});

test('saveDashProtEdit: deletes already done are not repeated on a second Speichern', async () => {
  let fail = true;
  const sb = mkSb(q => (q.table === 'protocol_transports' && q.op === 'insert' && fail) ? { data: null, error: { message: 'boom' } } : null);
  const p = baseProt({ shifts: [OLD_SHIFTS[0], OLD_SHIFTS[1]] });
  setupEdit(sb, p, { 'pe-sh-0': { value: 'Anna Alt' } });
  run("_editProtShifts.splice(1, 1); _editProtTransports = [{ type: 'PKW', driver: '', driverUserId: '', hours: null, punctuality: 'pünktlich', delay: '' }]");
  await run('saveDashProtEdit()');
  fail = false;
  await run('saveDashProtEdit()');
  assert.equal(sb.calls.filter(c => c.table === 'shifts' && c.op === 'delete').length, 1);
});

test('saveDashProtEdit: new transports are inserted before the old ones are deleted (by id, rows counted)', async () => {
  const sb = mkSb();
  const p = baseProt({ protocol_transports: [{ id: 't1', vehicle_type: 'Sprinter', driver_name: null, driver_hours: null, driver_user_id: null }], protocol_equipments: [{ id: 'e1', category_id: 'mobiliar', status: 'okay' }] });
  const { dom } = setupEdit(sb, p);
  dom['pe-st-mobiliar'] = { value: 'okay' }; dom['pe-nt-mobiliar'] = { value: '' };
  run("_editProtTransports[0].type = 'PKW'");
  await run('saveDashProtEdit()');
  const t = sb.calls.filter(c => c.table === 'protocol_transports');
  assert.deepEqual(t.map(c => c.op), ['insert', 'delete']);
  assert.deepEqual(t[1].filters, [['id', ['t1']]]);
  assert.ok(t[1].selected);
  // Equipment has a unique (protocol_id, category_id): an existing category is upserted, never inserted twice
  const e = sb.calls.filter(c => c.table === 'protocol_equipments');
  assert.deepEqual(e.map(c => c.op), ['upsert']);
  assert.equal(e[0].onConflict, 'protocol_id,category_id');
});

test('saveDashProtEdit: equipment categories switched off are deleted by id after the upsert', async () => {
  const sb = mkSb();
  const p = baseProt({ protocol_equipments: [{ id: 'e1', category_id: 'mobiliar', status: 'okay' }, { id: 'e2', category_id: 'stoffe', status: 'okay' }] });
  const { dom } = setupEdit(sb, p);
  dom['pe-st-mobiliar'] = { value: 'beschädigt' }; dom['pe-nt-mobiliar'] = { value: '' };
  await run('saveDashProtEdit()');
  const e = sb.calls.filter(c => c.table === 'protocol_equipments');
  assert.deepEqual(e.map(c => c.op), ['upsert', 'delete']);
  assert.deepEqual(e[1].filters, [['id', ['e2']]]);
});

test('saveDashProtEdit: an RLS-blocked transport delete (0 rows) is an error, not a silent duplicate', async () => {
  const sb = mkSb(q => (q.table === 'protocol_transports' && q.op === 'delete') ? { data: [], error: null } : null);
  const p = baseProt({ protocol_transports: [{ id: 't1', vehicle_type: 'Sprinter' }] });
  const { toasts } = setupEdit(sb, p);
  await run('saveDashProtEdit()');
  assert.ok(toasts.some(t => t[1] === 'danger'));
  assert.ok(!toasts.some(t => /gespeichert/.test(t[0])));
});

test('saveDashProtEdit: a note-only edit keeps the stored total_cost; date/holiday/transport/personnel changes recompute it', async () => {
  const payloadOf = async (mutate) => {
    const sb = mkSb();
    const p = baseProt({ protocol_transports: [{ id: 't1', vehicle_type: 'Sprinter', driver_name: 'Tom', driver_hours: 5, driver_user_id: null }], shifts: [OLD_SHIFTS[2]] });
    const { dom } = setupEdit(sb, p, { 'pe-sh-0': { value: 'Max Muster' } });
    mutate(dom);
    await run('saveDashProtEdit()');
    return sb.calls.find(c => c.table === 'protocols').payload;
  };
  assert.ok(!('total_cost' in await payloadOf(d => { d['pe-damages'].value = 'Kratzer'; })));
  assert.ok('total_cost' in await payloadOf(d => { d['pe-holiday'].checked = true; }));
  assert.ok('total_cost' in await payloadOf(d => { d['pe-date'].value = '2026-10-29'; }));
  assert.ok('total_cost' in await payloadOf(() => { run("_editProtTransports[0].hours = '6'"); }));
  assert.ok('total_cost' in await payloadOf(() => { run("_editProtShifts[0].end = '15:00'"); }));
});

test('saveDashProtEdit: as Zusatzauftrag it stores side_of, drops crew and vehicles and sets the cost to 0', async () => {
  const sb = mkSb();
  const p = baseProt({ protocol_transports: [{ id: 't1', vehicle_type: 'Sprinter', driver_name: 'Tom', driver_hours: 5, driver_user_id: null }], shifts: [OLD_SHIFTS[2]] });
  const { dom } = setupEdit(sb, p);
  dom['pe-side-on'].checked = true; dom['pe-side-of'].value = 'main1';
  ctx.confirm = () => true;
  await run('saveDashProtEdit()');
  const pay = sb.calls.find(c => c.table === 'protocols').payload;
  assert.equal(pay.side_of, 'main1');
  assert.equal(pay.total_cost, 0);
});

test('dashShiftCosts: a deactivated employee (not in appUsers) is still priced with his own rate', () => {
  run("appUsers = []; _dashRateUsers = { u9: { id: 'u9', is_active: false, hourly_rate_internal: 30 } }");
  const s = { user_id: 'u9', position_role: 'MA frei', start_time: '08:00', end_time: '16:00', pause_mins: 0 };
  assert.equal(plain(run('dashShiftCosts')('2026-10-28', false, s))[0].rate, 30);
});

test('toggleShiftBooked: 0 updated rows (RLS) is an error and leaves the local state alone', async () => {
  const sb = mkSb(() => ({ data: [], error: null }));
  ctx.supabaseClient = sb;
  const toasts = [];
  ctx.showToast = (m, t) => toasts.push([m, t]);
  run("dashboardCurrentShifts = [{ id: 's1', status: 'offen' }]; renderWorkerShifts = function() {}; loadDashboardWorkers = function() {}");
  await run("toggleShiftBooked('s1', true)");
  assert.equal(run('dashboardCurrentShifts')[0].status, 'offen');
  assert.ok(sb.calls[0].selected);
  assert.ok(toasts.some(t => t[1] === 'danger'));
});

test('markAllShiftsBooked / deleteShiftFromModal: 0 rows is never reported as success (delete = error, nothing open = info)', async () => {
  const sb = mkSb(() => ({ data: [], error: null }));
  ctx.supabaseClient = sb; ctx.confirm = () => true;
  const toasts = [];
  ctx.showToast = (m, t) => toasts.push([m, t]);
  run("renderWorkerShifts = function() {}; closeShiftEditModal = function() {}; _shiftEditId = 's1'");
  await run("markAllShiftsBooked('u1')");
  await run('deleteShiftFromModal()');
  assert.deepEqual(toasts.map(t => t[1]), ['info', 'danger']);
  assert.ok(!toasts.some(t => /erfolgreich gebucht|gelöscht\./.test(t[0])));
});

test('dashEditPause: manual break survives editing place/role; changed times take the automatic break', () => {
  const f = run('dashEditPause');
  const old = { start_time: '08:00:00', end_time: '16:00:00', pause_mins: 15 };
  assert.equal(f(old, '08:00', '16:00', 30), 15);
  assert.equal(f(old, '08:00', '18:00', 45), 45);
  assert.equal(f(null, '08:00', '16:00', 30), 30);
  assert.equal(f({ start_time: '08:00', end_time: '16:00', pause_mins: null }, '08:00', '16:00', 30), 30);
  assert.equal(f({ start_time: '08:00', end_time: '16:00', pause_mins: 0 }, '08:00', '16:00', 30), 0);
});

test('saveShiftEdit: keeps the stored pause and the legacy role when only the place changed', async () => {
  const sb = mkSb();
  ctx.supabaseClient = sb;
  ctx.showToast = () => {};
  const dom = { 'shift-edit-date': { value: '2026-10-28' }, 'shift-edit-role': { value: 'MA' }, 'shift-edit-start': { value: '08:00' }, 'shift-edit-end': { value: '16:00' }, 'shift-edit-ort': { value: 'Neu' } };
  ctx.document.getElementById = id => dom[id] || null;
  run("dashboardCurrentShifts = [{ id: 's1', position_role: 'MA', start_time: '08:00:00', end_time: '16:00:00', pause_mins: 15 }]; _shiftEditId = 's1'; renderWorkerShifts = function() {}; closeShiftEditModal = function() {}");
  await run('saveShiftEdit()');
  assert.equal(sb.calls[0].payload.pause_mins, 15);
  assert.equal(sb.calls[0].payload.position_role, 'MA');
  assert.ok(sb.calls[0].selected);
});

test('switchDashTab(work) reloads the employees on every entry', () => {
  const el = () => ({ classList: { toggle() {} }, style: {} });
  ctx.document.getElementById = () => el();
  let loads = 0;
  run('dashboardWorkers = [{ id: "a" }]');
  ctx.__count = () => { loads++; };
  run('loadDashboardWorkers = function() { __count(); }');
  run("switchDashTab('work')");
  run("switchDashTab('work')");
  assert.equal(loads, 2);
});

test('switchDashTab: the dashboard only knows its two views (settings and Fehler live on the Admin page)', () => {
  const els = {};
  ctx.document.getElementById = id => (els[id] = els[id] || { id, on: false, classList: { toggle(c, v) { els[id].on = v; } }, style: {} });
  run('loadDashboardWorkers = function() {}');
  run("switchDashTab('prot')");
  assert.deepEqual(Object.keys(els).sort(), ['dash-tab-prot', 'dash-tab-work', 'dash-view-prot', 'dash-view-work']);
  assert.equal(els['dash-view-prot'].style.display, 'block');
});

test('deactivateWorker: rows must be touched (RLS), otherwise no success message', async () => {
  const sb = mkSb(() => ({ data: [], error: null }));
  ctx.supabaseClient = sb; ctx.confirm = () => true;
  const toasts = [];
  ctx.showToast = (m, t) => toasts.push([m, t]);
  ctx.document.getElementById = () => null;
  run("dashboardCurrentWorker = { id: 'w1', full_name: 'A' }; closeEditWorker = function() {}; loadDashboardWorkers = async function() {}");
  await run('deactivateWorker()');
  assert.ok(sb.calls[0].selected);
  assert.ok(toasts.some(t => t[1] === 'danger'));
  assert.ok(!toasts.some(t => /deaktiviert\./.test(t[0])));
});

test('renderWorkerShifts: a slower answer for a previously selected employee is dropped', async () => {
  const sel = { value: 'w1' }, cont = { innerHTML: '' };
  ctx.document.getElementById = id => (id === 'dash-worker-select' ? sel : id === 'worker-shifts-container' ? cont : null);
  let release;
  ctx.supabaseClient = { from: () => ({ select() { return this; }, eq() { return this; }, order() { return this; }, range() { return new Promise(r => { release = () => r({ data: [{ id: 's1', start_time: '08:00', end_time: '16:00' }], error: null }); }); } }) };
  run("dashboardWorkers = [{ id: 'w1', full_name: 'A' }, { id: 'w2', full_name: 'B' }]; populateDashboardMonthFilter = function() {}");
  const pending = run('renderWorkerShifts()');
  sel.value = 'w2'; // user clicked another person meanwhile
  cont.innerHTML = 'B-DATA';
  release();
  await pending;
  assert.equal(cont.innerHTML, 'B-DATA');
});

test('dashboard menu: PDF only in the Buchhaltung view with a person, recalc only in the Protokoll view', () => {
  const c2 = vm.createContext({ console: { log() {}, warn() {}, error() {} }, localStorage: { getItem: () => null }, document: { addEventListener() {} }, UI_TOPBAR_ITEMS: {}, DASH_VIEW_KEY: 'k', dashViewFromStored: () => 'prot' });
  c2.window = c2;
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/dashboard.js'), 'utf8'), c2, { filename: 'dashboard.js' });
  const actions = (view, worker) => {
    vm.runInContext('dashView = ' + JSON.stringify(view) + '; dashboardCurrentWorker = ' + JSON.stringify(worker), c2);
    return vm.runInContext('UI_TOPBAR_ITEMS.dashboard()', c2).map(i => i.action);
  };
  vm.runInContext('currentUser = { role: "PL" }; canSeeCosts = function(u) { return u.role === "PL"; };', c2);
  assert.deepEqual(plain(actions('prot', { full_name: 'A' })), ['recalcAllProtocolCosts']);
  vm.runInContext('currentUser = { role: "AL" };', c2);
  assert.deepEqual(plain(actions('prot', { full_name: 'A' })), [], 'AL must not rewrite every protocol total');
  vm.runInContext('currentUser = { role: "PL" };', c2);
  assert.deepEqual(plain(actions('work', { full_name: 'A' })), ['exportDashboardMonthlyPDF']);
  assert.deepEqual(plain(actions('work', null)), []);
});

test('dashboard menu: Admin gets a way to the Admin page, nobody else does', () => {
  const c2 = vm.createContext({ console: { log() {}, warn() {}, error() {} }, localStorage: { getItem: () => null }, document: { addEventListener() {} }, UI_TOPBAR_ITEMS: {}, DASH_VIEW_KEY: 'k', dashViewFromStored: () => 'prot' });
  c2.window = c2;
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/dashboard.js'), 'utf8'), c2, { filename: 'dashboard.js' });
  vm.runInContext('currentUser = { role: "Admin" }; canSeeCosts = function() { return false; }; dashboardCurrentWorker = null; dashView = "prot";', c2);
  const items = () => plain(vm.runInContext('UI_TOPBAR_ITEMS.dashboard()', c2));
  vm.runInContext('userRole = "Admin"', c2);
  assert.ok(items().some(i => i.label === 'Admin-Seite' && i.action === 'selectMode' && i.args[0] === 'admin'));
  assert.ok(!items().some(i => /Fehler|Einstellungen/.test(i.label)));
  vm.runInContext('userRole = "PL"', c2);
  assert.ok(!items().some(i => /Admin/.test(i.label)));
});

test('dashProtMatches: search finds the date as shown (dd.mm.yyyy) as well as ISO', () => {
  const p = { date: '2026-11-02', projects: { name: 'Gala', location: 'Estrel' }, al: { full_name: 'Anna' } };
  const m = ctx.dashProtMatches;
  assert.equal(m(p, '02.11'), true);
  assert.equal(m(p, '2026-11'), true);
  assert.equal(m(p, 'estrel'), true);
  assert.equal(m(p, '03.11'), false);
  assert.equal(m(p, ''), true);
});

test('dashTransportToDb: a delay left in the field is dropped when the transport is punctual', () => {
  const f = ctx.dashTransportToDb;
  assert.equal(plain(f('P', { type: 'Sprinter', punctuality: 'pünktlich', delay: '15', hours: '2' })).delay_mins, 0);
  assert.equal(plain(f('P', { type: 'Sprinter', punctuality: 'verspätet', delay: '15', hours: '2' })).delay_mins, 15);
  assert.equal(plain(f('P', { type: 'Sprinter', punctuality: 'verspätet', delay: '', hours: '' })).driver_hours, null);
});

test('Spedition cost: stored only for Spedition, and a changed amount counts as a cost change', () => {
  const f = ctx.dashTransportToDb, ch = ctx.dashTransportsChanged;
  assert.equal(plain(f('P', { type: 'Spedition', punctuality: 'pünktlich', cost: '420' })).cost, 420);
  assert.equal(plain(f('P', { type: 'Sprinter', punctuality: 'pünktlich', cost: '420' })).cost, null);
  assert.equal(plain(f('P', { type: 'Spedition', punctuality: 'pünktlich', cost: '' })).cost, null);
  const row = { vehicle_type: 'Spedition', driver_name: 'Hansetrans', driver_hours: null, cost: 400 };
  assert.equal(ch([row], [{ type: 'Spedition', driver: 'Hansetrans', hours: null, cost: '400' }]), false);
  assert.equal(ch([row], [{ type: 'Spedition', driver: 'Hansetrans', hours: null, cost: '450' }]), true);
});

test('dashShiftSaveRole: same function keeps the stored role (snapshot), a new function takes the worker\'s type', () => {
  const f = ctx.dashShiftSaveRole;
  assert.equal(f('MA', 'MA frei', 'Midijob'), 'MA frei');
  assert.equal(f('MA', 'MA Minijob', 'Rechnung'), 'MA Minijob');
  assert.equal(f('AL', 'MA frei', 'Midijob'), 'AL Midijob');
  assert.equal(f('MA', null, 'Rechnung'), 'MA Rechnung');
  assert.equal(f('Lager', 'MA Minijob', 'Fest'), 'Lager');
  assert.equal(f('Zenjob', 'MA Minijob', 'Fest'), 'Zenjob');
});

test('dashRoleOptions: new type keys plus plain departments; a legacy role in use stays selectable', () => {
  const o = plain(ctx.dashRoleOptions('MA frei'));
  assert.ok(o.includes('MA Minijob') && o.includes('AL Rechnung') && o.includes('Fahrer Fest') && o.includes('Lager'));
  assert.ok(!o.includes('AL frei'));
  assert.equal(o[o.length - 1], 'MA frei');
  assert.ok(!plain(ctx.dashRoleOptions('MA Midijob')).slice(-1).includes('MA frei'));
});

test('dashShiftToRow/dashShiftRowToDb: an old "AL fest" row keeps its marker unless the person or function changes (I1)', () => {
  const row = plain(ctx.dashShiftToRow({ id: 's', user_id: 'u1', position_role: 'AL fest', start_time: '08:00:00', end_time: '16:00:00', pause_mins: 0 }));
  assert.equal(row.legacy, 'fest');
  ctx.appUsers = [{ id: 'u1', full_name: 'Max', employment_type: 'Minijob' }];
  assert.equal(ctx.dashShiftRowToDb(row, ctx.appUsers).position_role, 'AL fest');
  ctx._editProtShifts = [Object.assign({}, row)];
  ctx.updateDashPeShift(0, 'pos', 'MA');
  assert.equal(ctx.dashShiftRowToDb(ctx._editProtShifts[0], ctx.appUsers).position_role, 'MA Minijob');
});

test('dashShiftNightMins / dashIsNightShift: 22–6 Uhr, over midnight, night shift only above 2 h', () => {
  const sh = (a, b) => ({ start_time: a + ':00', end_time: b + ':00' });
  assert.equal(ctx.dashShiftNightMins(sh('08:00', '16:00')), 0);
  assert.equal(ctx.dashShiftNightMins(sh('18:00', '02:00')), 240);
  assert.equal(ctx.dashShiftNightMins(sh('04:00', '12:00')), 120);
  assert.equal(ctx.dashShiftNightMins({ start_time: null, end_time: '02:00:00' }), 0);
  assert.equal(ctx.dashIsNightShift(sh('18:00', '00:00')), false); // exactly 2 h
  assert.equal(ctx.dashIsNightShift(sh('18:00', '00:30')), true);
});

test('dashNightRanking: most nights first, ties by share; workers without night shifts left out', () => {
  const sh = (u, a, b) => ({ user_id: u, start_time: a + ':00', end_time: b + ':00' });
  const workers = [{ id: 'a', full_name: 'Anna' }, { id: 'b', full_name: 'Bert' }, { id: 'c', full_name: 'Cem' }];
  const rows = JSON.parse(JSON.stringify(ctx.dashNightRanking([
    sh('a', '20:00', '02:00'), sh('a', '08:00', '16:00'), sh('a', '08:00', '16:00'),
    sh('b', '20:00', '02:00'), sh('b', '08:00', '16:00'),
    sh('c', '08:00', '16:00'), sh('x', '20:00', '02:00'),
  ], workers)));
  assert.deepEqual(rows.map(r => [r.name, r.nights, r.share]), [['Bert', 1, 50], ['Anna', 1, 33]]);
});

test('saveEditWorker sends availability_enabled from the "Verfügbarkeit eintragen" box', async () => {
  const f = { 'edit-worker-firstname': { value: 'Mo' }, 'edit-worker-lastname': { value: 'T' }, 'edit-worker-email': { value: '' },
    'edit-worker-role': { value: 'MA' }, 'edit-worker-dept': { value: '' }, 'edit-worker-rate-internal': { value: '' },
    'edit-worker-type': { value: 'Minijob' }, 'edit-worker-sees-interest': { checked: false }, 'edit-worker-can-drive': { checked: false },
    'edit-worker-avail': { checked: true } };
  ctx.document.getElementById = id => f[id] || null;
  vm.runInContext("dashboardCurrentWorker = { id: 'w1' }", ctx);
  let payload = null;
  ctx.supabaseClient = { from: () => ({ update(p) { payload = p; return this; }, eq() { return this; }, select() { return Promise.resolve({ data: [], error: null }); } }) };
  ctx.showToast = () => {};
  await ctx.saveEditWorker();
  assert.equal(payload.availability_enabled, true);
});

test('dashShiftsInMonth: billing month by protocol date, else shift_date (cut-off 20)', () => {
  const s = [
    { id: 'a', shift_date: '2026-11-05' },                         // Nov period (20.10.–19.11.)
    { id: 'b', shift_date: '2026-11-20' },                         // Dec period
    { id: 'c', shift_date: '2026-10-01', protocols: { date: '2026-11-10' } }, // protocol date wins → Nov
    { id: 'd' },                                                   // no date → never
  ];
  const nov = ctx.getBillingKeyForDate(new Date('2026-11-05T12:00:00'), 20).key;
  assert.deepEqual(plain(ctx.dashShiftsInMonth(s, nov, 20)).map(x => x.id), ['a', 'c']);
});

test('markAllShiftsBooked: books only the open shifts of the picked month', async () => {
  const sb = mkSb(q => ({ data: [{ id: 'x' }], error: null }));
  ctx.supabaseClient = sb; ctx.confirm = () => true; ctx.showToast = () => {};
  const nov = ctx.getBillingKeyForDate(new Date('2026-11-05T12:00:00'), 20).key;
  ctx.document.getElementById = id => (id === 'dash-month-filter' ? { value: nov, selectedIndex: -1, options: [] } : null);
  run("renderWorkerShifts = function() {}; dashboardCurrentShifts = [" +
    "{ id: 's1', user_id: 'u1', status: 'offen', shift_date: '2026-11-05' }," +
    "{ id: 's2', user_id: 'u1', status: 'eingetragen', shift_date: '2026-11-06' }," +
    "{ id: 's3', user_id: 'u1', status: 'offen', shift_date: '2026-12-01' }]");
  await run("markAllShiftsBooked('u1')");
  assert.equal(sb.calls.length, 1);
  assert.deepEqual(plain(sb.calls[0].filters.find(f => f[0] === 'id')), ['id', ['s1']]);
});

test('loadDashInsights: pages past the 1000-row cap; night ranking only counts the current year', async () => {
  const ranges = [], y = String(new Date().getFullYear());
  const page = (from) => Array.from({ length: from === 0 ? 1000 : 3 }, (_, i) =>
    ({ id: 'r' + (from + i), user_id: 'u', shift_date: (i === 0 && from === 0 ? '2001' : y) + '-01-05', start_time: '22:00:00', end_time: '03:00:00' }));
  ctx.supabaseClient = { from: () => {
    const b = { select() { return b; }, not() { return b; }, order() { return b; },
      range(a, z) { ranges.push([a, z]); return Promise.resolve({ data: page(a), error: null }); } };
    return b;
  } };
  run("dashboardWorkers = [{ id: 'u', full_name: 'Nina', role: 'MA' }]");
  await ctx.loadDashInsights();
  assert.deepEqual(ranges, [[0, 999], [1000, 1999]]);
  assert.equal(run('dashInsights').nights[0].nights, 1002); // the 2001 shift is not this year
});

// Auswertung (Judith 06.11.): no night shift, inactive for 4 weeks, busiest bees
const AW = [
  { id: 'a', full_name: 'Anna', role: 'MA' }, { id: 'b', full_name: 'Ben', role: 'AL' },
  { id: 'c', full_name: 'Cleo', role: 'MA' },                 // never worked
  { id: 'g', full_name: 'Gast Zugang', role: 'Gast' },        // never listed
  { id: 'p', full_name: 'Paula', role: 'PL' },                // office, no shifts → not listed
  { id: 'x', full_name: 'Xaver', role: 'Admin' },             // admin with shifts → listed
];
const sh = (u, d, a, b) => ({ user_id: u, shift_date: d, start_time: a + ':00', end_time: b + ':00', pause_mins: 0 });

test('dashEligible: active MA/AL or anyone with a shift; never Gast', () => {
  const ids = plain(ctx.dashEligible(AW, [sh('x', '2026-10-01', '08:00', '12:00')])).map(w => w.id);
  assert.deepEqual(ids, ['a', 'b', 'c', 'x']);
});

test('dashNoNight: eligible people without a night shift in the given shifts', () => {
  const year = [sh('a', '2026-05-01', '20:00', '02:00'), sh('b', '2026-05-01', '08:00', '16:00'), sh('x', '2026-05-02', '08:00', '12:00')];
  assert.deepEqual(plain(ctx.dashNoNight(year, AW)).map(w => w.name), ['Ben', 'Cleo', 'Xaver']);
});

test('dashInactive: last shift 4+ weeks ago (or never), longest first; protocol date counts', () => {
  const all = [sh('a', '2026-11-01', '08:00', '12:00'), sh('b', '2026-09-01', '08:00', '12:00'),
    { user_id: 'x', shift_date: null, protocols: { date: '2026-10-08' }, start_time: '08:00:00', end_time: '12:00:00' }];
  const r = plain(ctx.dashInactive(all, AW, '2026-11-06', 28));
  assert.deepEqual(r.map(x => [x.name, x.days]), [['Cleo', null], ['Ben', 66], ['Xaver', 29]]);
  assert.equal(r[1].last, '2026-09-01');
});

test('dashBees: top 3 by net hours in the billing month', () => {
  const nov = ctx.getBillingKeyForDate(new Date('2026-11-05T12:00:00'), 20).key;
  const s = [sh('a', '2026-11-02', '08:00', '18:00'), sh('b', '2026-11-03', '08:00', '20:00'), sh('c', '2026-11-04', '08:00', '12:00'),
    sh('x', '2026-11-05', '08:00', '16:00'), sh('a', '2026-12-01', '08:00', '23:00')];
  const top = plain(ctx.dashBees(s, AW, nov, 20));
  assert.deepEqual(top.map(t => t.name), ['Ben', 'Anna', 'Xaver']);
  assert.equal(top[0].mins, 720);
});

test('dashMayResetPin: follows the reset rules, never oneself or a deactivated account', () => {
  run("var mayResetPinClient = function(c, t) { var m = { Admin: ['Admin','PL','AL','MA','Buchhaltung'], PL: ['AL','MA'], AL: ['MA'] }; return !!m[c] && m[c].indexOf(t) !== -1; }");
  const ok = (role, me, w) => run('dashMayResetPin(' + JSON.stringify(role) + ', ' + JSON.stringify(me) + ', ' + JSON.stringify(w) + ')');
  assert.equal(ok('AL', 'me', { id: 'a', role: 'MA' }), true);
  assert.equal(ok('AL', 'me', { id: 'a', role: 'AL' }), false);
  assert.equal(ok('PL', 'me', { id: 'a', role: 'AL' }), true);
  assert.equal(ok('PL', 'me', { id: 'a', role: 'Buchhaltung' }), false);
  assert.equal(ok('Buchhaltung', 'me', { id: 'a', role: 'MA' }), false);
  assert.equal(ok('Admin', 'me', { id: 'a', role: 'Buchhaltung' }), true);
  assert.equal(ok('Admin', 'me', { id: 'me', role: 'Admin' }), false);
  assert.equal(ok('Admin', 'me', { id: 'a', role: 'MA', is_active: false }), false);
  assert.equal(ok('Admin', 'me', { id: 'a', role: 'Gast' }), false);
  assert.equal(ok('Admin', 'me', null), false);
});

test('pdfText: letters the PDF fonts lack fall back to their base letter', () => {
  assert.equal(run("pdfText('Piotr Sieńkowski, Łukasz Żółć')"), 'Piotr Sienkowski, Lukasz Zólc');
  assert.equal(run("pdfText('Müller, Größe 5 € – „ok“ …')"), 'Müller, Größe 5 € – „ok“ …');
  assert.equal(run("pdfText('日 ✓')"), '? x');
  assert.equal(run('pdfText(12)'), 12);
  const calls = run("(function(){ var seen = []; var d = pdfPatch({ text: function(t, x) { seen.push([t, x]); return 'r'; }, splitTextToSize: function(t) { return [t]; } }); var r = d.text(['Sieńkowski', 'ok'], 5); return JSON.stringify([seen, r, d.splitTextToSize('Łódź')]); })()");
  assert.equal(calls, JSON.stringify([[[['Sienkowski', 'ok'], 5]], 'r', ['Lódz']]));
});

test('dashboard shows only what the role can do: staff edits and booking', () => {
  assert.deepEqual(['MA', 'AL', 'PL', 'Buchhaltung', 'Admin', null].map(r => run('dashMayManageStaff(' + JSON.stringify(r) + ')')), [false, false, true, true, true, false]);
  assert.deepEqual(['AL', 'PL', 'Buchhaltung', 'Admin'].map(r => run('dashMayBook(' + JSON.stringify(r) + ')')), [false, false, true, true]);
  const row = (canEdit, status) => run('dashShiftRowHtml(' + JSON.stringify({ id: 's1', shift_date: '2026-11-10', start_time: '08:00:00', end_time: '16:00:00', pause_mins: 30, status }) + ', ' + canEdit + ')');
  assert.match(row(true, 'offen'), /shift-booked-cb/);
  assert.doesNotMatch(row(false, 'offen'), /shift-booked-cb|openShiftEdit/);
  assert.match(row(false, 'offen'), /ui-pill">offen/);
  assert.match(row(false, 'eingetragen'), /ui-pill ui-pill-ok">verbucht/);
});

test('dashNachkalk: protocols of one Auftrag add up per phase, people count once, newest Auftrag first', () => {
  const sh = (user, start, end, pause) => ({ user_id: user, temp_worker_name: null, start_time: start, end_time: end, pause_mins: pause || 0 });
  ctx.__prots = [
    { id: 'p1', job_no: '26-0447.01', date: '2026-11-11', action: 'Aufbau', total_cost: 500, projects: { name: 'Business of Apps' },
      shifts: [sh('a', '08:00:00', '16:00:00', 30), sh('b', '08:00:00', '12:00:00'), { user_id: null, temp_worker_name: 'Tom ', start_time: '08:00:00', end_time: '12:00:00', pause_mins: 0 }] },
    { id: 'p2', job_no: '26-0447.02', date: '2026-11-12', action: 'Teilaufbau', total_cost: 100, projects: { name: 'Business of Apps' }, shifts: [sh('a', '08:00:00', '12:00:00')] },
    { id: 'p3', job_no: '26-0447', date: '2026-11-13', action: 'Abbau', total_cost: 200, shifts: [sh('a', '20:00:00', '01:00:00'), sh('c', '20:00:00', '01:00:00')] },
    { id: 'p4', job_no: '26-0447.01', date: '2026-11-12', action: 'Umbau', total_cost: 50, shifts: [] },
    { id: 'p5', job_no: '26-0900.02', date: '2026-12-01', action: 'Aufbau', total_cost: 80, projects: { name: 'Gala' }, shifts: [{ user_id: null, temp_worker_name: 'tom', start_time: '08:00:00', end_time: '12:00:00' }] },
    { id: 'p6', job_no: null, date: '2026-12-02', action: 'Aufbau', total_cost: 999, shifts: [sh('z', '08:00:00', '10:00:00')] },
  ];
  ctx.__staff = { '26-0447.01': { staff_setup: 2, staff_teardown: null }, '26-0447.02': { staff_setup: 3, staff_teardown: null }, '26-0448.01': { staff_setup: 9, staff_teardown: 9 } };
  const out = JSON.parse(run("JSON.stringify(dashNachkalk(__prots, __staff, function(p) { return p.id === 'p1' ? 120 : p.id === 'p4' ? 999 : 0; }))"));
  assert.deepEqual(out.map(j => j.jobNo), ['26-0900', '26-0447']); // per Projektnummer: jobs .01, .02 and the bare number together
  const j = out[1];
  assert.deepEqual([j.name, j.from, j.to], ['Business of Apps', '2026-11-11', '2026-11-13']);
  assert.deepEqual(j.phases.setup, { count: 2, people: 3, mins: 450 + 240 + 240 + 240, cost: 600, transport: 120, planned: 5 });
  assert.deepEqual(j.phases.teardown, { count: 1, people: 2, mins: 600, cost: 200, transport: 0, planned: null });
  assert.deepEqual(j.phases.other, { count: 1, people: 0, mins: 0, cost: 50, transport: 50, planned: null }); // transport never above the stored total
  assert.deepEqual(j.total, { count: 4, people: 4, mins: 1770, cost: 850, transport: 170, planned: null });
  assert.deepEqual(j.protocols.map(p => p.id), ['p1', 'p2', 'p4', 'p3']);
  assert.equal(out[0].total.people, 1);
  assert.deepEqual(JSON.parse(run('JSON.stringify(dashNachkalk([], {}, null))')), []);
});

test('dashNkRowHtml: more people than planned is marked, costs carry cost-only', () => {
  const html = run("dashNkRowHtml('Aufbau', { count: 2, people: 3, mins: 630, cost: 600, transport: 120, planned: 2 }, false)");
  assert.match(html, /dash-nk-over">\/ 2 geplant/);
  assert.match(html, /10,5 h/);
  assert.match(html, /class="cost-only"><dt>Personal<\/dt><dd>480,00 €/);
  assert.doesNotMatch(run("dashNkRowHtml('Abbau', { count: 1, people: 2, mins: 60, cost: 0, transport: 0, planned: null }, false)"), /geplant/);
});

test('dashNkJobHtml: protocol buttons in the dashboard, plain days in the Aufträge tab', () => {
  ctx.__job = { jobNo: '26-0447.01', name: 'Business <Apps>', from: '2026-11-11', to: '2026-11-12', protocols: [{ id: 'p1', date: '2026-11-11', action: 'Aufbau' }],
    phases: { setup: { count: 1, people: 2, mins: 480, cost: 100, transport: 0, planned: 2 }, teardown: { count: 0, people: 0, mins: 0, cost: 0, transport: 0, planned: null }, other: { count: 0, people: 0, mins: 0, cost: 0, transport: 0, planned: null } },
    total: { count: 1, people: 2, mins: 480, cost: 100, transport: 0, planned: null } };
  const withLinks = run('dashNkJobHtml(__job)'), plainDays = run('dashNkJobHtml(__job, false)');
  assert.match(withLinks, /openDashDetail\('p1'\)/);
  assert.doesNotMatch(plainDays, /openDashDetail/);
  assert.match(plainDays, /Protokolle: 11\.11\. Aufbau/);
  assert.match(plainDays, /Business &lt;Apps&gt;/);
  assert.doesNotMatch(plainDays, /Sonstiges/);
});

// Monatsabschluss
const plainJ = v => JSON.parse(JSON.stringify(v));
test('dashBillingRange: the days a billing month covers, with and without a cutoff day', () => {
  assert.deepEqual(plainJ(run("dashBillingRange('2026-11', 20)")), { from: '2026-10-20', to: '2026-11-19' });
  assert.deepEqual(plainJ(run("dashBillingRange('2026-01', 20)")), { from: '2025-12-20', to: '2026-01-19' });
  assert.deepEqual(plainJ(run("dashBillingRange('2026-02', 0)")), { from: '2026-02-01', to: '2026-02-28' });
  // cutoff 30: February has no 29th/30th, so 1 March belongs to March (getBillingKeyForDate), not to February
  assert.deepEqual(plainJ(run("dashBillingRange('2027-02', 30)")), { from: '2027-01-30', to: '2027-02-28' });
  assert.deepEqual(plainJ(run("dashBillingRange('2027-03', 30)")), { from: '2027-03-01', to: '2027-03-29' });
  assert.deepEqual(plainJ(run("dashBillingRange('2028-03', 30)")), { from: '2028-03-01', to: '2028-03-29' });
});

test('dashMonthSummary: per person shifts, open ones, hours and pay of one billing month', () => {
  ctx.__sh = [
    { user_id: 'a', shift_date: '2026-10-25', start_time: '08:00:00', end_time: '16:30:00', pause_mins: 30, status: 'eingetragen' },
    { user_id: 'a', shift_date: null, protocols: { date: '2026-11-02' }, start_time: '20:00:00', end_time: '02:00:00', pause_mins: 0, status: 'offen' },
    { user_id: 'a', shift_date: '2026-11-20', start_time: '08:00:00', end_time: '16:00:00', pause_mins: 0, status: 'offen' }, // next month
    { user_id: 'b', shift_date: '2026-11-03', start_time: '08:00:00', end_time: '12:00:00', pause_mins: 0, status: 'eingetragen' },
    { user_id: null, temp_worker_name: 'Tom', shift_date: '2026-11-03', start_time: '08:00:00', end_time: '12:00:00' },
    { user_id: 'gone', shift_date: '2026-11-04', start_time: '08:00:00', end_time: '12:00:00', status: 'offen' },
  ];
  ctx.__users = [
    { id: 'a', full_name: 'Zora Alt', role: 'MA', hourly_rate_conni: '14.50', income_limit: '556' },
    { id: 'b', full_name: 'Bert Brandt', role: 'AL', hourly_rate_conni: null, income_limit: null },
  ];
  const out = JSON.parse(run("JSON.stringify(dashMonthSummary(__sh, __users, '2026-11', 20))"));
  assert.deepEqual(out.rows.map(r => [r.name, r.role, r.shifts, r.open, r.mins, r.rate, r.pay, r.limitPct]), [
    ['Bert Brandt', 'AL', 1, 0, 240, null, null, null],
    ['Unbekannt (gone)', '', 1, 1, 240, null, null, null],
    ['Zora Alt', 'MA', 2, 1, 840, 14.5, 203, 37],
  ]);
  assert.deepEqual([out.total.shifts, out.total.open, out.total.mins, out.total.pay], [4, 2, 1320, 203]);
});

test('dashMonthSummary: a protocol shift replaces the overlapping self-entered one of that day (no double hours)', () => {
  ctx.__sh = [
    { user_id: 'a', shift_date: '2026-11-03', start_time: '08:00:00', end_time: '16:00:00', pause_mins: 30, protocols: null }, // typed in, then the protocol came
    { user_id: 'a', shift_date: '2026-11-03', protocols: { date: '2026-11-03' }, start_time: '08:00:00', end_time: '16:30:00', pause_mins: 30 },
    { user_id: 'a', shift_date: '2026-11-03', start_time: '18:00:00', end_time: '22:00:00', pause_mins: 0 }, // no overlap: stays
    { user_id: 'b', shift_date: '2026-11-03', start_time: '08:00:00', end_time: '16:00:00', pause_mins: 30 }, // someone else: stays
  ];
  ctx.__users = [{ id: 'a', full_name: 'A' }, { id: 'b', full_name: 'B' }];
  assert.equal(run('dashDropOverridden(__sh).length'), 3);
  const out = JSON.parse(run("JSON.stringify(dashMonthSummary(__sh, __users, '2026-11', 20))"));
  assert.deepEqual(out.rows.map(r => [r.name, r.shifts, r.mins]), [['A', 2, 720], ['B', 1, 450]]);
  // the person's month in the Buchhaltung view lists all 3 rows but counts the same 12 h as the Monatsabschluss
  const cont = { innerHTML: '', querySelectorAll: () => [] };
  ctx.document.getElementById = id => (id === 'worker-shifts-container' ? cont : id === 'dash-month-filter' ? { value: '2026-11', selectedIndex: -1 } : null);
  run("dashboardCurrentWorker = { id: 'a', full_name: 'A' }; dashboardCurrentShifts = __sh.filter(s => s.user_id === 'a'); userRole = 'Buchhaltung'");
  run("dashRenderWorkerMonth()");
  assert.match(cont.innerHTML, /Netto-Stunden<\/span><b>12,00 h/);
});

test('dashMonthSummary: Fest and Praktikum show hours, never an amount; older Minijob shifts keep their pay', () => {
  ctx.__sh = [
    { user_id: 'f', shift_date: '2026-11-03', start_time: '08:00:00', end_time: '12:00:00', pause_mins: 0, position_role: 'MA Fest' },
    { user_id: 'p', shift_date: '2026-11-03', start_time: '08:00:00', end_time: '12:00:00', pause_mins: 0, position_role: 'MA Praktikum' },
    { user_id: 'm', shift_date: '2026-11-03', start_time: '08:00:00', end_time: '12:00:00', pause_mins: 0, position_role: 'MA Minijob' },
  ];
  ctx.__users = [
    { id: 'f', full_name: 'Fe Fest', role: 'MA', employment_type: 'Fest', hourly_rate_conni: '20' },
    { id: 'p', full_name: 'Pia Prak', role: 'MA', employment_type: 'Praktikum', hourly_rate_conni: '15' },
    { id: 'm', full_name: 'Mo Wechsel', role: 'MA', employment_type: 'Fest', hourly_rate_conni: '15' },
  ];
  const out = JSON.parse(run("JSON.stringify(dashMonthSummary(__sh, __users, '2026-11', 20))"));
  assert.deepEqual(out.rows.map(r => [r.name, r.mins, r.pay]), [['Fe Fest', 240, null], ['Mo Wechsel', 240, 60], ['Pia Prak', 240, null]]);
});

test('dashMonthSummary: MA and AL hours with different pay', () => {
  ctx.__sh = [
    { user_id: 'a', shift_date: '2026-11-03', start_time: '08:00:00', end_time: '14:00:00', pause_mins: 0, position_role: 'MA Midijob' },
    { user_id: 'a', shift_date: '2026-11-04', start_time: '08:00:00', end_time: '14:00:00', pause_mins: 0, position_role: 'AL Midijob' },
  ];
  ctx.__users = [{ id: 'a', full_name: 'Max Muster', role: 'AL', hourly_rate_conni: '17', income_limit: '2000',
    role_rates: [{ role: 'MA Midijob', rate_conni: 17 }, { role: 'AL Midijob', rate_conni: 20 }] }];
  const out = JSON.parse(run("JSON.stringify(dashMonthSummary(__sh, __users, '2026-11', 20))"));
  assert.equal(out.rows[0].pay, 222); // 6 × 17 + 6 × 20
  assert.equal(out.rows[0].rate, 18.5);
  const w = JSON.parse(run("JSON.stringify(dashWorkerMoney(__sh, __users[0]))"));
  assert.equal(w.pay, 222);
  assert.deepEqual(w.payRates, [17, 20]);
  assert.equal(w.byPos, 'MA 6 h · AL 6 h');
});

test('dashMonthCsv: semicolons, decimal commas, a header and a total line, safe against formulas', () => {
  const csv = run("dashMonthCsv({ rows: [{ name: '=Zora; Alt', role: 'MA', shifts: 2, open: 1, mins: 840, rate: 14.5, pay: 203, limit: 556, limitPct: 37 }, { name: 'Bert', role: 'AL', shifts: 1, open: 0, mins: 90, rate: null, pay: null, limit: null, limitPct: null }], total: { shifts: 3, open: 1, mins: 930, pay: 203 } }, 'November 2026')");
  const lines = csv.replace(/^﻿/, '').trim().split('\r\n');
  assert.equal(lines[0], 'Name;Rolle;Schichten;davon offen;Stunden;Stundenlohn;Lohn;Verdienstgrenze;Anteil Grenze');
  assert.equal(lines[1], '"\'=Zora; Alt";MA;2;1;14,00;14,50;203,00;556,00;37 %');
  assert.equal(lines[2], 'Bert;AL;1;0;1,50;;;;');
  assert.equal(lines[3], 'Summe November 2026;;3;1;15,50;;203,00;;');
  assert.ok(csv.startsWith('﻿'));
});

test('dashSummaryFromMonths: overview hours and pay come from the built Stundenzettel', () => {
  ctx.__sum = { rows: [{ id: 'a', mins: 900, rate: 14.5, limit: 556 }, { id: 'b', mins: 240, rate: null, limit: null }, { id: 'c', mins: 60, rate: 10, limit: null }], total: { shifts: 3, open: 0, mins: 0, pay: 0 } };
  const out = JSON.parse(run("JSON.stringify(dashSummaryFromMonths(__sum, { a: { mTot: 14 }, b: { mTot: 3.5 } }))"));
  assert.deepEqual(out.rows.map(r => [r.mins, r.pay, r.limitPct]), [[840, 203, 37], [210, null, null], [60, 10, null]]);
  assert.deepEqual([out.total.mins, out.total.pay], [1110, 213]);
});

test('Monatsabschluss reads pay rate and earnings limit from app_user_private, not the emptied columns', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../js/dashboard.js'), 'utf8');
  const body = src.slice(src.indexOf('async function dashLoadMonthSummary'), src.indexOf('function dashSummaryFromMonths'));
  assert.match(body, /app_user_private\(hourly_rate_conni, income_limit\)/);
  assert.doesNotMatch(body, /select\('id, full_name, role, hourly_rate_conni, income_limit'\)/);
});

test('dashShiftNetMins: start equal to end is no shift (no 3 h floor), short shifts still get the floor', () => {
  assert.equal(ctx.dashShiftNetMins({ start_time: '08:00:00', end_time: '08:00:00', pause_mins: 0 }), 0);
  assert.equal(ctx.dashShiftNetMins({ start_time: '08:00', end_time: '09:00', pause_mins: 0 }), 180);
  assert.equal(ctx.dashShiftNetMins({ start_time: '22:00', end_time: '06:00', pause_mins: 30 }), 450);
});

test('autoInternalRate: Minijob +32,7 %, Midijob +22 % (defaults), others none', () => {
  const f = run('autoInternalRate');
  assert.equal(f('20', 'Minijob'), 26.54);
  assert.equal(f(17.5, 'Midijob'), 21.35);
  assert.equal(f('20', 'Fest'), null);
  assert.equal(f('20', 'Rechnung'), null);
  assert.equal(f('', 'Minijob'), null);
});

test('dashWorkerList: groups Aushilfen and Fest', () => {
  const w = [{ id: 'a', full_name: 'Max', employment_type: 'Minijob' }, { id: 'b', full_name: 'Lena', employment_type: 'Fest' },
    { id: 'c', full_name: 'Tom', is_fest: true }, { id: 'd', full_name: 'Zenjob', role: 'Gast' }];
  assert.deepEqual(plain(ctx.dashWorkerList(w, {}, '', '', 'aus')).map(x => x.id), ['a', 'd']);
  assert.deepEqual(plain(ctx.dashWorkerList(w, {}, '', '', 'fest')).map(x => x.id).sort(), ['b', 'c']);
  assert.equal(plain(ctx.dashWorkerList(w, {}, '')).length, 4);
});

test('Monat verbuchen: only open shifts of people with an account in that billing month', () => {
  const shifts = [
    { id: 'a', user_id: 'u1', status: 'offen', shift_date: '2026-10-25' },
    { id: 'b', user_id: 'u1', status: 'eingetragen', shift_date: '2026-10-26' },
    { id: 'c', user_id: 'u2', status: 'offen', shift_date: null, protocols: { date: '2026-11-02' } },
    { id: 'd', user_id: null, status: 'offen', shift_date: '2026-10-27' },          // Zenjob: not ours to book
    { id: 'e', user_id: 'u3', status: 'offen', shift_date: '2026-11-20' },          // next billing month (cutoff 20)
    { id: 'f', user_id: 'u3', status: 'offen', shift_date: '2026-10-19' },          // month before
  ];
  const r = ctx.dashUnbookedInMonth(shifts, '2026-11', 20);
  assert.deepEqual([...r.ids], ['a', 'c']);
  assert.equal(r.people, 2);
  assert.deepEqual([...ctx.dashUnbookedInMonth([], '2026-11', 20).ids], []);
});

test('protocol editor: changed times recalculate the break also for people already in the protocol, a typed break stays', () => {
  ctx.document.getElementById = () => null;
  run("_editProtShifts = [{ id: 's1', userId: 'u1', name: 'Anna', pos: 'MA', start: '10:00', end: '14:00', pause: 0 }]");
  run("updateDashPeShift(0, 'end', '18:00')");
  assert.equal(run('_editProtShifts[0].pause'), 30, '10–14 corrected to 10–18: the old 0 min does not survive');
  run("updateDashPeShift(0, 'pause', '15')");
  run("updateDashPeShift(0, 'end', '18:30')");
  assert.equal(run('_editProtShifts[0].pause'), '15', 'typed by hand → kept');
});

test('protocol editor: a break below the legal minimum goes back to it, a longer one stays', () => {
  ctx.document.getElementById = () => null; ctx.showToast = () => {};
  run("_editProtShifts = [{ id: 's1', userId: 'u1', name: 'Anna', pos: 'MA', start: '10:00', end: '18:00', pause: '10' }, { id: 's2', userId: 'u2', name: 'Ben', pos: 'MA', start: '10:00', end: '18:00', pause: '60' }]");
  const el = { value: '10' };
  ctx.dashClampPause(0, el);
  ctx.dashClampPause(1, null);
  assert.equal(run('_editProtShifts[0].pause'), '30');
  assert.equal(el.value, 30);
  assert.equal(run('_editProtShifts[1].pause'), '60');
});

test('dashPeNewShortBreaks: only breaks this edit makes too short need a reason; untouched old rows do not', () => {
  const old = [
    { id: 's1', start_time: '10:00:00', end_time: '18:00:00', pause_mins: 0 },   // old 0-min break, untouched
    { id: 's2', start_time: '10:00:00', end_time: '14:00:00', pause_mins: 0 },   // will be lengthened
  ];
  const rows = [
    { id: 's1', name: 'Alt', start: '10:00', end: '18:00', pause: 0 },
    { id: 's2', name: 'Bert', start: '10:00', end: '18:00', pause: 0 },
    { name: 'Neu', start: '07:00', end: '17:00', pause: 30 },
    { name: 'Okay', start: '10:00', end: '18:00', pause: 30 },
  ];
  assert.deepEqual(plain(run('dashPeNewShortBreaks')(old, rows)), ['Bert 0 min (mind. 30)', 'Neu 30 min (mind. 45)']);
  assert.deepEqual(plain(run('dashPeNewShortBreaks')(old, [rows[0]])), []);
});

test('nachgetragen: needs a Freigabe (Admin/PL) before booking; month booking skips it; row shows the pill', () => {
  assert.deepEqual(['MA', 'AL', 'PL', 'Buchhaltung', 'Admin'].map(r => run('dashMayApprove(' + JSON.stringify(r) + ')')), [false, false, true, false, true]);
  const shifts = [
    { id: 'a', user_id: 'u1', status: 'offen', shift_date: '2026-10-25', self_entered: true },
    { id: 'b', user_id: 'u1', status: 'offen', shift_date: '2026-10-26', self_entered: true, approved_at: '2026-10-27T10:00:00Z' },
    { id: 'c', user_id: 'u1', status: 'offen', shift_date: '2026-10-27' },
  ];
  assert.deepEqual([...ctx.dashUnbookedInMonth(shifts, '2026-11', 20).ids], ['b', 'c']);
  const row = s => run('dashShiftRowHtml(' + JSON.stringify(Object.assign({ id: 's1', shift_date: '2026-11-10', start_time: '08:00:00', end_time: '16:00:00', pause_mins: 30, status: 'offen' }, s)) + ', true)');
  assert.match(row({ self_entered: true }), /ui-pill-warn"[^>]*>nachgetragen/);
  assert.match(row({ self_entered: true }), /erst freigeben/);
  assert.doesNotMatch(row({ self_entered: true }), /shift-booked-cb/);
  assert.match(row({ self_entered: true, approved_at: '2026-11-11T08:00:00Z' }), /nachgetragen · frei[\s\S]*shift-booked-cb/);
  assert.doesNotMatch(row({}), /nachgetragen/);
});

test('Verlauf: readable lines, newest first; delete+insert of the same vehicle by the form is left out', () => {
  const users = [{ id: 'u-j', full_name: 'Jenni' }, { id: 'u-m', full_name: 'Max' }];
  const ch = [
    { table_name: 'shifts', subject: 'Eva', action: 'update', old_values: { end_time: '16:00:00', pause_mins: 30 }, new_values: { end_time: '17:00:00', pause_mins: 45 }, changed_by: 'u-j', changed_at: '2026-12-08T10:00:00Z' },
    { table_name: 'protocol_transports', action: 'delete', old_values: { vehicle_type: 'Sprinter', driver_name: 'Tom' }, new_values: null, changed_by: 'u-j', changed_at: '2026-12-08T10:00:01Z' },
    { table_name: 'protocol_transports', action: 'insert', old_values: null, new_values: { vehicle_type: 'Sprinter', driver_name: 'Tom' }, changed_by: 'u-j', changed_at: '2026-12-08T10:00:02Z' },
    { table_name: 'protocol_attendance', action: 'insert', old_values: null, new_values: { user_id: 'u-m', temp_worker_name: null, status: 'krank' }, changed_by: 'u-j', changed_at: '2026-12-08T11:00:00Z' },
    { table_name: 'shifts', action: 'delete', old_values: { user_id: null, temp_worker_name: 'Zed' }, new_values: null, changed_by: 'x', changed_at: '2026-12-08T09:00:00Z' },
  ];
  const l = JSON.parse(JSON.stringify(ctx.dashChangeLines(ch, users)));
  assert.deepEqual(l.map(x => x.text), [
    'Anwesenheit hinzugefügt: Max (krank)',
    'Eva: Ende 16:00 → 17:00, Pause 30 min → 45 min',
    'Schicht entfernt: Zed',
  ]);
  assert.equal(l[0].who, 'Jenni');
  assert.equal(l[2].who, 'Unbekannt');
});

test('Anwesenheit im Dashboard: status of a shift by user or name; people without a shift listed apart', () => {
  const p = { shifts: [{ user_id: 'u1' }, { user_id: null, temp_worker_name: 'Zed' }],
    protocol_attendance: [{ user_id: 'u1', status: 'verspaetet' }, { user_id: null, temp_worker_name: 'zed ', status: 'krank' }, { user_id: null, temp_worker_name: 'Kim', status: 'nicht_erschienen' }] };
  assert.equal(ctx.dashAttendanceOf(p, p.shifts[0]), 'verspaetet');
  assert.equal(ctx.dashAttendanceOf(p, p.shifts[1]), 'krank');
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.dashAbsentRows(p))), [{ name: 'Kim', status: 'nicht_erschienen' }]);
});

test('dashTrackLines: Einsatztage, Anwesenheit and internal ratings as text', () => {
  const lines = JSON.parse(run(`JSON.stringify(dashTrackLines(['2026-11-03', '2026-11-03', '2026-10-01', '2026-12-24'],
    [{ status: 'verspaetet' }, { status: 'verspaetet' }, { status: 'nicht_erschienen' }], [{ rating: 'star' }, { rating: 'down' }], '2026-11-30'))`));
  assert.deepEqual(lines, ['2 Einsatztage gesamt, 1 diesen Monat, zuletzt 03.11.2026', '2× verspätet, 1× nicht erschienen', 'Bewertungen: 1 ⭐ · 0 👍 · 1 👎']);
  assert.deepEqual(JSON.parse(run(`JSON.stringify(dashTrackLines([], null, null, '2026-11-30'))`)), ['0 Einsatztage gesamt, 0 diesen Monat']);
});

test('3 h day logic: two short shifts of a day share the minimum (Monatsabschluss, person month, Nachkalkulation)', () => {
  const s = (date, st, en, extra) => Object.assign({ user_id: 'a', shift_date: date, start_time: st + ':00', end_time: en + ':00', pause_mins: 0, status: 'offen', position_role: 'MA Minijob' }, extra || {});
  ctx.__sh = [
    s('2026-11-02', '08:00', '10:00'), s('2026-11-02', '10:45', '12:15'), // 45 min break: one Einsatz, 3.5 h
    s('2026-11-03', '08:00', '09:00'), s('2026-11-03', '12:00', '13:00'), // 3 h break: two Einsätze, 3 h + 3 h
    s('2026-11-04', '09:30', '10:00'), s('2026-11-04', '08:00', '09:00'), // one Einsatz under 3 h: 3 h, filled up on the first
  ];
  ctx.__users = [{ id: 'a', full_name: 'Zora Alt', role: 'MA', hourly_rate_conni: '10' }];
  const out = JSON.parse(run("JSON.stringify(dashMonthSummary(__sh, __users, '2026-11', 20))"));
  assert.deepEqual([out.rows[0].mins, out.rows[0].pay], [750, 125]);
  assert.equal(run('dashWorkerMoney(__sh, __users[0]).pay'), 125);
  assert.deepEqual(JSON.parse(run('JSON.stringify(__sh.map(function(x) { return dashShiftNetMins(x, dashDayPaid(__sh)); }))')), [120, 90, 180, 180, 30, 150]);
  // without the list a shift still counts alone (3 h floor)
  assert.equal(run('dashShiftNetMins(__sh[4])'), 180);
  // Nachkalkulation: the protocols' shifts of a day are grouped by person and protocol date
  ctx.__prot = [
    { id: 'p1', job_no: '26-0001', date: '2026-11-05', action: 'Aufbau', shifts: [{ user_id: 'a', start_time: '08:00', end_time: '09:00', pause_mins: 0 }] },
    { id: 'p2', job_no: '26-0001', date: '2026-11-05', action: 'Aufbau', shifts: [{ user_id: 'a', start_time: '09:30', end_time: '10:30', pause_mins: 0 }] },
  ];
  assert.equal(run('dashNachkalk(__prot, {}, null)[0].total.mins'), 180);
});

test('3 h day logic follows the setting „max. Pause zwischen Einsätzen“', () => {
  ctx.appSetting = k => (k === 'min_hours_max_gap' ? 240 : undefined);
  ctx.__sh = [
    { user_id: 'a', shift_date: '2026-11-03', start_time: '08:00', end_time: '09:00', pause_mins: 0 },
    { user_id: 'a', shift_date: '2026-11-03', start_time: '12:00', end_time: '13:00', pause_mins: 0 },
    { user_id: 'b', shift_date: '2026-11-03', start_time: '12:00', end_time: '13:00', pause_mins: 0 }, // other person: own minimum
  ];
  assert.deepEqual(JSON.parse(run('JSON.stringify(__sh.map(function(x) { return dashShiftNetMins(x, dashDayPaid(__sh)); }))')), [120, 60, 180]);
});

test('dashWorkerList: filter „Kann Sprinter fahren“ needs Führerschein and Sprinter-Erfahrung', () => {
  const w = [{ id: 'a', full_name: 'Anna A', driving_licence: true, sprinter_experience: true },
    { id: 'b', full_name: 'Ben B', driving_licence: true, sprinter_experience: false }, { id: 'c', full_name: 'Cem C' }];
  const out = plain(ctx.dashWorkerList(w, {}, '', 'sprinter'));
  assert.deepEqual(out.map(x => [x.id, x.sprinter]), [['a', true]]);
  assert.equal(plain(ctx.dashWorkerList(w, {}, '', '')).length, 3);
});

test('dashWorkerList: filter by function (fn:AL), from the functions list', () => {
  const w = [{ id: 'k', full_name: 'Kacper K', functions: ['AL', 'Fahrer'] }, { id: 'h', full_name: 'Hana H', functions: ['Hand'] }, { id: 'o', full_name: 'Olaf O' }];
  assert.deepEqual(plain(ctx.dashWorkerList(w, {}, '', 'fn:AL')).map(x => x.id), ['k']);
  assert.deepEqual(plain(ctx.dashWorkerList(w, {}, '', 'fn:Fahrer')).map(x => x.id), ['k']);
});

test('protDefaultFunction: only AL → AL, only Fahrer → Fahrer, also Hand → keep MA', () => {
  assert.equal(run('protDefaultFunction({ functions: ["AL", "Fahrer"] })'), 'AL');
  assert.equal(run('protDefaultFunction({ functions: ["Fahrer"] })'), 'Fahrer');
  assert.equal(run('protDefaultFunction({ functions: ["Hand", "AL"] })'), null);
  assert.equal(run('protDefaultFunction({ id: "x" })'), null);
});

// ── Monatsübersicht for Conni's Buchhaltung (Jenni 03.12.2026): rate and Verdienst per row and in total ──
test('dashDrawMonth lists €/h and Verdienst on the summary page', () => {
  const src = fs.readFileSync(path.join(__dirname, '../js/stundenzettel.js'), 'utf8');
  for (const n of ['editorDept', 'shiftSyncRole', 'splitWeekByDepts', 'pdfPageRate']) {
    vm.runInContext(src.match(new RegExp('function ' + n + '\\([\\s\\S]*?\\r?\\n}\\r?\\n'))[0], ctx);
  }
  const texts = [];
  ctx.__doc = new Proxy({}, { get: (_, k) => k === 'text' ? t => texts.push(t) : () => {} });
  run('drawPDFContent = function() {}; billingCutoff = 0;');
  ctx.__m = { mTot: 10, mLab: 'Dezember 2026', monthW: [{ weekStart: '2026-W49', weekLabel: 'KW 49 · 30.11. – 06.12.', abt: 'MA Minijob',
    total: '10', days: [{ isoDate: '2026-12-01', shifts: [{ von: '08:00', bis: '18:00', pause: '0', dept: 'MA' }] }] }] };
  run(`dashDrawMonth(__doc, __m, '2026-12', 'Anna', 0, true, { id: 'u1', employment_type: 'Minijob', role_rates: [{ role: 'MA Minijob', rate_conni: '15' }] })`);
  assert.ok(texts.includes('15,00 €'), texts.join('|'));
  assert.ok(texts.includes('150,00 €'));
  assert.ok(texts.includes('Verdienst gesamt:'));
  assert.ok(texts.includes('MA') && !texts.includes('MA Minijob'));
  assert.equal(ctx._pdfRateUser, null); // restored for the next export
});

test('dashNachkalk: two jobs of one person on one day are charged the 3 h minimum once, like payroll', () => {
  ctx.__prots2 = [
    { id: 'a1', job_no: '26-0500.01', date: '2026-11-20', action: 'Aufbau', total_cost: 3 * 17, shifts: [{ user_id: 'paul', position_role: 'MA frei', start_time: '08:00:00', end_time: '10:00:00', pause_mins: 0 }] },
    { id: 'a2', job_no: '26-0500.01', date: '2026-11-20', action: 'Aufbau', total_cost: 3 * 17, shifts: [{ user_id: 'paul', position_role: 'MA frei', start_time: '11:00:00', end_time: '12:30:00', pause_mins: 0 }] },
  ];
  const rate = run("dashShiftCosts('2026-11-20', false, __prots2[0].shifts[0])[0].rate");
  ctx.__prots2.forEach(p => { p.total_cost = 3 * rate; });
  const t = JSON.parse(run('JSON.stringify(dashNachkalk(__prots2, {}, null))'))[0].total;
  // one block (60 min break): 2 h + 1.5 h = 3.5 h, already above the minimum; not 3 h + 3 h
  assert.equal(t.mins, 210);
  assert.equal(Math.round(t.cost * 100), Math.round(3.5 * rate * 100));
});
