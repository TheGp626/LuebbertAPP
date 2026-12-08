// Run from the repo root: node --test tests/mitarbeiter.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../js/mitarbeiter.js');

const cfg = { income_limit_minijob: 603, income_limit_midijob: 2000 };

test('default limit by Art der Anstellung', () => {
  assert.equal(M.mitDefaultLimit({ employment_type: 'Minijob' }, cfg), 603);
  assert.equal(M.mitDefaultLimit({ employment_type: 'Midijob' }, cfg), 2000);
  assert.equal(M.mitDefaultLimit({ employment_type: 'Fest' }, cfg), null);
  assert.equal(M.mitDefaultLimit({ employment_type: null, is_fest: false }, cfg), 603);
  assert.equal(M.mitDefaultLimit({ id: 'x' }, cfg), null);
});

test('Lange kein Einsatz: everyone but Fest, keep_until, never worked counts from creation', () => {
  const w = [
    { id: 'a', full_name: 'Max Muster', role: 'MA', employment_type: 'Minijob', created_at: '2026-01-01T00:00:00Z' },
    { id: 'b', full_name: 'Lena Beispiel', role: 'MA', employment_type: 'Minijob', created_at: '2026-01-01T00:00:00Z', keep_until: '2026-12-01' },
    { id: 'c', full_name: 'Tom Test', role: 'MA', employment_type: 'Fest', created_at: '2026-01-01T00:00:00Z' },
    { id: 'd', full_name: 'Neu Person', role: 'MA', employment_type: 'Minijob', created_at: '2026-10-01T00:00:00Z' },
  ];
  const last = M.mitLastActivity([{ user_id: 'a', shift_date: '2026-07-01' }], [{ user_id: 'a', date: '2026-07-10' }], '2026-11-18');
  assert.equal(last.a, '2026-07-10');
  const r = M.mitInactiveWorkers(w, last, '2026-11-18', 3);
  assert.deepEqual(r.map(x => x.id), ['a']);
  assert.equal(M.mitAddMonths('2026-05-31', 3), '2026-02-28');
});

test('Unbekannte Namen: grouped, agencies and Fremdkraft left out; suggestions', () => {
  const shifts = [
    { temp_worker_name: 'Maxx ', position_role: 'MA Minijob', start_time: '08:00', end_time: '12:00', status: 'offen', shift_date: '2026-11-01' },
    { temp_worker_name: 'maxx', position_role: 'MA Minijob', start_time: '08:00', end_time: '10:00', status: 'eingetragen', shift_date: '2026-11-02' },
    { temp_worker_name: 'Zeno', position_role: 'Zenjob', start_time: '08:00', end_time: '10:00' },
    { temp_worker_name: 'Fremd', position_role: 'MA Minijob', start_time: '08:00', end_time: '10:00' },
  ];
  const g = M.mitUnknownNames(shifts, [{ alias: 'fremd', user_id: null }]);
  assert.equal(g.length, 1);
  assert.equal(g[0].shifts, 2);
  assert.equal(g[0].mins, 360);
  assert.equal(g[0].booked, 1);
  const s = M.mitSuggest('Maxx', [{ id: '1', full_name: 'Max Muster', role: 'MA' }, { id: '2', full_name: 'Lena Beispiel', role: 'MA' }]);
  assert.deepEqual(s.map(x => x.id), ['1']);
  assert.equal(M.mitNoSurname({ full_name: 'Lukas' }), true);
});

test('unter 18: night rule', () => {
  assert.equal(M.mitNightForMinor('08:00', '16:00', ''), false);
  assert.equal(M.mitNightForMinor('14:00', '21:00', ''), true);
  assert.equal(M.mitNightForMinor('05:30', '12:00', ''), true);
  assert.equal(M.mitNightForMinor('22:00', '02:00', ''), true);
  assert.equal(M.mitNightForMinor(null, null, 'Nachtabbau'), true);
  assert.equal(M.mitNightForMinor(null, null, 'Aufbau 7:00'), false);
  assert.equal(M.mitNightForMinor(null, null, 'ab 14 Uhr'), true);
  assert.equal(M.mitNightForMinor(null, null, ''), true);
  const i = M.mitMinorIssues([{ id: 's', user_id: 'm', shift_date: '2026-11-10', start_time: '12:00:00', end_time: '21:30:00', pause_mins: 15 }], ['m'], '2026-09-01');
  assert.deepEqual(i[0].issues, ['nach 20 Uhr', 'über 8 Std', 'Pause zu kurz']);
});

test('Verdienst-Balken: tone, text, sort', () => {
  assert.equal(M.mitShareTone(70), 'ok');
  assert.equal(M.mitShareTone(100), 'warn');
  assert.equal(M.mitShareTone(101), 'danger');
  assert.match(M.mitShareHtml({ pct: 42, hours: 18, ahead: 2, has_limit: true, has_rate: true }), /42 % · 18 Std.*\+2 Monate vorgearbeitet/);
  assert.match(M.mitShareHtml({ pct: null, hours: 5.5, ahead: 0, has_limit: false, has_rate: true }), /5,5 Std/);
  assert.ok(M.mitShareSort({ pct: 10 }) < M.mitShareSort({ pct: null, hours: 1 }));
});

test('unter 18: shift rules, 40 h week, 18th birthday', () => {
  assert.deepEqual(M.minorShiftIssues('08:00', '14:00', 30), []);
  assert.deepEqual(M.minorShiftIssues('05:30', '12:00', 30), ['vor 6 Uhr']);
  assert.deepEqual(M.minorShiftIssues('14:00', '21:00', 60), ['nach 20 Uhr']);
  assert.deepEqual(M.minorShiftIssues('08:00', '18:00', 60), ['über 8 Std']);
  assert.deepEqual(M.minorShiftIssues('08:00', '15:30', 30), ['Pause zu kurz']);
  assert.equal(M.mitWeekStart('2026-11-22'), '2026-11-16'); // Sunday → Monday
  assert.equal(M.mitWeekStart('2026-11-16'), '2026-11-16');
  // 5 × 8,5 h net = 42,5 h in one week → every shift of that week flagged, the next week not
  const days = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20'];
  const sh = days.map((d, i) => ({ id: 'x' + i, user_id: 'm', shift_date: d, start_time: '07:00:00', end_time: '16:30:00', pause_mins: 60 }))
    .concat([{ id: 'y', user_id: 'm', shift_date: '2026-11-23', start_time: '08:00:00', end_time: '12:00:00', pause_mins: 0 }]);
  const r = M.mitMinorIssues(sh, ['m'], '2026-11-01');
  assert.equal(r.length, 5);
  assert.ok(r.every(x => x.issues.includes('Woche über 40 Std') && x.issues.includes('über 8 Std')));
  assert.equal(M.mitIsAdult('2008-11-19', '2026-11-19'), true);
  assert.equal(M.mitIsAdult('2008-11-20', '2026-11-19'), false);
  assert.equal(M.mitIsAdult(null, '2026-11-19'), false);
});

test('Lange kein Einsatz: Midijob and Rechnung count, Fest not', () => {
  const w = [
    { id: 'a', full_name: 'Max Muster', role: 'MA', employment_type: 'Midijob', created_at: '2026-01-01T00:00:00Z' },
    { id: 'b', full_name: 'Lena Beispiel', role: 'MA', employment_type: 'Rechnung', created_at: '2026-01-01T00:00:00Z' },
    { id: 'c', full_name: 'Tom Test', role: 'MA', employment_type: 'Fest', created_at: '2026-01-01T00:00:00Z' },
    { id: 'd', full_name: 'Pia Prak', role: 'MA', employment_type: 'Praktikum', created_at: '2026-01-01T00:00:00Z' },
  ];
  assert.deepEqual(M.mitInactiveWorkers(w, {}, '2026-11-19', 2).map(x => x.id).sort(), ['a', 'b']);
});

test('Lange kein Einsatz: „pausiert“ up to the return day keeps someone off the list', () => {
  const w = [
    { id: 'a', full_name: 'Max Muster', role: 'MA', employment_type: 'Minijob', created_at: '2026-01-01T00:00:00Z', paused_until: '2026-11-19' },
    { id: 'b', full_name: 'Lena Beispiel', role: 'MA', employment_type: 'Minijob', created_at: '2026-01-01T00:00:00Z', paused_until: '2026-11-18' },
  ];
  assert.deepEqual(M.mitInactiveWorkers(w, {}, '2026-11-19', 2).map(x => x.id), ['b']);
});

test('mitMinorQuota: under-18 share of active Hands, warning above 25 %', () => {
  const w = [{ id: 'a', role: 'MA' }, { id: 'b', role: 'MA' }, { id: 'c', role: 'MA' }, { id: 'd', role: 'AL' },
    { id: 'e', role: 'MA', employment_type: 'Fest' }, { id: 'f', role: 'MA', is_active: false }];
  assert.deepEqual(M.mitMinorQuota(w, ['a']), { minors: 1, hands: 3, pct: 33, over: true });
  assert.deepEqual(M.mitMinorQuota(w.concat([{ id: 'g', role: 'MA' }]), ['a']), { minors: 1, hands: 4, pct: 25, over: false });
  assert.deepEqual(M.mitMinorQuota([], []), { minors: 0, hands: 0, pct: 0, over: false });
});

test('Nachtregel: night minutes, Soll per role and year, count', () => {
  assert.equal(M.mitNightMins('22:00', '04:00'), 360);
  assert.equal(M.mitNightMins('16:00', '23:00'), 60);
  assert.equal(M.mitNightMins('05:00:00', '09:00:00'), 60);
  assert.equal(M.mitNightMins('08:00', '16:00'), 0);
  assert.equal(M.mitNightMins('', '04:00'), 0);
  assert.equal(M.mitNightTarget({ role: 'MA', created_at: '2025-03-01T00:00:00Z' }, 2026), 6);
  assert.equal(M.mitNightTarget({ role: 'AL', created_at: '2025-03-01T00:00:00Z' }, 2026), 10);
  assert.equal(M.mitNightTarget({ role: 'MA', created_at: '2026-07-10T00:00:00Z' }, 2026), 3); // July–December: 6 of 12 months
  assert.equal(M.mitNightTarget({ role: 'MA', created_at: '2025-03-01T00:00:00Z' }, 2026, true), null);
  assert.equal(M.mitNightTarget({ role: 'PL' }, 2026), null);
  const sh = [{ date: '2026-03-01', start_time: '20:00:00', end_time: '02:00:00' }, { date: '2026-03-02', start_time: '20:00:00', end_time: '00:00:00' },
    { date: '2025-12-31', start_time: '22:00:00', end_time: '04:00:00' }];
  assert.equal(M.mitNightCount(sh, 2026), 1);
});

test('Hochphasen: current or next phase, Einsatztage inside', () => {
  assert.deepEqual(M.mitPeakFor('2026-12-01'), { from: '2027-01-11', to: '2027-02-05', now: false });
  assert.deepEqual(M.mitPeakFor('2027-01-20'), { from: '2027-01-11', to: '2027-02-05', now: true });
  assert.equal(M.mitPeakFor('2027-12-20'), null);
  const p = M.mitPeakFor('2027-01-20');
  assert.equal(M.mitPeakCount([{ date: '2027-01-12' }, { date: '2027-01-12' }, { date: '2027-01-15' }, { date: '2027-03-01' }], p), 2);
});

test('mitProbation: day of 30 from the first Einsatz, Einsatztage of 3', () => {
  assert.deepEqual(M.mitProbation(['2026-11-20', '2026-11-25', '2026-11-25', '2026-12-05'], '2026-11-30'), { day: 11, of: 30, done: 2, goal: 3 });
  assert.equal(M.mitProbation(['2026-10-01'], '2026-11-30'), null);
  assert.equal(M.mitProbation([], '2026-11-30'), null);
});

test('mitFixedTermEnding: within 3 months or already over, soonest first', () => {
  const w = [{ id: 'a', full_name: 'A', fixed_term_until: '2027-02-28' }, { id: 'b', full_name: 'B', fixed_term_until: '2027-03-01' },
    { id: 'c', full_name: 'C', fixed_term_until: '2026-11-01' }, { id: 'd', full_name: 'D', fixed_term_until: '2026-12-01', is_active: false }, { id: 'e', full_name: 'E' }];
  assert.deepEqual(M.mitFixedTermEnding(w, '2026-11-30').map(r => [r.id, r.past]), [['c', true], ['a', false]]);
});

test('mitIdleWatch: gelb from 4 weeks, Vorwarnung in the last week, fällig after the months', () => {
  const w = [
    { id: 'a', full_name: 'A', employment_type: 'Minijob' }, { id: 'b', full_name: 'B', employment_type: 'Minijob' },
    { id: 'c', full_name: 'C', employment_type: 'Minijob' }, { id: 'd', full_name: 'D', employment_type: 'Minijob' },
    { id: 'e', full_name: 'E', employment_type: 'Fest' }, { id: 'f', full_name: 'F', employment_type: 'Minijob', keep_until: '2026-12-10' },
  ];
  const last = { a: '2026-11-20', b: '2026-11-01', c: '2026-10-07', d: '2026-09-30', e: '2026-01-01', f: '2026-01-01' };
  const r = M.mitIdleWatch(w, last, '2026-12-02', 2);
  // a: 12 days → not listed; b: 31 days → gelb, Abmeldung 01.01.; c: Abmeldung 07.12. (within 7 days) → bald; d: 30.11. → fällig
  assert.deepEqual(r.map(x => [x.id, x.stage, x.due]), [['d', 'faellig', '2026-11-30'], ['c', 'bald', '2026-12-07'], ['b', 'gelb', '2027-01-01']]);
  assert.deepEqual(M.mitIdleWatch(w, { b: '2026-11-05' }, '2026-12-02', 2).map(x => x.id).includes('b'), false); // 27 days
});

test('mitSetPayLevel: from the 1st of the month, same month replaced, Bewährung one month, newest first', () => {
  let l = M.mitSetPayLevel([], '2027-01', 'Hand', false);
  assert.deepEqual(l, [{ from: '2027-01-01', level: 'Hand' }]);
  l = M.mitSetPayLevel(l, '2027-04', 'Senior Hand', true);
  assert.deepEqual(l[0], { from: '2027-04-01', level: 'Senior Hand', probation_until: '2027-04-30' });
  l = M.mitSetPayLevel(l, '2027-04', 'AL', false);
  assert.deepEqual(l.map(e => e.from + ' ' + e.level), ['2027-04-01 AL', '2027-01-01 Hand']);
});

test('mitNightTarget follows the Stufe when one is set (Senior Hand 8, Schüler:in none)', () => {
  global.payLevelAt = (w, d) => { const e = (w.pay_levels || []).filter(x => x.from <= d).sort((a, b) => b.from.localeCompare(a.from))[0]; return e ? e.level : null; };
  assert.equal(M.mitNightTarget({ role: 'MA', created_at: '2025-03-01T00:00:00Z', pay_levels: [{ from: '2027-01-01', level: 'Senior Hand' }] }, 2027), 8);
  assert.equal(M.mitNightTarget({ role: 'MA', created_at: '2025-03-01T00:00:00Z', pay_levels: [{ from: '2027-01-01', level: 'Schüler' }] }, 2027), null);
  assert.equal(M.mitNightTarget({ role: 'AL', created_at: '2025-03-01T00:00:00Z', pay_levels: [] }, 2027), 10); // no level → app role
  delete global.payLevelAt;
});

test('mitEditSummaryText: one line per group, nothing set → plain defaults', () => {
  const t = M.mitEditSummaryText({ email: '', minor: true, functions: ['Hand', 'Fahrer'], level: 'Senior Hand', avail: false, type: 'Minijob',
    rate: '17.5', limit: '', paused: '2026-12-24', term: '', role: 'Aufbauleitung', team: true });
  assert.equal(t.person, 'keine E-Mail · unter 18');
  assert.equal(t.work, 'Hand, Fahrer · Stufe Senior Hand');
  assert.equal(t.pay, 'Minijob · 17,5 €/h');
  assert.equal(t.status, 'pausiert bis 24.12.2026');
  assert.equal(t.rights, 'Aufbauleitung · Personalteam');
  assert.equal(M.mitEditSummaryText({ functions: [], role: 'MA' }).status, 'aktiv, unbefristet');
});

test('mitFunctionsForLevel: the level sets Hand / Senior Hand / AL, Fahrer and Sprinter stay', () => {
  global.PERSON_FUNCTIONS = ['Hand', 'Senior Hand', 'AL', 'Fahrer', 'Sprinter'];
  assert.deepEqual(M.mitFunctionsForLevel(['Hand', 'Fahrer'], 'Senior Hand'), ['Hand', 'Senior Hand', 'Fahrer']);
  assert.deepEqual(M.mitFunctionsForLevel(['Fahrer'], 'AL'), ['Hand', 'Senior Hand', 'AL', 'Fahrer']);
  assert.deepEqual(M.mitFunctionsForLevel(['Hand', 'Senior Hand', 'AL', 'Sprinter'], 'Hand'), ['Hand', 'Sprinter']); // back to Hand
  assert.deepEqual(M.mitFunctionsForLevel([], 'Schüler'), ['Hand']);
  delete global.PERSON_FUNCTIONS;
});

test('mitLastActivity: a future plan day counts (planned next week = not idle), a future shift does not', () => {
  const last = M.mitLastActivity([{ user_id: 'a', shift_date: '2026-12-20' }], [{ user_id: 'b', date: '2026-12-15' }], '2026-12-08');
  assert.equal(last.a, undefined);
  assert.equal(last.b, '2026-12-15');
  const w = [{ id: 'b', full_name: 'B', role: 'MA', employment_type: 'Minijob', created_at: '2026-01-01' }];
  assert.deepEqual(M.mitIdleWatch(w, last, '2026-12-08', 2), []);
});

test('mitUnknownNames: Von = Bis counts as no time, not 24 h', () => {
  const g = M.mitUnknownNames([{ temp_worker_name: 'Zoe', start_time: '08:00', end_time: '08:00', pause_mins: 0 }], [])[0];
  assert.equal(g.mins, 0);
});
