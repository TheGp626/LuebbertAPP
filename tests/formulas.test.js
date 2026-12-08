// Run from the repo root: node --test tests/formulas.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const fs = require('fs');
const path = require('path');

const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/formulas.js'), 'utf8'), ctx);
const calc = (...a) => JSON.parse(JSON.stringify(ctx.calcSplitShiftCosts(...a)));

test('personPayRate / personCostRate: rate for the function, else general, else default', () => {
  const u = { hourly_rate_conni: '17', hourly_rate_internal: '21.5', role_rates: [
    { role: 'AL Midijob', rate_conni: 20, rate_internal: 25 }, { role: 'MA frei', rate_conni: 16, rate_internal: null }] };
  assert.equal(ctx.personPayRate(u, 'AL Midijob'), 20);
  assert.equal(ctx.personPayRate(u, 'MA Minijob'), 16); // old entry "MA frei" applies to the paid types
  assert.equal(ctx.personPayRate(u, 'Fahrer Midijob'), 17);
  assert.equal(ctx.personPayRate(u, 'AL Minijob'), 20); // same function, older type
  assert.equal(ctx.personCostRate(u, 'AL Midijob'), 25);
  assert.equal(ctx.personCostRate(u, 'MA Minijob'), 21.5);
  assert.equal(ctx.personPayRate({ role_rates: [] }, 'MA Minijob'), null);
  assert.equal(ctx.personCostRate({}, 'AL Minijob'), 25); // default table
});

// 2026-10-28 is a Wednesday, 2026-11-01 a Sunday
test('Zenjob on a holiday is billed with the Zenjob Feiertag rate', () => {
  const r = calc('Zenjob', '2026-10-28', true, 8 * 60, 16 * 60, 0);
  assert.equal(r.length, 1);
  assert.equal(r[0].desc, 'Zenjob Feiertag');
  assert.equal(r[0].rate, 35.92);
  assert.equal(r[0].hrs, 8);
});

test('Rockit on a holiday keeps the Rockit Feiertag rate', () => {
  const r = calc('Rockit', '2026-10-28', true, 8 * 60, 16 * 60, 0);
  assert.deepEqual(r.map(x => x.desc), ['Rockit Feiertag']);
  assert.equal(r[0].rate, 60);
});

test('Zenjob without holiday: day/night split, Sunday bucket', () => {
  const day = calc('Zenjob', '2026-10-28', false, 8 * 60, 16 * 60, 0);
  assert.deepEqual(day.map(x => x.desc), ['Zenjob Tag']);
  const night = calc('Zenjob', '2026-10-28', false, 20 * 60, 24 * 60, 0);
  assert.deepEqual(night.map(x => [x.desc, x.hrs]), [['Zenjob Tag', 2], ['Zenjob Nacht', 2]]);
  const sun = calc('Zenjob', '2026-11-01', false, 8 * 60, 16 * 60, 0);
  assert.deepEqual(sun.map(x => x.desc), ['Zenjob Sonntag']);
});

test('customRate overrides template rates for internal positions only', () => {
  assert.equal(calc('MA frei', '2026-10-28', false, 480, 960, 0, 18)[0].rate, 18);
  assert.equal(calc('MA frei', '2026-10-28', false, 480, 960, 0)[0].rate, 21.5);
  assert.equal(calc('Zenjob', '2026-10-28', false, 480, 960, 0, 99)[0].rate, 24.17);
});

test('calcTransportCost: default rates by weekday (Mo–Fr / Sa / So), admin rates from app settings win', () => {
  const c = (t, d) => vm.runInContext('calcTransportCost(' + JSON.stringify(t) + ', ' + JSON.stringify(d) + ')', ctx);
  assert.equal(c('Bischoff', '2026-11-02'), 750);
  assert.equal(c('Bischoff', '2026-10-31'), 750);
  assert.equal(c('Bischoff', '2026-11-01'), 837.5);
  assert.equal(c('Rainer', '2026-10-31'), 750);
  assert.equal(c('Rainer', null), 700);
  assert.equal(c('Unbekannt', '2026-11-02'), 0);
  vm.runInContext("appSetting = function(k) { return k === 'vehicle_rates' ? { 'Leih LKW': { wk: 120, sa: 130, so: 140 } } : undefined; }", ctx);
  assert.equal(c('Leih LKW', '2026-11-01'), 140);
  assert.equal(c('Bischoff', '2026-11-02'), 0, 'a type removed in Einstellungen costs nothing');
  vm.runInContext('delete appSetting', ctx);
});

test('a break longer than the shift never yields negative hours', () => {
  const r = calc('Zenjob', '2026-10-28', false, 8 * 60, 10 * 60, 180);
  assert.ok(r.every(x => x.hrs >= 0));
  assert.ok(calc('MA frei', '2026-10-28', false, 8 * 60, 10 * 60, 180).every(x => x.hrs >= 0));
});

test('calcTransportCost: Spedition costs the amount entered in the protocol, nothing without one', () => {
  const c = (t, d, k) => vm.runInContext('calcTransportCost(' + JSON.stringify(t) + ', ' + JSON.stringify(d) + ', ' + JSON.stringify(k) + ')', ctx);
  assert.equal(c('Spedition', '2026-11-02', 480.5), 480.5);
  assert.equal(c('Spedition', '2026-11-01', '390'), 390);
  assert.equal(c('Spedition', '2026-11-02', null), 0);
  assert.equal(c('Spedition', '2026-11-02', ''), 0);
  assert.equal(c('Bischoff', '2026-11-02', 999), 750, 'other vehicles keep their rate');
});

test('positionKey: function + employment type, other departments unchanged, unknown type → Minijob', () => {
  assert.equal(ctx.positionKey('MA', 'Rechnung'), 'MA Rechnung');
  assert.equal(ctx.positionKey('AL', 'Fest'), 'AL Fest');
  assert.equal(ctx.positionKey('MA', undefined), 'MA Minijob');
  assert.equal(ctx.positionKey('Fahrer', 'quatsch'), 'Fahrer Minijob');
  assert.equal(ctx.positionKey('Lager', 'Fest'), 'Lager');
});

test('splitPosition: new keys, legacy frei/fest keys, plain departments', () => {
  const s = k => JSON.parse(JSON.stringify(ctx.splitPosition(k)));
  assert.deepEqual(s('MA Minijob'), { func: 'MA', type: 'Minijob', legacy: false });
  assert.deepEqual(s('AL frei'), { func: 'AL', type: null, legacy: 'frei' });
  assert.deepEqual(s('Fahrer fest'), { func: 'Fahrer', type: null, legacy: 'fest' });
  assert.deepEqual(s('Lager'), { func: 'Lager', type: null, legacy: false });
  assert.deepEqual(s(''), { func: '', type: null, legacy: false });
});

test('personnelRate: per-type defaults, settings win, missing type in settings → default, legacy keys keep old table', () => {
  assert.equal(ctx.personnelRate('AL Fest'), 0);
  assert.equal(ctx.personnelRate('MA Midijob'), 21.5);
  assert.equal(ctx.personnelRate('Fahrer Rechnung'), 30);
  assert.equal(ctx.personnelRate('MA frei'), 21.5);
  assert.equal(ctx.personnelRate('Lager'), 0);
  vm.runInContext("appSetting = function(k) { return k === 'personnel_rates' ? { Rechnung: { MA: 30, AL: 35, Fahrer: 40 } } : undefined; }", ctx);
  assert.equal(ctx.personnelRate('MA Rechnung'), 30);
  assert.equal(ctx.personnelRate('MA Minijob'), 21.5);
  assert.equal(calc('AL Rechnung', '2026-10-28', false, 480, 960, 0)[0].rate, 35);
  vm.runInContext('delete appSetting', ctx);
});

test('roleRateMatches: exact key, or legacy "frei" for paid types and "fest" for Fest', () => {
  assert.equal(ctx.roleRateMatches('MA Rechnung', 'MA Rechnung'), true);
  assert.equal(ctx.roleRateMatches('MA frei', 'MA Minijob'), true);
  assert.equal(ctx.roleRateMatches('MA frei', 'MA Rechnung'), true);
  assert.equal(ctx.roleRateMatches('MA frei', 'MA Fest'), false);
  assert.equal(ctx.roleRateMatches('MA fest', 'MA Fest'), true);
  assert.equal(ctx.roleRateMatches('AL frei', 'MA Minijob'), false);
  assert.equal(ctx.roleRateMatches('Lager', 'Lager'), true);
  assert.equal(ctx.roleRateMatches('MA Minijob', 'MA frei'), false);
});

test('agency rates and employer charges come from app settings, defaults otherwise', () => {
  assert.equal(ctx.agencyRate('Rockit Sonntag'), 45);
  assert.equal(ctx.agencyRate('Zenjob Nacht'), 30.05);
  assert.equal(ctx.agencyRate('Zenjob Quatsch'), 24.17);
  assert.equal(ctx.agencyRate('MA frei'), null);
  vm.runInContext("appSetting = function(k) { return k === 'agency_rates' ? { Zenjob: { Tag: 25, Nacht: 31, Sonntag: 36, Feiertag: 37 }, Rockit: { Tag: 30, Nacht: 45, Sonntag: 45, Feiertag: 60 } } : k === 'employer_charges' ? { Minijob: 30, Midijob: 20 } : undefined; }", ctx);
  try {
    assert.equal(calc('Zenjob', '2026-10-28', true, 480, 960, 0)[0].rate, 37);
    assert.equal(ctx.personnelRate('Zenjob Tag'), 25);
    assert.equal(ctx.autoInternalRate(17, 'Minijob'), 22.1);
    assert.equal(ctx.autoInternalRate(20, 'Midijob'), 24);
  } finally { vm.runInContext('delete appSetting', ctx); }
});

test('Praktikum: a typed position without rate', () => {
  assert.equal(vm.runInContext("positionKey('MA', 'Praktikum')", ctx), 'MA Praktikum');
  assert.equal(vm.runInContext("personnelRate('MA Praktikum')", ctx), 0);
  assert.equal(vm.runInContext("personnelRate('AL Praktikum')", ctx), 0);
});

test('dayPaidMins: 3-Stunden-Tageslogik', () => {
  const d = (e, o) => JSON.parse(vm.runInContext('JSON.stringify(dayPaidMins(' + JSON.stringify(e) + ', ' + JSON.stringify(o || null) + '))', ctx));
  // one short Einsatz: filled up to 3 h
  assert.deepEqual(d([{ start: '08:00', end: '10:00' }]), { paid: [180], total: 180 });
  // Briefing example: 2 h + 30 min Fahrt + 1,5 h = 4 h, the 30 min break is unpaid, no second minimum
  assert.deepEqual(d([{ start: '11:00', end: '12:30', travel: 30 }, { start: '08:00', end: '10:00' }]), { paid: [120, 120], total: 240 });
  // two short ones with a short break: one Einsatz, the fill-up goes to the first of the day
  assert.deepEqual(d([{ start: '08:00', end: '09:00' }, { start: '09:30', end: '10:30' }]), { paid: [120, 60], total: 180 });
  // break longer than 60 min: two Einsätze, each with its minimum
  assert.deepEqual(d([{ start: '08:00', end: '09:00' }, { start: '12:00', end: '13:00' }]), { paid: [180, 180], total: 360 });
  // longer max break as a setting keeps them together
  assert.deepEqual(d([{ start: '08:00', end: '09:00' }, { start: '12:00', end: '13:00' }], { maxGap: 240 }), { paid: [120, 60], total: 180 });
  // over midnight, with pause; long shifts are never cut
  assert.deepEqual(d([{ start: '22:00', end: '06:00', pause: 30 }]), { paid: [450], total: 450 });
  // travel longer than the gap counts only as far as the gap goes; empty/invalid rows are 0
  assert.deepEqual(d([{ start: '08:00', end: '10:00' }, { start: '10:15', end: '11:00', travel: 60 }, { start: '', end: '' }]), { paid: [120, 60, 0], total: 180 });
  assert.deepEqual(d([]), { paid: [], total: 0 });
});

test('Stufen ab 01.01.2027: level replaces the general Lohn, own function rate wins, AL rate only as AL', () => {
  const r = (u, pos, d) => vm.runInContext('personPayRate(' + JSON.stringify(u) + ', ' + JSON.stringify(pos) + ', ' + JSON.stringify(d) + ')', ctx);
  const c = (u, pos, d) => vm.runInContext('personCostRate(' + JSON.stringify(u) + ', ' + JSON.stringify(pos) + ', ' + JSON.stringify(d) + ')', ctx);
  const hand = { employment_type: 'Minijob', hourly_rate_conni: '21', pay_levels: [{ from: '2027-01-01', level: 'Hand' }] };
  assert.equal(r(hand, 'MA Minijob', '2026-12-31'), 21);  // before 2027: as today
  assert.equal(r(hand, 'MA Minijob', '2027-01-05'), 17);  // level replaces the general Lohn
  assert.equal(r(hand, 'MA Minijob'), 21);                // no date → as today
  assert.equal(r(hand, 'AL Minijob', '2027-01-05'), 25);  // as AL in this shift → AL rate
  const al = { employment_type: 'Midijob', pay_levels: [{ from: '2027-01-01', level: 'AL' }] };
  assert.equal(r(al, 'AL Midijob', '2027-02-01'), 25);
  assert.equal(r(al, 'MA Midijob', '2027-02-01'), 20);    // AL working without lead → Senior rate
  const free = { employment_type: 'Rechnung', pay_levels: [{ from: '2027-01-01', level: 'AL' }] };
  assert.equal(r(free, 'AL Rechnung', '2027-02-01'), 35);
  assert.equal(r(free, 'MA Rechnung', '2027-02-01'), 25);
  // own rate for the function wins (e.g. a Schüler keeps 17 €), other functions follow the level
  const kid = { employment_type: 'Minijob', role_rates: [{ role: 'MA Minijob', rate_conni: 17 }], pay_levels: [{ from: '2027-01-01', level: 'Schüler' }] };
  assert.equal(r(kid, 'MA Minijob', '2027-03-01'), 17);
  assert.equal(r({ employment_type: 'Minijob', pay_levels: [{ from: '2027-01-01', level: 'Schüler' }] }, 'MA Minijob', '2027-03-01'), 15);
  // a change on the 1st of a month; the newest entry up to the day counts
  const up = { employment_type: 'Minijob', pay_levels: [{ from: '2027-03-01', level: 'Senior Hand' }, { from: '2027-01-01', level: 'Hand' }] };
  assert.equal(r(up, 'MA Minijob', '2027-02-28'), 17);
  assert.equal(r(up, 'MA Minijob', '2027-03-01'), 20);
  // Fest / Praktikum: never a rate; Fahrer: no level rate
  assert.equal(r({ employment_type: 'Fest', pay_levels: [{ from: '2027-01-01', level: 'AL' }] }, 'AL Fest', '2027-02-01'), null);
  assert.equal(r({ employment_type: 'Minijob', pay_levels: [{ from: '2027-01-01', level: 'AL' }] }, 'Fahrer Minijob', '2027-02-01'), null);
  // internal cost: Minijob level Lohn + 32,7 %, Rechnung = the rate
  assert.equal(c(hand, 'MA Minijob', '2027-01-05'), 22.56);
  assert.equal(c(free, 'AL Rechnung', '2027-02-01'), 35);
});
