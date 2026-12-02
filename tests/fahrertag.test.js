// Run from the repo root: node --test tests/fahrertag.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm'), fs = require('fs'), path = require('path');
const ctx = vm.createContext({ console, localStorage: { getItem: () => null, setItem() {} }, document: { getElementById: () => null } });
for (const f of ['formulas.js', 'utils.js', 'fahrertag.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', f), 'utf8'), ctx, { filename: f });
const run = c => JSON.parse(JSON.stringify(vm.runInContext(c, ctx)));

test('fahrRoute / fahrCleanStops: empty places dropped, bad times become null', () => {
  assert.deepEqual(run('fahrCleanStops([{ place: " Lager ", from: "07:00", to: "7:30" }, { place: "" }, { place: "Estrel", from: "", to: "09:15" }])'),
    [{ place: 'Lager', from: '07:00', to: null }, { place: 'Estrel', from: null, to: '09:15' }]);
  assert.equal(run('fahrRoute([{ place: "Lager" }, { place: "Estrel" }, { place: "Messe" }])'), 'Lager → Estrel → Messe');
});

test('fahrPayload: Fahrer shift of the person, break by law, open day without end, route as place', () => {
  const p = run('fahrPayload({ date: "2026-12-02", start: "07:00", end: "16:30", stops: [{ place: "Lager", from: "07:00", to: "07:30" }, { place: "Estrel" }], vehicle: "Sprinter" }, { id: "u", employment_type: "Minijob" }, false)');
  assert.equal(p.position_role, 'Fahrer Minijob');
  assert.equal(p.pause_mins, 45); // 9,5 h → 45 min
  assert.equal(p.ort, 'Lager → Estrel');
  assert.equal(p.vehicle, 'Sprinter');
  const open = run('fahrPayload({ date: "2026-12-02", start: "07:00", end: "", stops: [] }, { id: "u", employment_type: "Midijob" }, false)');
  assert.deepEqual([open.end_time, open.pause_mins, open.ort, open.vehicle], [null, 0, null, null]);
});

test('fahrLine: running day vs finished day', () => {
  assert.equal(run('fahrLine({ start_time: "07:00:00", end_time: null, stops: [{ place: "Lager" }], vehicle: "LKW" })'), 'läuft seit 07:00 · Lager · LKW');
  assert.equal(run('fahrLine({ start_time: "07:00:00", end_time: "15:30:00", stops: [] })'), '07:00–15:30');
});

test('fahrTimeline / fahrHours: Beginn, stops with an–ab, Feierabend or unterwegs', () => {
  const day = '{ start_time: "07:00:00", end_time: "15:30:00", pause_mins: 30, stops: [{ place: "Lager", from: "07:00", to: "07:30" }, { place: "Estrel", from: "08:10", to: null }] }';
  assert.deepEqual(run('fahrTimeline(' + day + ')').map(n => n.kind + ':' + n.label + ':' + n.time),
    ['start:Beginn:07:00', 'stop:Lager:07:00–07:30', 'stop:Estrel:08:10', 'end:Feierabend:15:30']);
  assert.equal(run('fahrHours(' + day + ')'), '8 h');
  assert.equal(run('fahrTimeline({ start_time: "07:00", end_time: null, stops: [] })').pop().kind, 'open');
  assert.equal(run('fahrHours({ start_time: "07:00", end_time: null })'), '');
});
