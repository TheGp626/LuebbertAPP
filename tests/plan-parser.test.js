// Run from the repo root: node --test tests/
// The real-PDF checks need the local fixtures in _fixtures/ (never committed: they contain phone numbers).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const P = require('../js/plan-parser.js');

test('planStripPhones removes German and foreign numbers, keeps times', () => {
  assert.equal(P.planStripPhones('Max Muster, 0170 1234567'), 'Max Muster');
  assert.equal(P.planStripPhones('Erika Beispiel, +20 1000000000'), 'Erika Beispiel');
  assert.equal(P.planStripPhones('Otto Normal 0152/1234567'), 'Otto Normal');
  assert.equal(P.planStripPhones('2 x Zenjob (8.30 - 16.30 Uhr)'), '2 x Zenjob (8.30 - 16.30 Uhr)');
  assert.equal(P.planStripPhones('Aufbau: 9 - 14 Uhr'), 'Aufbau: 9 - 14 Uhr');
});

test('planDate and planIsoWeek', () => {
  assert.equal(P.planDate('Montag 12.10.26'), '2026-10-12');
  assert.equal(P.planDate('18.10.2026'), '2026-10-18');
  assert.deepEqual(P.planIsoWeek('2026-10-12'), { week: 42, year: 2026 });
  assert.deepEqual(P.planIsoWeek('2026-12-28'), { week: 53, year: 2026 });
  assert.deepEqual(P.planIsoWeek('2027-01-04'), { week: 1, year: 2027 });
});

test('planParseWer: agency group takes exactly N names, roles and vehicles', () => {
  const w = P.planParseWer([
    'Anna (AL)', 'Bert', '2 x ROCKiT (9 - 13 Uhr)', 'Carla Muster', 'Dino Beispiel', 'Emil',
    'BAR PL 50 | Fritz', 'LeihLkw | Gustav (AL)', 'Barnimer Land | Fahrer', '3 MA', '1 MA (AL)', 'Deko: Hanna & Ida', 'folgt'
  ]);
  const by = Object.fromEntries(w.people.map(p => [p.name, p]));
  assert.equal(by['Anna'].role, 'AL');
  assert.equal(by['Bert'].role, 'MA');
  assert.equal(by['Carla Muster'].role, 'ROCKiT');
  assert.equal(by['Carla Muster'].note, '9 - 13 Uhr');
  assert.equal(by['Dino Beispiel'].role, 'ROCKiT');
  assert.equal(by['Emil'].role, 'MA', 'group ends after 2 names');
  assert.equal(by['Fritz'].role, 'Fahrer');
  assert.equal(by['Fritz'].note, 'BAR PL 50');
  assert.equal(by['Gustav'].role, 'AL');
  assert.equal(by['Hanna'].role, 'Deko');
  assert.equal(by['Ida'].role, 'Deko');
  assert.deepEqual(w.open, [
    { role: 'Fahrer', count: 1, note: 'Barnimer Land' },
    { role: 'MA', count: 3, note: null },
    { role: 'AL', count: 1, note: null }
  ]);
  assert.ok(w.notes.includes('folgt'));
});

test('planParseWer: unfilled agency slots become open slots; notes on names', () => {
  const w = P.planParseWer(['4 x Zenjob (2.30 - 10 Uhr)', 'Xaver Eins', 'Mats (ab 14 Uhr)']);
  assert.equal(w.people.length, 2);
  assert.equal(w.people[1].name, 'Mats');
  assert.equal(w.people[1].note, 'ab 14 Uhr');
  assert.deepEqual(w.open, [{ role: 'Zenjob', count: 2, note: '2.30 - 10 Uhr' }]);
});

test('planMatchPerson: alias, full name, unique first name, initial; agency never', () => {
  const users = [
    { id: 'u1', full_name: 'Pius Fischer', role: 'AL' },
    { id: 'u2', full_name: 'Pius Beispiel', role: 'AL' },
    { id: 'u3', full_name: 'Konrad Nowak', role: 'AL' },
    { id: 'u4', full_name: 'Jonas Hoffmann', role: 'MA' },
    { id: 'u5', full_name: 'Jonas Tetzlaff', role: 'MA' },
    { id: 'u6', full_name: 'Old Konrad', role: 'MA', is_active: false },
  ];
  assert.equal(P.planMatchPerson({ name: 'Konrad', role: 'AL' }, users, {}).userId, 'u3');
  assert.equal(P.planMatchPerson({ name: 'Pius Fischer', role: 'MA' }, users, {}).userId, 'u1');
  const amb = P.planMatchPerson({ name: 'Pius', role: 'AL' }, users, {});
  assert.equal(amb.userId, null);
  assert.deepEqual(amb.candidates, ['u1', 'u2']);
  assert.equal(P.planMatchPerson({ name: 'Pius', role: 'AL' }, users, { pius: 'u2' }).userId, 'u2');
  assert.equal(P.planMatchPerson({ name: 'Jonas T.', role: 'MA' }, users, {}).userId, 'u5');
  assert.equal(P.planMatchPerson({ name: 'Pius Fischer', role: 'ROCKiT' }, users, {}).userId, null);
});

test('planDiff: new, changed, unchanged, removed', () => {
  const mk = (key, wann, people) => ({ key, wann, people: people.map(n => ({ name: n, role: 'MA' })), open: [], ap: 'X', details: [] });
  const old = [mk('a', ['8 Uhr'], ['A']), mk('b', ['9 Uhr'], ['B']), mk('c', ['9 Uhr'], ['C'])];
  const neu = [mk('a', ['8 Uhr'], ['A']), mk('b', ['10 Uhr'], ['B']), mk('d', ['9 Uhr'], ['D'])];
  const d = P.planDiff(old, neu);
  assert.deepEqual(d.status, [null, 'geändert', 'neu']);
  assert.deepEqual(d.removed.map(s => s.key), ['c']);
});

test('planWhen: start time and label for the time column', () => {
  assert.deepEqual(P.planWhen(['Aufbau: 8 - 9 Uhr', 'Abbau: 12 Uhr']), { time: '08:00', end: '09:00', prefix: null, label: 'Aufbau' });
  assert.deepEqual(P.planWhen(['Aufbau Team 1: 8 Uhr', '@Team: Material bereits vor Ort!!']), { time: '08:00', end: null, prefix: null, label: 'Aufbau' });
  assert.deepEqual(P.planWhen(['19.30 - 21 Uhr']), { time: '19:30', end: '21:00', prefix: null, label: null });
  assert.deepEqual(P.planWhen(['Abbau: 0.30 Uhr']), { time: '00:30', end: null, prefix: null, label: 'Abbau' });
  assert.deepEqual(P.planWhen(['Aufbau Deko: bis 11 Uhr']), { time: '11:00', end: null, prefix: 'bis', label: 'Aufbau' });
  assert.deepEqual(P.planWhen(['Abbau: ab 17 Uhr']), { time: '17:00', end: null, prefix: 'ab', label: 'Abbau' });
  assert.deepEqual(P.planWhen(['Umbau: 16 - 19 Uhr', 'Leergut hinter Vorhang']), { time: '16:00', end: '19:00', prefix: null, label: 'Umbau' });
  assert.deepEqual(P.planWhen(['Aufbau Barhocker & Deko : 10 Uhr']), { time: '10:00', end: null, prefix: null, label: 'Aufbau' });
  assert.deepEqual(P.planWhen(['KW 45-46']), { time: null, end: null, prefix: null, label: null });
  assert.deepEqual(P.planWhen(['Aufbau: nach Aufbau gedatec']), { time: null, end: null, prefix: null, label: 'Aufbau' });
  assert.deepEqual(P.planWhen([]), { time: null, end: null, prefix: null, label: null });
});

test('planGuessAction and planEventName', () => {
  assert.equal(P.planGuessAction(['Aufbau: 9 - 14 Uhr', 'Abbau: 0.30 Uhr']), 'Aufbau');
  assert.equal(P.planGuessAction(['Abbau: 8 - 11 Uhr']), 'Abbau');
  assert.equal(P.planGuessAction(['Umbau: 16 - 19 Uhr']), 'Umbau');
  assert.equal(P.planGuessAction([]), 'Aufbau');
  assert.equal(P.planEventName({ title: 'Networking', venue: 'Estrel' }), 'Networking');
  assert.equal(P.planEventName({ title: '4 Sitzhocker Hollis', venue: 'Messe Berlin' }), 'Messe Berlin');
});

test('planShiftName: venue + event, never the first equipment line', () => {
  assert.equal(P.planShiftName({ venue: 'Estrel', title: 'Networking' }), 'Estrel – Networking');
  assert.equal(P.planShiftName({ venue: 'Estrel', title: '4 STB weiß', location: ['Sonnenallee 225', '12057 Berlin', 'Kunde AG'] }, ' · '), 'Estrel · Kunde AG');
  assert.equal(P.planShiftName({ venue: 'Messe Berlin', title: '4 Sitzhocker Hollis' }), 'Messe Berlin');
  assert.equal(P.planShiftName({ title: 'Gala' }), 'Gala');
  assert.equal(P.planShiftName({ venue: 'Estrel', title: '50. Geburtstag Müller' }), 'Estrel – 50. Geburtstag Müller'); // a number without quantity is no equipment
});

test('planShiftRow → planShiftFromDb round trip keeps planDiff stable', () => {
  const s = { date: '2026-11-03', sort: 2, key: 'k', venue: 'Messe', location: ['Messedamm 22', '14055 Berlin'], title: 'Teambox',
    details: ['7 Barhocker'], wann: ['Aufbau: 8 Uhr', 'Abbau: 12 Uhr'], ap: 'Ilka', notes: ['BAR PL XXX'], color: null,
    open: [{ role: 'AL', count: 1, note: null }], people: [{ name: 'Anna', role: 'AL', note: null }] };
  const row = P.planShiftRow(s, 'w1', 'neu');
  assert.equal(row.wann, 'Aufbau: 8 Uhr\nAbbau: 12 Uhr');
  assert.equal(row.change_status, 'neu');
  const back = P.planShiftFromDb(Object.assign({ id: 'x', plan_assignments: [{ name: 'Anna', role: 'AL', note: null, user_id: 'u1' }] }, row));
  assert.deepEqual(P.planDiff([back], [s]).status, [null]);
  // jsonb returns object keys in its own order ({count, note, role}) → must still count as unchanged
  back.open = [{ count: 1, note: null, role: 'AL' }];
  assert.deepEqual(P.planDiff([back], [s]).status, [null]);
});

test('planShiftRow stores the resolved PL (ap_user_id)', () => {
  const s = { date: '2026-11-03', sort: 0, key: 'k', venue: 'Messe', location: [], title: 'T', details: [], wann: [], ap: 'Ilka', notes: [], color: null, open: [], people: [] };
  assert.equal(P.planShiftRow(Object.assign({ apUserId: 'u9' }, s), 'w', null).ap_user_id, 'u9');
  assert.equal(P.planShiftRow(s, 'w', null).ap_user_id, null);
});

const fixture = name => { const f = `${__dirname}/../_fixtures/${name}.json`; return fs.existsSync(f) ? require(f) : null; };

for (const [name, kw, start, end, minShifts] of [
  ['kw42', 42, '2026-10-12', '2026-10-18', 40], ['kw43', 43, '2026-10-19', '2026-10-25', 30],
  ['kw44', 44, '2026-10-26', '2026-11-01', 18], ['kw45', 45, '2026-11-02', '2026-11-08', 18],
]) {
  test(`real plan ${name}`, { skip: !fixture(name) && 'no local fixture' }, () => {
    const r = P.planParse(fixture(name));
    assert.equal(r.kw, kw);
    assert.equal(r.weekStart, start);
    assert.equal(r.weekEnd, end, 'week end comes from the day rows');
    assert.deepEqual(r.warnings, []);
    assert.ok(r.shifts.length >= minShifts, r.shifts.length + ' shifts');
    const keys = r.shifts.map(s => s.key);
    assert.equal(new Set(keys).size, keys.length, 'keys are unique');
    const all = JSON.stringify(r.shifts);
    assert.doesNotMatch(all, /\b01[5-7]\d[\s\/]?\d{6,}/, 'no mobile numbers');
    assert.doesNotMatch(all, /\+\d{2}\s?\d{6,}/, 'no international numbers');
    r.shifts.forEach(s => {
      assert.ok(s.date >= start && s.date <= end);
      assert.ok(s.venue, 'every shift has a location');
    });
  });
}

test('real plan kw42: Monday Estrel team', { skip: !fixture('kw42') && 'no local fixture' }, () => {
  const s = P.planParse(fixture('kw42')).shifts.find(x => x.date === '2026-10-12' && x.title === 'Networking');
  const roles = Object.fromEntries(s.people.map(p => [p.name, p.role]));
  assert.equal(roles['Konrad'], 'AL');
  assert.equal(roles['Emre'], 'MA');
  assert.equal(Object.values(roles).filter(r => r === 'ROCKiT').length, 4, '4 x ROCKiT');
  assert.equal(roles['Marcin'], 'Fahrer');
  assert.equal(s.ap, 'Judith');
});

test('real plan kw45: open slots and colours', { skip: !fixture('kw45') && 'no local fixture' }, () => {
  const r = P.planParse(fixture('kw45'));
  const teambox = r.shifts.find(x => x.title === 'Teambox');
  assert.deepEqual(teambox.open.map(o => o.count + ' ' + o.role), ['1 AL', '1 MA']);
  assert.equal(r.shifts.find(x => x.title === 'Inventur Stoffe').color, '#fcd5b4');
});

test('planMatchPerson: the AP column (role PL) only matches PL, Admin or Buchhaltung', () => {
  const users = [
    { id: 'm1', full_name: 'Sabine Muster', role: 'MA' },
    { id: 'p1', full_name: 'Ilka Beispiel', role: 'PL' },
    { id: 'a1', full_name: 'Svenja Chef', role: 'Admin' },
  ];
  assert.equal(P.planMatchPerson({ name: 'Sabine', role: 'PL' }, users, {}).userId, null);
  assert.equal(P.planMatchPerson({ name: 'Ilka', role: 'PL' }, users, {}).userId, 'p1');
  assert.equal(P.planMatchPerson({ name: 'Svenja', role: 'PL' }, users, {}).userId, 'a1');
  assert.equal(P.planMatchPerson({ name: 'Sabine', role: 'MA' }, users, {}).userId, 'm1');
  assert.equal(P.planMatchPerson({ name: 'Sabine', role: 'PL' }, users, { sabine: 'm1' }).userId, null, 'an alias to an MA never makes them the PL');
});

// Bug-fix round: duplicate keys, aliases, PL aliases, fingerprint, ISO week

const mkS = (key, extra) => Object.assign({ key, date: '2026-11-03', venue: 'Messe', title: 'Bar', wann: ['8 Uhr'], people: [],
  open: [], ap: null, details: [], location: [], notes: [] }, extra);
const ppl = (...names) => names.map(n => ({ name: n, role: 'MA' }));

test('planDiff: first of two same-key rows disappears → the second is matched, not "entfällt"', () => {
  const k = '2026-11-03|messe|bar';
  const old = [mkS(k, { wann: ['Aufbau: 8 Uhr'], people: ppl('Anna') }), mkS(k + '#2', { wann: ['Abbau: 22 Uhr'], people: ppl('Bert') })];
  // New upload: only the Abbau row is left and is now numbered k
  const neu = [mkS(k, { wann: ['Abbau: 22 Uhr'], people: ppl('Bert') })];
  const d = P.planDiff(old, neu);
  assert.deepEqual(d.status, [null]);
  assert.deepEqual(d.removed.map(s => s.people[0].name), ['Anna']);
  assert.equal(d.matched[0], old[1], 'matched old shift is returned per new shift');
});

test('planDiff: same-key rows changed → matched by first wann line, then by team', () => {
  const k = '2026-11-03|messe|bar';
  const old = [mkS(k, { wann: ['Aufbau: 8 Uhr'], people: ppl('Anna') }), mkS(k + '#2', { wann: ['Abbau: 22 Uhr'], people: ppl('Bert') })];
  const neu = [mkS(k, { wann: ['Abbau: 22 Uhr'], people: ppl('Bert', 'Carl') })];
  const d = P.planDiff(old, neu);
  assert.deepEqual(d.status, ['geändert']);
  assert.deepEqual(d.removed.map(s => s.people[0].name), ['Anna']);
  const neu2 = [mkS(k, { wann: ['Abbau: 23 Uhr'], people: ppl('Bert') })];
  const d2 = P.planDiff(old, neu2);
  assert.deepEqual(d2.status, ['geändert']);
  assert.deepEqual(d2.removed.map(s => s.people[0].name), ['Anna']);
});

test('planDiff: location and notes changes are flagged', () => {
  const a = mkS('k', { location: ['Halle 1'], notes: ['BAR PL 50'] });
  assert.deepEqual(P.planDiff([a], [mkS('k', { location: ['Halle 2'], notes: ['BAR PL 50'] })]).status, ['geändert']);
  assert.deepEqual(P.planDiff([a], [mkS('k', { location: ['Halle 1'], notes: ['LeihLkw'] })]).status, ['geändert']);
  assert.deepEqual(P.planDiff([a], [mkS('k', { location: ['Halle 1'], notes: ['BAR PL 50'] })]).status, [null]);
});

test('planAliasKey: one normalisation for saving and lookup; aliases with a trailing dot match', () => {
  assert.equal(P.planAliasKey('Jonas H.'), 'jonas h');
  assert.equal(P.planAliasKey('  Jonas   H. '), 'jonas h');
  assert.equal(P.planAliasKey('Ilka', true), 'ap:ilka');
  assert.equal(P.planAliasKey('ap:Jonas H.'), 'ap:jonas h', 'stored keys keep their prefix');
  const users = [{ id: 'u4', full_name: 'Jonas Hoffmann', role: 'MA' }, { id: 'u7', full_name: 'Jonas Hase', role: 'MA' }];
  const aliases = { [P.planAliasKey('Jonas H.')]: 'u7' };
  assert.equal(P.planMatchPerson({ name: 'Jonas H.', role: 'MA' }, users, aliases).userId, 'u7');
});

test('planMatchPerson: PL aliases only point to PL/Admin/Buchhaltung; ap: keys stay apart from team names', () => {
  const users = [
    { id: 'm1', full_name: 'Sabine Muster', role: 'MA' },
    { id: 'p1', full_name: 'Sabine Chef', role: 'PL' },
    { id: 'b1', full_name: 'Bea Konto', role: 'Buchhaltung' },
  ];
  // A team alias "sabine" → MA must not make the MA the PL
  assert.equal(P.planMatchPerson({ name: 'Sabine', role: 'PL' }, users, { sabine: 'm1' }).userId, 'p1', 'MA alias ignored, the PL Sabine matches');
  // An AP alias → PL wins for the AP column, but never for a team member of the same name
  const al = { 'ap:sabine': 'p1', sabine: 'm1' };
  assert.equal(P.planMatchPerson({ name: 'Sabine', role: 'PL' }, users, al).userId, 'p1');
  assert.equal(P.planMatchPerson({ name: 'Sabine', role: 'MA' }, users, al).userId, 'm1');
  assert.equal(P.planMatchPerson({ name: 'Sabine', role: 'MA' }, users, { 'ap:sabine': 'p1' }).userId, null, 'team name ignores ap: aliases');
  // An ap: alias pointing to an MA is ignored
  assert.equal(P.planMatchPerson({ name: 'Sabine', role: 'PL' }, users, { 'ap:sabine': 'm1' }).userId, 'p1');
  // Legacy plain alias that points to a PL still works for the AP column
  assert.equal(P.planMatchPerson({ name: 'Bea', role: 'PL' }, users, { bea: 'b1' }).userId, 'b1');
});

// Minimal synthetic page for planParse: header + one day row + one shift per day
function synthPage(days) {
  const items = [], hlines = [];
  const col = { Datum: 10, Was: 100, Wann: 200, Wer: 300, AP: 400 };
  Object.keys(col).forEach(k => items.push({ s: k, x: col[k], y: 10, h: 10 }));
  let y = 30;
  hlines.push({ x0: 10, x1: 450, y });
  days.forEach(([label, venue]) => {
    items.push({ s: label, x: 12, y: y + 3, h: 10 }); y += 20; hlines.push({ x0: 10, x1: 450, y });
    items.push({ s: venue, x: 12, y: y + 3, h: 10 }); items.push({ s: 'Event', x: 102, y: y + 3, h: 10 });
    y += 20; hlines.push({ x0: 10, x1: 450, y });
  });
  return [{ items, hlines, fills: [] }];
}

test('planParse: a plan starting on Sunday takes the ISO week most of its days fall in', () => {
  const r = P.planParse(synthPage([['Sonntag 01.11.26', 'A'], ['Montag 02.11.26', 'B'], ['Dienstag 03.11.26', 'C'], ['Mittwoch 04.11.26', 'D']]));
  assert.deepEqual(r.warnings, []);
  assert.equal(r.weekStart, '2026-11-01');
  assert.equal(r.kw, 45);
  assert.equal(r.year, 2026);
});

test('planUnassigned: users taken off a matched shift are listed; moved-in and new shifts are not', () => {
  const u = (n, id) => ({ name: n, role: 'MA', userId: id });
  const old = [mkS('a', { people: [u('Anna', 'ua'), u('Bert', 'ub')] }), mkS('b', { date: '2026-11-04', venue: 'Estrel', people: [u('Carl', 'uc')] })];
  const neu = [mkS('a', { people: [u('Anna', 'ua'), u('Dora', 'ud')] }), mkS('c', { people: [u('Bert', 'ub')] })];
  const d = P.planDiff(old, neu);
  assert.deepEqual(P.planUnassigned(neu, d), [{ date: '2026-11-03', venue: 'Messe', title: 'Bar', user_ids: ['ub'], kind: 'unassigned' }]);
});

test('planPickExistingWeek: same KW wins, otherwise the stored week the plan overlaps most', () => {
  const parsed = { year: 2026, kw: 45, weekStart: '2026-11-01', weekEnd: '2026-11-08' };
  const weeks = [
    { id: 'a', year: 2026, kw: 44, week_start: '2026-11-01', week_end: '2026-11-07' },
    { id: 'b', year: 2026, kw: 43, week_start: '2026-10-19', week_end: '2026-10-25' },
  ];
  assert.equal(P.planPickExistingWeek(weeks, parsed).id, 'a', 'stored under the old start-date KW');
  assert.equal(P.planPickExistingWeek(weeks.concat([{ id: 'c', year: 2026, kw: 45, week_start: '2026-11-02', week_end: '2026-11-08' }]), parsed).id, 'c');
  assert.equal(P.planPickExistingWeek([weeks[1]], parsed), null);
  assert.equal(P.planPickExistingWeek([], parsed), null);
  // the previous week touching only the plan's leading Sunday is a different week
  assert.equal(P.planPickExistingWeek([{ id: 'd', year: 2026, kw: 44, week_start: '2026-10-26', week_end: '2026-11-01' }], parsed), null);
});

test('planCellLines: pieces of one word (formatting change mid-word) are joined without a space', () => {
  const it = (s, x, w) => ({ s, x, y: 100, w, h: 8 });
  assert.deepEqual(P.planCellLines([it('3 Holz', 0, 20), it('hoch', 19.95, 12), it('tisch Rhodos', 31.97, 30)]), ['3 Holzhochtisch Rhodos']);
  assert.deepEqual(P.planCellLines([it('B', 0, 5), it('azaar', 4.95, 20)]), ['Bazaar']);
  // a real gap or an explicit space keeps the words apart
  assert.deepEqual(P.planCellLines([it('2 Bar', 0, 20), it('weiß', 23, 15)]), ['2 Bar weiß']);
  assert.deepEqual(P.planCellLines([it('10 Stehtisch ', 0, 40), it('Kris', 40, 12)]), ['10 Stehtisch Kris']);
});

test('real plans: no words torn apart in the material lists', { skip: !fixture('kw42') && 'no local fixture' }, () => {
  const all = ['kw42', 'kw43', 'kw45'].map(k => JSON.stringify(P.planParse(fixture(k)).shifts)).join(' ');
  assert.match(all, /3 Holzhochtisch Rhodos/);
  assert.match(all, /Brückenhochtisch/);
  assert.match(all, /Bazaar/);
  assert.doesNotMatch(all, /Holz hoch tisch|B azaar/);
});

test('planShiftHeading / planMaterialLines: a Was cell that starts with equipment has no heading', () => {
  const s = { title: '7 Loungesessel Cube dunkelblau', venue: 'Estrel', details: '3 Loungetisch Stockholm schwarz Duo',
    location: 'Sonnenallee 225\n12057 Berlin\nEstrel Saal\nKunde GmbH' };
  // the room/customer lines after the postcode replace the equipment line
  assert.equal(P.planShiftHeading(s), 'Estrel Saal · Kunde GmbH');
  // and the equipment line is the first material line again
  assert.deepEqual(P.planMaterialLines(s), ['7 Loungesessel Cube dunkelblau', '3 Loungetisch Stockholm schwarz Duo']);
  // parser shape (arrays) works the same, without a postcode there is no heading
  assert.equal(P.planShiftHeading({ title: '1 Bar weiß klein', location: ['WECC'], details: [] }), '');
  assert.deepEqual(P.planMaterialLines({ title: '1 Bar weiß klein', details: [] }), ['1 Bar weiß klein']);
  // real headings stay ("1. OG" is a floor, not a quantity)
  const h = { title: 'CH II', details: 'Barbereich\n3 Stehtisch Kris weiß', location: 'Sonnenallee 225\n12057 Berlin\nBVL' };
  assert.equal(P.planShiftHeading(h), 'CH II');
  assert.deepEqual(P.planMaterialLines(h), ['Barbereich', '3 Stehtisch Kris weiß']);
  assert.equal(P.planShiftHeading({ title: '1. OG', location: [] }), '1. OG');
});

test('planMaterialLines: the title heads the first room of a list grouped by rooms', () => {
  const s = { title: 'Foyer 4', details: ['4 Glasbowl', 'CH II | Bühne', '2 STB weiß + Verblendung', 'CH II', '16 STB weiß'].join('\n') };
  assert.deepEqual(P.planMaterialLines(s), ['Foyer 4', '4 Glasbowl', 'CH II | Bühne', '2 STB weiß + Verblendung', 'CH II', '16 STB weiß']);
  // no room headings in the list: the title is the event, not a room
  assert.deepEqual(P.planMaterialLines({ title: 'Hochzeit', details: ['20 Stuhl Clara', '4 Tisch rund'] }), ['20 Stuhl Clara', '4 Tisch rund']);
});

test('planShiftOrder / nextOwnShift: date, then time, untimed last, today long past dropped', () => {
  const now = new Date(2026, 9, 29, 15, 0); // Wed 29.10. 15:00 local
  const s = (date, wann, sort) => ({ date, wann, sort });
  const past = s('2026-10-29', 'Aufbau: 12 Uhr', 1);       // a later shift (13.30) has started → dropped
  const recent = s('2026-10-29', 'Abbau: 13.30 Uhr', 2);   // 1.5 h ago → stays
  const untimed = s('2026-10-29', 'Aufbau: im Zuge Abbau', 0);
  const later = s('2026-10-29', 'Abbau: 18 Uhr', 3);
  const tomorrow = s('2026-10-30', 'Aufbau: 8 Uhr', 0);
  assert.deepEqual(P.planShiftOrder([tomorrow, untimed, later, past, recent], now), [recent, later, untimed, tomorrow]);
  assert.equal(P.nextOwnShift([tomorrow, untimed], now), untimed);
  assert.equal(P.nextOwnShift([], now), null);
  // a shift without time stays all day; yesterday's shift more than 12 h after its start is not "next"
  assert.deepEqual(P.planShiftOrder([s('2026-10-28', 'Aufbau: 9 Uhr', 0), untimed], now), [untimed]);
});

test('planShiftOrder keepStarted: "Meine Schichten" keeps all of today, the start-page card drops a started one once the next starts', () => {
  const now = new Date(2026, 9, 29, 15, 0);
  const past = { date: '2026-10-29', wann: 'Aufbau: 8 Uhr', sort: 1 };
  const later = { date: '2026-10-29', wann: 'Abbau: 18 Uhr', sort: 2 };
  assert.deepEqual(P.planShiftOrder([later, past], now, true), [past, later]);
  assert.deepEqual(P.planShiftOrder([later, past], now), [past, later]);
  assert.deepEqual(P.planShiftOrder([later, past], new Date(2026, 9, 29, 18, 0)), [later]);
});

test('planShiftOrder: times before 4:00 are the night after the listed day', () => {
  const s = (wann) => ({ date: '2026-10-29', wann, sort: 0 });
  const night = s('Abbau: 0.30 Uhr'), morning = s('Aufbau: 9 Uhr');
  // sorted after the day's shifts …
  assert.deepEqual(P.planShiftOrder([night, morning], new Date(2026, 9, 29, 7, 0)), [morning, night]);
  // … and still upcoming in the afternoon of the listed day
  assert.deepEqual(P.planShiftOrder([night], new Date(2026, 9, 29, 15, 0)), [night]);
});

test('planEventName: equipment title → event line after room in the location, never a hall', () => {
  const loc = (...tail) => ['Musterallee 1', '12345 Berlin', ...tail];
  assert.equal(P.planEventName({ title: '4 STB weiß', venue: 'Estrel', location: loc('Showtheater', 'Zahnärztetag XY') }), 'Zahnärztetag XY');
  assert.equal(P.planEventName({ title: '10 Stehtischdeko', venue: 'Estrel', location: loc('Bar', 'Verband | Abendempfang') }), 'Verband | Abendempfang');
  assert.equal(P.planEventName({ title: '2 Sitzelement Ecke', venue: 'Kunde GmbH', location: loc('Halle 1 | Sektor B') }), 'Kunde GmbH');
  assert.equal(P.planEventName({ title: '34 Stuhl weiß', venue: 'Hotel', location: loc() }), 'Hotel');
  assert.equal(P.planEventName({ title: '34 Stuhl weiß', venue: 'Hotel' }), 'Hotel');
  // DB shape: location as one string with line breaks
  assert.equal(P.planEventName({ title: '7 Sessel', venue: 'Estrel', location: 'Musterallee 1\n12345 Berlin\nSaal\nFirmenfeier' }), 'Firmenfeier');
});

test('planEventName: room, booth and work-step titles → event line from the location; real titles stay', () => {
  const loc = (...tail) => ['Musterallee 1', '12345 Berlin', ...tail];
  const ev = (title, location, venue) => P.planEventName({ title, venue: venue || 'Estrel', location });
  assert.equal(ev('Saal Europa', loc('Fachkongress')), 'Fachkongress');
  assert.equal(ev('CH II', loc('Fachkongress')), 'Fachkongress');
  assert.equal(ev('CH I | Bar', loc('CH I & Foyers', 'Firma X')), 'Firma X');
  assert.equal(ev('Stand 20 | Beispiel GmbH', loc('Foyer 3', 'Messe Y')), 'Messe Y');
  assert.equal(ev('Foyer 4 (bis 18.30 Uhr)', loc('Verband')), 'Verband');
  assert.equal(ev('Auditorium (bis 16 Uhr)', loc('Verband')), 'Verband');
  assert.equal(ev('Apollo Saal', loc('Tagung')), 'Tagung');
  assert.equal(ev('Abbau', loc('CH II', 'Fachkongress')), 'Fachkongress');
  assert.equal(ev('Umstellen:', loc('CH II', 'Fachkongress')), 'Fachkongress');
  // No event line in the location → keep the title as before
  assert.equal(ev('Apollo Saal', loc(), 'Verein'), 'Apollo Saal');
  assert.equal(ev('Stand 421', loc('Bazaar', 'Halle 17'), 'Messe Berlin'), 'Stand 421');
  // Real event titles are never replaced
  assert.equal(ev('Empfang', loc('Meisterkoch-Gala')), 'Empfang');
  assert.equal(ev('Networking', loc('Saal', 'Kongress')), 'Networking');
});

test('planEventName: delivery notes and the warehouse are no event lines', () => {
  const loc = (...tail) => ['Musterallee 1', '12345 Berlin', ...tail];
  assert.equal(P.planEventName({ title: '2 Toilettendeko', venue: 'Kunde', location: loc('Anlieferung über Hinterhof 6!!') }), 'Kunde');
  assert.equal(P.planEventName({ title: 'Inventur', venue: 'PL', location: loc('entfällt!') }), 'Inventur');
  assert.equal(P.planEventName({ title: '1 STB weiß', venue: 'Estrel', location: loc('PL Lager') }), 'Estrel');
});

// Calendar export
const icsShift = extra => Object.assign({
  id: 'x1', key: '2026-10-30|estrel|4 stb weiß', date: '2026-10-30', venue: 'Estrel', title: '4 STB weiß',
  location: 'Musterallee 1\n12345 Berlin\nShowtheater\nZahnärztetag XY', wann: 'Aufbau: 8 Uhr',
  plan_assignments: [{ user_id: 'me', name: 'Ich', role: 'AL' }, { user_id: 'u2', name: 'Bert', role: 'MA' }],
}, extra);
const icsEvents = ics => ics.split('BEGIN:VEVENT').slice(1).map(e => e.split('END:VEVENT')[0]);

test('planIcs: calendar with one event per shift, CRLF lines, stable UID from the plan key', () => {
  const ics = P.planIcs([icsShift()], 'me', '20261029T120000Z');
  assert.match(ics, /^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\n/);
  assert.match(ics, /END:VCALENDAR\r\n$/);
  assert.ok(!/[^\r]\n/.test(ics), 'every line ends with CRLF');
  const [ev] = icsEvents(ics);
  assert.match(ev, /\r\nSUMMARY:Aufbau – Zahnärztetag XY\r\n/);
  assert.match(ev, /\r\nDTSTART;TZID=Europe\/Berlin:20261030T080000\r\n/);
  assert.ok(!/DTEND/.test(ev), 'no end time in the plan → no DTEND');
  assert.ok(ev.includes('\r\nLOCATION:Estrel\\, Musterallee 1\\, 12345 Berlin\r\n'));
  assert.ok(ev.includes('\r\nDESCRIPTION:Aufbau: 8 Uhr\\nRolle: AL\r\n'));
  assert.match(ev, /\r\nDTSTAMP:20261029T120000Z\r\n/);
  // Same plan key → same UID even when the shift id changes with a new upload
  const uid = /UID:(.+)\r\n/.exec(ev)[1];
  const again = icsEvents(P.planIcs([icsShift({ id: 'other' })], 'me', '20261029T120000Z'))[0];
  assert.equal(/UID:(.+)\r\n/.exec(again)[1], uid);
  const otherKey = icsEvents(P.planIcs([icsShift({ key: '2026-10-31|estrel|x' })], 'me', '20261029T120000Z'))[0];
  assert.notEqual(/UID:(.+)\r\n/.exec(otherKey)[1], uid);
});

test('planIcs: end times, night shifts and shifts without a start time', () => {
  const ev = w => icsEvents(P.planIcs([icsShift({ wann: w })], 'me', '20261029T120000Z'))[0];
  assert.match(ev('Aufbau: 9 - 14 Uhr'), /DTSTART;TZID=Europe\/Berlin:20261030T090000\r\nDTEND;TZID=Europe\/Berlin:20261030T140000\r\n/);
  // Before 4:00 → the night after the listed day
  assert.match(ev('Abbau: 0.30 Uhr'), /DTSTART;TZID=Europe\/Berlin:20261031T003000\r\n/);
  assert.match(ev('Abbau: 22 - 2 Uhr'), /DTSTART;TZID=Europe\/Berlin:20261030T220000\r\nDTEND;TZID=Europe\/Berlin:20261031T020000\r\n/);
  // No time, or only a deadline ("bis 16 Uhr") → all-day entry
  assert.match(ev(''), /DTSTART;VALUE=DATE:20261030\r\nDTEND;VALUE=DATE:20261031\r\n/);
  assert.match(ev('Aufbau: bis 16 Uhr'), /DTSTART;VALUE=DATE:20261030\r\n/);
});

test('planWithoutProtocol: shifts of the window without a protocol of the same day and event name', () => {
  const sh = (date, title, extra) => Object.assign({ id: date + title, date, venue: 'Estrel', title, location: [], wann: ['Aufbau: 8 Uhr'], sort: 1,
    people: [{ name: 'Anna', role: 'AL' }] }, extra);
  const shifts = [
    sh('2026-10-29', 'Gala Nord'), sh('2026-10-29', 'Messe Süd'), sh('2026-10-20', 'Alt'), sh('2026-10-14', 'Zu alt'),
    sh('2026-10-31', 'Morgen'), sh('2026-10-28', 'Gala Nord'), sh('2026-10-28', 'Gala Nord', { id: 'dup' })
  ];
  const protocols = [{ date: '2026-10-29', event: '  gala NORD ' }, { date: '2026-10-27', event: 'Alt' }];
  const out = P.planWithoutProtocol(shifts, protocols, '2026-10-16', '2026-10-30');
  // 29.10. Gala is covered (case/space-insensitive); "Alt" has a protocol on another day only; out of window and future dropped;
  // two plan rows of one event and day count once; newest first
  assert.deepEqual(out.map(s => s.date + ' ' + s.title), ['2026-10-29 Messe Süd', '2026-10-28 Gala Nord', '2026-10-20 Alt']);
  assert.equal(out[1].id, '2026-10-28Gala Nord');
  assert.equal(out[1].count, 2, 'two plan rows of that event and day');
  assert.deepEqual(P.planWithoutProtocol([], [], '2026-10-16', '2026-10-30'), []);
});

test('planSplitWaived: entries marked "Kein Protokoll nötig" move out of the open list, by date and event', () => {
  const sh = (date, title) => ({ id: date + title, date, venue: 'Estrel', title, location: [], wann: [], people: [] });
  const open = [sh('2026-11-12', 'Dt. Post Betriebsräte'), sh('2026-11-08', 'Stand 421'), sh('2026-11-08', 'Stand 502')];
  assert.equal(P.planEventKey(open[0]), 'dt. post betriebsräte');
  const r = P.planSplitWaived(open, [{ date: '2026-11-08', event_key: 'stand 421' }, { date: '2026-11-09', event_key: 'stand 502' }]);
  assert.deepEqual(r.open.map(s => s.title), ['Dt. Post Betriebsräte', 'Stand 502'], 'same event on another day stays open');
  assert.deepEqual(r.waived.map(s => s.title), ['Stand 421']);
  assert.deepEqual(P.planSplitWaived(open, null).open.length, 3);
  assert.deepEqual(P.planSplitWaived(null, []), { open: [], waived: [] });
});

test('planWithoutProtocol: shifts without an AL need no protocol', () => {
  const shifts = [
    { id: 'a', date: '2026-10-29', venue: 'Lager', title: 'Inventur', location: [], wann: [], people: [{ name: 'Bert', role: 'MA' }] },
    { id: 'b', date: '2026-10-29', venue: 'Halle', title: 'Gala', location: [], wann: [], people: [] },
    { id: 'c', date: '2026-10-29', venue: 'Hotel', title: 'Empfang', location: [], wann: [], people: [{ name: 'Anna', role: 'AL' }] }
  ];
  assert.deepEqual(P.planWithoutProtocol(shifts, [], '2026-10-16', '2026-10-30').map(s => s.id), ['c']);
});

test('planWithoutProtocol: tolerant matching of protocol names (shared words, small typos, generic words ignored)', () => {
  const loc = (...tail) => ['Musterallee 1', '12345 Berlin', ...tail];
  const al = [{ name: 'Anna', role: 'AL' }];
  const sh = (id, title, location) => ({ id, date: '2026-10-28', venue: 'Estrel', title, location, wann: [], people: al });
  const shifts = [
    sh('typo', 'Saal Europa', loc('Saal Europa', 'Tierärtzekongress')),
    sh('short', 'Foyer 3', loc('Foyer 3', 'DGT Kongress')),
    sh('part', '6 Rollbuffet', loc('CH I', 'Lifeplus | AVA')),
    sh('loc', 'Deko in allen Bereichen', loc('Zahnmedizin-Forum')),
    sh('generic', 'Foyer 4', loc('XYZ Kongress')),
    sh('venueOnly', 'CH II', loc('Andere Messe'))
  ];
  const protocols = [
    { date: '2026-10-28', event: 'Tierärztekongress/DGT' },
    { date: '2026-10-28', event: 'Estrel lifeplus (Schnellumbau)' },
    { date: '2026-10-28', event: 'Zahnmedizin Forum' },
    { date: '2026-10-28', event: 'ABC Kongress' }
  ];
  // Typo "Tierärtze" vs "Tierärzte", short "DGT", "Lifeplus" inside a longer name and the location's event line all match;
  // "Kongress" alone and the venue name "Estrel" are too generic to count
  assert.deepEqual(P.planWithoutProtocol(shifts, protocols, '2026-10-16', '2026-10-30').map(s => s.id).sort(), ['generic', 'venueOnly']);
});

test('planAlUserId: the registered AL of a shift row, else null', () => {
  assert.equal(P.planAlUserId({ plan_assignments: [{ role: 'MA', user_id: 'm' }, { role: 'AL', user_id: 'a' }] }), 'a');
  assert.equal(P.planAlUserId({ plan_assignments: [{ role: 'AL', user_id: null }, { role: 'MA', user_id: 'm' }] }), null);
  assert.equal(P.planAlUserId({}), null);
});

test('planIcs: escapes text and folds long lines at 75 bytes', () => {
  const long = 'Sehr lange Veranstaltung mit Umlauten äöü; Komma, und noch viel mehr Text bis die Zeile umbricht';
  const ics = P.planIcs([icsShift({ title: long })], 'me', '20261029T120000Z');
  assert.ok(ics.split('\r\n').every(l => Buffer.byteLength(l, 'utf8') <= 75), 'no line longer than 75 bytes');
  const unfolded = ics.replace(/\r\n /g, '');
  assert.ok(unfolded.includes('SUMMARY:Aufbau – Sehr lange Veranstaltung mit Umlauten äöü\\; Komma\\, und noch'));
});

// Bug round 2026-10-30
// One synthetic shift row: cells as arrays of lines (Datum | Was | Wann | Wer | AP)
function synthShift(datum, was, wann, wer, ap) {
  const items = [], hlines = [];
  const col = { Datum: 10, Was: 100, Wann: 200, Wer: 300, AP: 400 };
  Object.keys(col).forEach(k => items.push({ s: k, x: col[k], y: 10, h: 10 }));
  hlines.push({ x0: 10, x1: 450, y: 30 });
  items.push({ s: 'Montag 02.11.26', x: 12, y: 33, h: 10 });
  hlines.push({ x0: 10, x1: 450, y: 50 });
  const cells = [datum, was, wann, wer, ap], n = Math.max(...cells.map(c => c.length));
  cells.forEach((lines, c) => lines.forEach((s, i) => items.push({ s, x: Object.values(col)[c] + 2, y: 53 + i * 12, h: 10 })));
  hlines.push({ x0: 10, x1: 450, y: 53 + n * 12 + 4 });
  return [{ items, hlines, fills: [] }];
}

test('planParse: phone numbers in venue, title and AP are stripped before the key is built', () => {
  const r = P.planParse(synthShift(['Estrel, 0170 1234567', 'Musterallee 1'], ['Gala Nord, 0152/7654321', 'Tische'], ['Aufbau: 8 Uhr'], ['Anna (AL)'], ['Sabine Muster, +49 170 1234567']));
  assert.equal(r.shifts.length, 1);
  const s = r.shifts[0];
  assert.equal(s.venue, 'Estrel');
  assert.equal(s.title, 'Gala Nord');
  assert.equal(s.ap, 'Sabine Muster');
  assert.equal(s.key, '2026-11-02|estrel|gala nord');
  assert.doesNotMatch(JSON.stringify(s), /\d{7}/);
});

test('planStripPhones: more notations (+49 (0) …, (0170) …, 0170.…) but never times or dates', () => {
  assert.equal(P.planStripPhones('Max Muster, +49 (0) 170 1234567'), 'Max Muster');
  assert.equal(P.planStripPhones('Max Muster (0170) 1234567'), 'Max Muster');
  assert.equal(P.planStripPhones('Max Muster 0170.1234567'), 'Max Muster');
  assert.equal(P.planStripPhones('Max Muster 0170-1234567'), 'Max Muster');
  assert.equal(P.planStripPhones('Aufbau: 08 - 16 Uhr'), 'Aufbau: 08 - 16 Uhr');
  assert.equal(P.planStripPhones('Abbau: 0.30 - 8.30 Uhr'), 'Abbau: 0.30 - 8.30 Uhr');
  assert.equal(P.planStripPhones('01.11.26 - 05.11.2026'), '01.11.26 - 05.11.2026');
  assert.equal(P.planStripPhones('2 x Zenjob (8.30 - 16.30 Uhr)'), '2 x Zenjob (8.30 - 16.30 Uhr)');
});

test('planDiff: a changed note of a person ("ab 14 Uhr" → "ab 15 Uhr") marks the shift as changed', () => {
  const mk = note => ({ key: 'a', wann: ['8 Uhr'], people: [{ name: 'Mats', role: 'MA', note }], open: [], ap: 'X', details: [] });
  assert.deepEqual(P.planDiff([mk('ab 14 Uhr')], [mk('ab 15 Uhr')]).status, ['geändert']);
  assert.deepEqual(P.planDiff([mk('ab 14 Uhr')], [mk('ab 14 Uhr')]).status, [null]);
  assert.deepEqual(P.planDiff([mk(null)], [mk(undefined)]).status, [null]);
});

test('planWithoutProtocol: function words and generic event nouns do not tie a protocol to an event', () => {
  const al = [{ name: 'Anna', role: 'AL' }];
  const sh = (id, title) => ({ id, date: '2026-10-28', venue: 'Estrel', title, location: [], wann: [], people: al });
  const run = (title, event) => P.planWithoutProtocol([sh('x', title)], [{ date: '2026-10-28', event }], '2026-10-16', '2026-10-30').length;
  assert.equal(run('Sommerfest zum Jahresende', 'Eroeffnung zum Sommer'), 1, 'only "zum" shared');
  assert.equal(run('Bar Aufbau', 'Bar Sommerfest'), 1, 'only "Bar" shared');
  assert.equal(run('Weihnachtsfeier Gala', 'Gala Dinner'), 1, 'only generic nouns shared');
  assert.equal(run('Sommerfest Nord', 'Sommerfest Ost'), 0, 'a distinctive word still matches');
});

test('planWhen: "24 Uhr" is midnight (00:00), no invalid ICS time', () => {
  assert.equal(P.planWhen(['Abbau: 24 Uhr']).time, '00:00');
  assert.equal(P.planWhen(['Abbau: 22 - 24 Uhr']).end, '00:00');
  const ev = w => icsEvents(P.planIcs([icsShift({ wann: w })], 'me', '20261029T120000Z'))[0];
  assert.match(ev('Abbau: 24 Uhr'), /DTSTART;TZID=Europe\/Berlin:20261031T000000\r\n/);
  assert.match(ev('Abbau: 22 - 24 Uhr'), /DTSTART;TZID=Europe\/Berlin:20261030T220000\r\nDTEND;TZID=Europe\/Berlin:20261031T000000\r\n/);
  assert.doesNotMatch(ev('Abbau: 24 Uhr'), /T24/);
});

test('planWhen: en dash and em dash work as range separator', () => {
  assert.deepEqual(P.planWhen(['Aufbau: 8 – 16 Uhr']), { time: '08:00', end: '16:00', prefix: null, label: 'Aufbau' });
  assert.deepEqual(P.planWhen(['Aufbau: 8 — 16 Uhr']), { time: '08:00', end: '16:00', prefix: null, label: 'Aufbau' });
  assert.deepEqual(P.planWhen(['19.30–21 Uhr']), { time: '19:30', end: '21:00', prefix: null, label: null });
});

test('planMatchPerson: an alias to a deactivated user is ignored', () => {
  const users = [{ id: 'u1', full_name: 'Konrad Nowak', role: 'AL' }, { id: 'u2', full_name: 'Alt Kollege', role: 'MA', is_active: false }];
  assert.equal(P.planMatchPerson({ name: 'Konrad', role: 'AL' }, users, { konrad: 'u2' }).userId, 'u1');
  assert.equal(P.planMatchPerson({ name: 'Foo', role: 'MA' }, users, { foo: 'u2' }).userId, null);
  assert.equal(P.planMatchPerson({ name: 'Foo', role: 'MA' }, users, { foo: 'u1' }).userId, 'u1', 'active alias still works');
});

test('planEventName: "Stand up Gala" is an event, "Stand 20" / "Stand 421" stay booths', () => {
  const loc = (...tail) => ['Musterallee 1', '12345 Berlin', ...tail];
  assert.equal(P.planEventName({ title: 'Stand up Gala', venue: 'Estrel', location: loc('Saal', 'Kongress X') }), 'Stand up Gala');
  assert.equal(P.planEventName({ title: 'Stand 20 | Beispiel GmbH', venue: 'Estrel', location: loc('Foyer 3', 'Messe Y') }), 'Messe Y');
  assert.equal(P.planEventName({ title: 'Stand 421', venue: 'Messe Berlin', location: loc('Bazaar', 'Halle 17') }), 'Stand 421');
});

test('planShiftOrder: a shift of yesterday stays up to 12 h after its start, until my next one starts', () => {
  const night = { date: '2026-10-29', wann: 'Abbau: 0.30 Uhr', sort: 0 };
  const today = { date: '2026-10-30', wann: 'Aufbau: 9 Uhr', sort: 1 };
  assert.deepEqual(P.planShiftOrder([night, today], new Date(2026, 9, 30, 0, 10)), [night, today]);
  assert.deepEqual(P.planShiftOrder([night, today], new Date(2026, 9, 30, 1, 0), true), [night, today]);
  assert.deepEqual(P.planShiftOrder([night, today], new Date(2026, 9, 30, 2, 31)), [night, today]);
  assert.deepEqual(P.planShiftOrder([night, today], new Date(2026, 9, 30, 9, 0)), [today], 'next shift started');
  assert.deepEqual(P.planShiftOrder([night], new Date(2026, 9, 30, 12, 31)), [], '12 h over');
  // an evening shift of yesterday still runs after midnight
  const evening = { date: '2026-10-29', wann: 'Abbau: 22 Uhr', sort: 0 };
  assert.deepEqual(P.planShiftOrder([evening, today], new Date(2026, 9, 30, 0, 10)), [evening, today]);
  assert.deepEqual(P.planShiftOrder([evening], new Date(2026, 9, 30, 10, 1)), []);
});

test('planShiftOrder: 12 h after the first time, or 2 h after the last one if later (Aufbau 8 Uhr + Abbau 20 Uhr)', () => {
  const merged = { date: '2026-10-29', wann: 'Aufbau: 8 Uhr\nAbbau: 20 Uhr', sort: 0 };
  const now = new Date(2026, 9, 29, 15, 0);
  assert.deepEqual(P.planShiftOrder([merged], now), [merged]);
  assert.deepEqual(P.planShiftOrder([merged], new Date(2026, 9, 29, 22, 0)), [merged], '2 h past the last time');
  assert.deepEqual(P.planShiftOrder([merged], new Date(2026, 9, 29, 22, 1)), [], 'more than 2 h past the last time (20:00)');
  // Edib 09.12.: Abbau 9 + Abholung 11 Uhr, still there at 16:00, gone after 21:00
  const edib = { date: '2026-12-09', wann: 'Abbau: 9 Uhr\nAbholung: 11 Uhr', sort: 0 };
  assert.deepEqual(P.planShiftOrder([edib], new Date(2026, 11, 9, 16, 0)), [edib]);
  assert.deepEqual(P.planShiftOrder([edib], new Date(2026, 11, 9, 21, 1)), []);
  assert.deepEqual(P.planShiftOrder([{ date: '2026-10-29', wann: ['Aufbau: 8 Uhr', 'Abbau: 20 Uhr'], sort: 0 }], now).length, 1, 'array shape too');
});

// What changed, and renamed entries (KW 46 Stand 3 → 4: "54 Tischdeko" became "56 Tischdeko")
const full = o => Object.assign({ key: '2026-11-14|estrel|54 tischdeko', date: '2026-11-14', venue: 'Estrel', title: '54 Tischdeko',
  location: ['Sonnenallee 225', 'CH I AB', 'HWR Bachelorball'], details: [], wann: ['Aufbau: 13:30 - 15 Uhr'], ap: 'Maike', notes: ['BAR PL XXX'],
  open: [], people: [{ name: 'Hamid', role: 'Fahrer', note: 'BAR PL XXX', userId: 'u-h' }] }, o || {});

test('planDiff: a changed first line of "Was" is a change, not "entfallen" plus "neu"', () => {
  const old = [full()];
  const neu = [full({ key: '2026-11-14|estrel|56 tischdeko', title: '56 Tischdeko' })];
  const d = P.planDiff(old, neu);
  assert.deepEqual(d.status, ['geändert']);
  assert.deepEqual(d.removed, []);
  assert.deepEqual(d.fields, [['Was']]);
  assert.equal(d.matched[0], old[0]);
});

test('planDiff: a renamed entry is only paired with one at the same place and day', () => {
  const old = [full()];
  // other room: really a different entry
  let d = P.planDiff(old, [full({ key: '2026-11-14|estrel|56 tischdeko', title: '56 Tischdeko', location: ['Sonnenallee 225', 'Saal A', 'Andere VA'] })]);
  assert.deepEqual(d.status, ['neu']); assert.equal(d.removed.length, 1);
  // other day
  d = P.planDiff(old, [full({ key: '2026-11-15|estrel|56 tischdeko', date: '2026-11-15', title: '56 Tischdeko' })]);
  assert.deepEqual(d.status, ['neu']); assert.equal(d.removed.length, 1);
  // same room and day but nothing else in common (other material, other time, other people)
  d = P.planDiff(old, [full({ key: '2026-11-14|estrel|3 loungetisch acryl', title: '3 Loungetisch Acryl', wann: ['Abbau: 22 Uhr'], people: [{ name: 'Emre', role: 'MA' }] })]);
  assert.deepEqual(d.status, ['neu']); assert.equal(d.removed.length, 1);
});

test('planDiff: says which part of an entry changed', () => {
  const f = (a, b) => P.planDiff([full(a)], [full(b)]).fields[0];
  assert.deepEqual(f({}, {}), []);
  assert.deepEqual(f({}, { wann: ['Aufbau: 14 Uhr'] }), ['Wann']);
  assert.deepEqual(f({}, { people: [{ name: 'Hamid', role: 'Fahrer', note: 'BAR PL XXX' }, { name: 'Jule', role: 'MA' }] }), ['Wer']);
  assert.deepEqual(f({}, { people: [{ name: 'Hamid', role: 'AL', note: 'BAR PL XXX' }] }), ['Wer']);
  // only the vehicle number was filled in: a note, the team is the same
  assert.deepEqual(f({}, { notes: ['BAR PL 550'], people: [{ name: 'Hamid', role: 'Fahrer', note: 'BAR PL 550' }] }), ['Hinweis']);
  assert.deepEqual(f({}, { open: [{ role: 'MA', count: 2, note: null }] }), ['Offene Plätze']);
  assert.deepEqual(f({}, { ap: 'Judith' }), ['PL']);
  assert.deepEqual(f({}, { details: ['5 Kerzen'] }), ['Was']);
  assert.deepEqual(f({}, { location: ['Sonnenallee 225', 'CH I AB', 'HWR Ball'] }), ['Ort']);
  assert.deepEqual(f({}, { wann: ['Abbau'], ap: 'Judith' }), ['Wann', 'PL']);
  // unchanged and new entries carry no list
  const d = P.planDiff([full()], [full(), full({ key: 'x', date: '2026-11-16', title: 'Neu' })]);
  assert.deepEqual(d.fields, [[], []]);
});

test('planDiff: old shapes without the newer fields still compare (stored rows, tests)', () => {
  const mk = (key, wann) => ({ key, wann, people: [], open: [], ap: 'X', details: [] });
  const d = P.planDiff([mk('a', ['8 Uhr'])], [mk('a', ['9 Uhr'])]);
  assert.deepEqual(d.status, ['geändert']);
  assert.deepEqual(d.fields, [['Wann']]);
});

test('planDiff: entries without a room line are not paired just because the same person is on both', () => {
  const old = [full({ key: '2026-11-14|lager|inventur', venue: 'Lager', title: 'Inventur', location: [] })];
  const neu = [full({ key: '2026-11-14|lager|rücklauf sortieren', venue: 'Lager', title: 'Rücklauf sortieren', location: [] })];
  const d = P.planDiff(old, neu);
  assert.deepEqual(d.status, ['neu']); assert.equal(d.removed.length, 1);
  // with matching words in the title they are
  const d2 = P.planDiff(old, [full({ key: '2026-11-14|lager|inventur halle 2', venue: 'Lager', title: 'Inventur Halle', location: [] })]);
  assert.deepEqual(d2.status, ['geändert']);
});

test('planAssigned: who joined an existing entry (not the people on a brand-new one)', () => {
  const old = [full({ people: [{ name: 'Hamid', role: 'Fahrer', userId: 'u-h' }, { name: 'Jule', role: 'MA', userId: 'u-j' }] })];
  const neu = [full({ people: [{ name: 'Hamid', role: 'Fahrer', userId: 'u-h' }, { name: 'Emre', role: 'MA', userId: 'u-e' }, { name: 'Tom', role: 'Zenjob', userId: null }] }),
    full({ key: 'x', date: '2026-11-16', title: 'Neu', people: [{ name: 'Emre', role: 'MA', userId: 'u-e' }] })];
  const d = P.planDiff(old, neu);
  assert.deepEqual(P.planAssigned(neu, d), [['u-e'], []]);
  assert.deepEqual(P.planUnassigned(neu, d).map(x => x.user_ids), [['u-j']]);
});

test('planFindColumns: last column may be headed PL, but only on the header line', () => {
  const head = (last, extra) => ({ items: [
    { s: 'Datum', x: 30, y: 50, h: 8 }, { s: 'Was', x: 150, y: 50, h: 8 }, { s: 'Wann', x: 360, y: 50, h: 8 }, { s: 'Wer', x: 480, y: 50, h: 8 },
  ].concat(last ? [{ s: last, x: 700, y: 50, h: 8 }] : []).concat(extra || []) });
  assert.deepEqual(P.planFindColumns(head('AP')).x, [28, 148, 358, 478, 698]);
  assert.deepEqual(P.planFindColumns(head('PL')).x, [28, 148, 358, 478, 698]);
  // "PL" inside a cell further down (a vehicle "BAR PL 550") is no header
  assert.equal(P.planFindColumns(head(null, [{ s: 'PL', x: 500, y: 140, h: 8 }])), null);
  // AP wins when both stand there
  assert.equal(P.planFindColumns(head('AP', [{ s: 'PL', x: 760, y: 50, h: 8 }])).x[4], 698);
});

test('planParseWer: sentences in the Wer column are notes, not people (KW 47, 17.11.)', () => {
  const w = P.planParseWer(['Piotr (AL)', 'Abholung durch Konrad', 'Service baut ab', 'BAR PL 102 | steht vor Ort', 'Mats']);
  assert.deepEqual(w.people.map(p => p.name), ['Piotr', 'Mats']);
  assert.ok(w.notes.includes('Abholung durch Konrad'));
  assert.ok(w.notes.includes('Service baut ab'));
  assert.ok(w.notes.includes('BAR PL 102 | steht vor Ort'));
  assert.deepEqual(w.open, [], 'a vehicle that stands on site needs no driver');
});

test('planParseWer: real names with particles and agency triple names stay people', () => {
  const w = P.planParseWer(['3 x ROCKiT (16 - 20 Uhr)', 'Mauro Reyero de Diego', 'Prince Jr. Fasso Ngounou', 'Arvo Ishan Roth', 'Anna von Berg', 'mats']);
  assert.deepEqual(w.people.map(p => [p.name, p.role]), [
    ['Mauro Reyero de Diego', 'ROCKiT'], ['Prince Jr. Fasso Ngounou', 'ROCKiT'], ['Arvo Ishan Roth', 'ROCKiT'], ['Anna von Berg', 'MA'], ['mats', 'MA']]);
});

test('planParseWer: a sentence inside an agency group does not use up a slot', () => {
  const w = P.planParseWer(['2 x Zenjob (8 - 16 Uhr)', 'Carla Muster', 'kommt später', 'Dino Beispiel']);
  assert.deepEqual(w.people.map(p => [p.name, p.role]), [['Carla Muster', 'Zenjob'], ['Dino Beispiel', 'Zenjob']]);
  assert.ok(w.notes.includes('kommt später'));
  assert.deepEqual(w.open, []);
});

test('planParseWer: a heading line "Stoffe & Deko:" is no person; "Deko:" alone gives the role to the names below', () => {
  const w = P.planParseWer(['Stoffe & Deko:', 'Hanna', 'Deko:', 'Ida', 'Jan', '3 MA', 'Kai']);
  assert.deepEqual(w.people.map(p => [p.name, p.role]), [['Hanna', 'MA'], ['Ida', 'Deko'], ['Jan', 'Deko'], ['Kai', 'MA']]);
  assert.ok(w.notes.includes('Stoffe & Deko:'));
});

test('planParseWer: "Piotr ?" is Piotr with a question mark as note', () => {
  const w = P.planParseWer(['Piotr ? (AL)', 'Bert?']);
  assert.deepEqual(w.people.map(p => [p.name, p.role, p.note]), [['Piotr', 'AL', '?'], ['Bert', 'MA', '?']]);
});

// Check before publishing
const chk = (shifts, avail) => P.planChecks(shifts.map(s => Object.assign({ venue: '', title: '', location: [], wann: [], details: [], notes: [], people: [], open: [], color: null }, s)), avail);
const per = (name, role, extra) => Object.assign({ name, role: role || 'MA', note: null, userId: null }, extra || {});

test('planChecks: too little rest after a night Abbau (11 hours)', () => {
  const out = chk([
    { date: '2026-11-17', venue: 'Estrel', title: 'Hussen', wann: ['Abbau 01.30 - 6 Uhr'], people: [per('Konrad', 'AL', { userId: 'k' }), per('Mats')] },
    { date: '2026-11-18', venue: 'Messe', title: 'Gala', wann: ['Aufbau: 8 Uhr'], people: [per('Konrad', 'MA', { userId: 'k' })] },
    { date: '2026-11-18', venue: 'Messe', title: 'Gala', wann: ['Aufbau: 17 Uhr'], people: [per('Mats')] },
  ]);
  assert.deepEqual(out.map(w => w.kind), ['ruhe']);
  assert.match(out[0].text, /Konrad/);
  assert.match(out[0].text, /2 Std\./);
  assert.match(out[0].text, /18\.11\. um 8:00/);
});

test('planChecks: rest counts from the longest shift of the day, not the last one to start', () => {
  const out = chk([
    { date: '2026-11-16', venue: 'Estrel', title: 'A', location: ['Saal A'], wann: ['Aufbau: 6 - 23 Uhr'], people: [per('Ida', 'MA', { userId: 'i' })] },
    { date: '2026-11-16', venue: 'Estrel', title: 'B', location: ['Saal B'], wann: ['Aufbau: 10 - 12 Uhr'], people: [per('Ida', 'MA', { userId: 'i' })] },
    { date: '2026-11-17', venue: 'Messe', title: 'C', wann: ['Aufbau: 7 Uhr'], people: [per('Ida', 'MA', { userId: 'i' })] },
    { date: '2026-11-17', venue: 'Tempodrom', title: 'D', wann: ['Aufbau: 9 Uhr'], people: [per('Ida', 'MA', { userId: 'i' })] },
  ]);
  assert.deepEqual(out.map(w => w.kind), ['ruhe']);
  assert.match(out[0].text, /bis 23:00 nur 8 Std\./);
});

test('planChecks: rest over a DST night counts real hours', () => {
  const shifts = (d1, d2) => [
    { date: d1, venue: 'Estrel', title: 'A', wann: ['Aufbau: 12 - 23 Uhr'], people: [per('Jan')] },
    { date: d2, venue: 'Messe', title: 'B', wann: ['Aufbau: 10 Uhr'], people: [per('Jan')] },
  ];
  // spring: 23:00 to 10:00 is 11 hours on the clock but 10 real hours
  assert.match(chk(shifts('2026-03-28', '2026-03-29'))[0].text, /nur 10 Std\./);
  assert.deepEqual(chk(shifts('2026-11-07', '2026-11-08')), []);
  // autumn: 23:00 to 9:00 is 10 on the clock, 11 real hours
  const autumn = shifts('2026-10-24', '2026-10-25'); autumn[1].wann = ['Aufbau: 9 Uhr'];
  assert.deepEqual(chk(autumn), []);
});

test('planChecks: overlapping shifts at two places are a double booking; rows of one event are not', () => {
  const out = chk([
    { date: '2026-11-17', venue: 'Estrel', title: 'Business of Apps', location: ['Saal A'], wann: ['Aufbau: 8 - 16 Uhr'], people: [per('Anna', 'AL', { userId: 'a' }), per('Bert', 'MA', { userId: 'b' })] },
    { date: '2026-11-17', venue: 'Estrel', title: 'Business of Apps', location: ['Saal B'], wann: ['Aufbau: 10 Uhr'], people: [per('Bert', 'MA', { userId: 'b' })] },
    { date: '2026-11-17', venue: 'Messe', title: 'Gala', wann: ['Aufbau: 12 Uhr'], people: [per('Anna', 'MA', { userId: 'a' })] },
    { date: '2026-11-17', venue: 'Tempodrom', title: 'Konzert', wann: ['Aufbau: 18 Uhr'], people: [per('Anna', 'MA', { userId: 'a' })] },
  ]);
  assert.deepEqual(out.map(w => w.kind), ['doppelt']);
  assert.match(out[0].text, /Anna/);
  assert.match(out[0].text, /Messe/);
});

test('planChecks: same start time at two places without an end is a double booking too', () => {
  const out = chk([
    { date: '2026-11-19', venue: 'Estrel', title: 'A', wann: ['Aufbau: 9 Uhr'], people: [per('Frida')] },
    { date: '2026-11-19', venue: 'Messe', title: 'B', wann: ['Aufbau: 9 Uhr'], people: [per('Frida')] },
    { date: '2026-11-19', venue: 'Tempodrom', title: 'C', wann: [], people: [per('Frida')] },
  ]);
  assert.deepEqual(out.map(w => w.kind), ['doppelt']);
});

test('planChecks: several events at the same venue at once are one place (crew and van cover all halls)', () => {
  const out = chk([
    { date: '2026-11-23', venue: 'Estrel', title: 'Dt. Post', location: ['Saal A'], wann: ['Aufbau: 10 Uhr'], notes: ['BAR PL 600'], people: [per('Paul', 'AL', { userId: 'p' }), per('Kacper', 'MA', { userId: 'k' })] },
    { date: '2026-11-23', venue: 'Estrel', title: 'Siemens', location: ['Saal B'], wann: ['Aufbau: 10 Uhr'], notes: ['BAR PL 600'], people: [per('Paul', 'AL', { userId: 'p' }), per('Kacper', 'MA', { userId: 'k' })] },
    { date: '2026-11-23', venue: 'estrel ', title: 'Ionos', location: ['CH II'], wann: ['Aufbau: 10 Uhr'], notes: ['BAR PL 600'], people: [per('Paul', 'AL', { userId: 'p' })] },
  ]);
  assert.deepEqual(out, []);
});

test('planChecks: a person at three rows of one venue and also elsewhere gets one hint per clash, not duplicates', () => {
  const out = chk([
    { date: '2026-11-23', venue: 'Estrel', title: 'A', wann: ['Aufbau: 10 Uhr'], people: [per('Paul', 'AL', { userId: 'p' })] },
    { date: '2026-11-23', venue: 'Estrel', title: 'B', wann: ['Aufbau: 10 Uhr'], people: [per('Paul', 'AL', { userId: 'p' })] },
    { date: '2026-11-23', venue: 'Messe', title: 'C', wann: ['Aufbau: 10 Uhr'], people: [per('Paul', 'AL', { userId: 'p' })] },
  ]);
  assert.equal(out.length, 1);
  assert.match(out[0].text, /Estrel \(10:00\) und Messe/);
});

test('planChecks: one vehicle at two places at the same time; rental vans without a plate are ignored', () => {
  const out = chk([
    { date: '2026-11-17', venue: 'Estrel', title: 'A', wann: ['Aufbau: 8 Uhr'], notes: ['BAR PL 550', 'LeihLkw'], people: [per('Anna', 'AL')] },
    { date: '2026-11-17', venue: 'Messe', title: 'B', wann: ['Aufbau: 8 Uhr'], notes: ['BAR PL 550', 'LeihLkw'], people: [per('Bert', 'AL')] },
    { date: '2026-11-17', venue: 'Tempodrom', title: 'C', wann: ['Aufbau: 15 Uhr'], notes: ['BAR PL 550'], people: [per('Carla', 'AL')] },
  ]);
  assert.deepEqual(out.map(w => [w.kind, /BAR PL 550/.test(w.text)]), [['fahrzeug', true]]);
});

test('planChecks: an Auftrag with three or more people and no AL; coloured entries and open AL slots are fine', () => {
  const out = chk([
    { date: '2026-11-20', venue: 'Estrel', title: 'Gala', wann: ['Aufbau: 8 Uhr'], people: [per('A'), per('B'), per('C')] },
    { date: '2026-11-20', venue: 'Messe', title: 'Intern', color: '#ffff00', people: [per('D'), per('E'), per('F')] },
    { date: '2026-11-20', venue: 'Tempodrom', title: 'Show', people: [per('G'), per('H'), per('I')], open: [{ role: 'AL', count: 1, note: null }] },
    { date: '2026-11-20', venue: 'Arena', title: 'Messe', people: [per('J'), per('K', 'Fahrer'), per('L', 'Fahrer')] },
    { date: '2026-11-21', venue: 'Estrel', title: 'Gala', location: ['Saal A'], people: [per('M', 'AL'), per('N')] },
    { date: '2026-11-21', venue: 'Estrel', title: 'Gala', location: ['Saal B'], people: [per('O'), per('P'), per('Q')] },
  ]);
  assert.deepEqual(out.map(w => w.kind), ['al']);
  assert.match(out[0].text, /20\.11\./);
});

test('planChecks: planned on a day marked "geht nicht" or "nur im Notfall"', () => {
  const out = chk([
    { date: '2026-11-17', venue: 'Estrel', title: 'A', people: [per('Anna', 'AL', { userId: 'a' }), per('Bert', 'MA', { userId: 'b' }), per('Carla', 'MA', { userId: 'c' })] },
  ], { 'a|2026-11-17': 'nein', 'b|2026-11-17': 'notfall' });
  assert.deepEqual(out.map(w => w.kind), ['nein', 'notfall']);
  assert.match(out[0].text, /Anna.*geht nicht/);
  assert.deepEqual(chk([]), []);
});

test('planGuessAction: the first action named counts, also inside a word ("Schnellaufbau")', () => {
  assert.equal(P.planGuessAction(['Abbau 01.30 - 6 Uhr', '(Umbau auf Plenum)']), 'Abbau');
  assert.equal(P.planGuessAction(['Anlieferung: 13 Uhr', 'Schnellaufbau: 16 - 19 Uhr']), 'Aufbau');
  assert.equal(P.planGuessAction(['Umbau: 14 Uhr', 'Abbau: 22 Uhr']), 'Umbau');
  assert.equal(P.planGuessAction(['Teilaufbau: 9 Uhr']), 'Teilaufbau');
  assert.equal(P.planGuessAction(['Teilabbau 22 Uhr']), 'Teilabbau');
  assert.equal(P.planGuessAction(['Abholung: 14 Uhr']), 'Aufbau');
});

test('planCrewWhen: the line that names the Aufbau/Abbau gives the crew time, not the delivery before it', () => {
  assert.equal(P.planCrewWhen(['Anlieferung: 13 Uhr', '@Konrad: ins PL Lager stellen!!', 'Schnellaufbau: 16 - 19 Uhr']).time, '16:00');
  assert.equal(P.planCrewWhen(['Abbau 01.30 - 6 Uhr', 'Abholung: 14 Uhr']).time, '01:30');
  assert.equal(P.planCrewWhen(['Anlieferung: 13 Uhr']).time, '13:00');
  assert.equal(P.planCrewWhen(['Aufbau nach Absprache', 'ab 9 Uhr']).time, '09:00');
  assert.equal(P.planCrewWhen([]).time, null);
});

test('planPlace: venue and room, without street and postcode', () => {
  assert.equal(P.planPlace({ venue: 'Estrel', location: ['Sonnenallee 225', '12057 Berlin', 'CH II', 'Hagebau'] }), 'Estrel, CH II, Hagebau');
  assert.equal(P.planPlace({ venue: 'Estrel', location: ['Saal 3'] }), 'Estrel, Saal 3');
  assert.equal(P.planPlace({ venue: 'Messe', location: ['Messedamm 22', '14055 Berlin'] }), 'Messe, Messedamm 22');
  assert.equal(P.planPlace({ venue: '', location: [] }), '');
});

// Two bands on one day; the second has an empty Datum cell (continuation row)
function synthTwoRows(rowA, rowB) {
  const items = [], hlines = [];
  const col = [10, 100, 200, 300, 400];
  ['Datum', 'Was', 'Wann', 'Wer', 'AP'].forEach((k, i) => items.push({ s: k, x: col[i], y: 10, h: 10 }));
  hlines.push({ x0: 10, x1: 450, y: 30 });
  items.push({ s: 'Montag 02.11.26', x: 12, y: 33, h: 10 });
  hlines.push({ x0: 10, x1: 450, y: 50 });
  let y = 53;
  [rowA, rowB].forEach(cells => {
    const n = Math.max(1, ...cells.map(c => c.length));
    cells.forEach((lines, c) => lines.forEach((s, i) => items.push({ s, x: col[c] + 2, y: y + i * 12, h: 10 })));
    y += n * 12 + 4;
    hlines.push({ x0: 10, x1: 450, y });
    y += 3;
  });
  return [{ items, hlines, fills: [] }];
}

test('planParse: an Abbau row without location under an Aufbau is its own shift with its own AL', () => {
  const r = P.planParse(synthTwoRows(
    [['Estrel', 'CH II'], ['Gala'], ['Aufbau: 9 Uhr'], ['Anna (AL)', 'Ben'], ['Sabine']],
    [[], [], ['Abbau: 23.30 Uhr'], ['Carl (AL)', 'Dora'], []]));
  assert.equal(r.shifts.length, 2);
  const [a, b] = r.shifts;
  assert.deepEqual(a.people.map(p => p.name + ':' + p.role), ['Anna:AL', 'Ben:MA']);
  assert.deepEqual(b.people.map(p => p.name + ':' + p.role), ['Carl:AL', 'Dora:MA']);
  assert.equal(b.venue, 'Estrel');
  assert.deepEqual(b.location, ['CH II']);
  assert.equal(b.title, 'Gala');
  assert.equal(b.ap, 'Sabine');
  assert.notEqual(a.key, b.key);
});

test('planParse: a continuation row that is no Abbau still joins the shift above', () => {
  const r = P.planParse(synthTwoRows(
    [['Estrel'], ['Gala', 'Tische'], ['Aufbau: 9 Uhr'], ['Anna (AL)'], []],
    [[], ['Stühle'], ['Deko: 12 Uhr'], ['Ben'], []]));
  assert.equal(r.shifts.length, 1);
  assert.deepEqual(r.shifts[0].people.map(p => p.name), ['Anna', 'Ben']);
});

test('planParse: Aufbau and Abbau in one Wann cell become two shifts with the same team', () => {
  const r = P.planParse(synthShift(['Estrel', 'CH II'], ['Gala', '208 Tischdeko'],
    ['Aufbau: 9 Uhr', 'Anlieferung Bar: 12 Uhr', 'Abbau Galadinner: 23.30 - 7.30 Uhr', '(Nacht zu Samstag)'], ['Anna (AL)', 'Ben'], []));
  assert.equal(r.shifts.length, 2);
  const [a, b] = r.shifts;
  assert.deepEqual(a.wann, ['Aufbau: 9 Uhr', 'Anlieferung Bar: 12 Uhr']);
  assert.deepEqual(b.wann, ['Abbau Galadinner: 23.30 - 7.30 Uhr', '(Nacht zu Samstag)']);
  assert.deepEqual(b.people.map(p => p.name + ':' + p.role), ['Anna:AL', 'Ben:MA']);
  assert.deepEqual(b.details, ['208 Tischdeko']);
  assert.notEqual(a.key, b.key);
  assert.equal(P.planGuessAction(b.wann), 'Abbau');
});

test('planParse: an empty "Abbau:" line or a delivery "vor Abbau" does not split the shift', () => {
  assert.equal(P.planParse(synthShift(['Estrel'], ['Deko'], ['Aufbau: bis 11 Uhr', 'Abbau:'], ['Anna (AL)'], [])).shifts.length, 1);
  assert.equal(P.planParse(synthShift(['Estrel'], ['Deko'], ['Anlieferung: vor Abbau Funkhaus', 'Aufbau: 15 Uhr'], ['Anna (AL)'], [])).shifts.length, 1);
});

test('planParse: the Wer lines beside and below the Abbau line are the Abbau team (KW 50 Galadinner)', () => {
  const r = P.planParse(synthShift(['Estrel', 'CH II'], ['PM | Galadinner'],
    ['Aufbau: 9 Uhr', 'Anlieferung Bar & Deko: ca. 12 Uhr', '', 'Abbau Galadinner: 23.30 - 7.30 Uhr', '(Nacht von Freitag zu Samstag)'],
    ['Kacper (AL)', 'Robin', 'Sabine (9.30 - 13.30 Uhr)', '1 (AL)', 'xx MA'], []));
  assert.equal(r.shifts.length, 2);
  const [a, b] = r.shifts;
  assert.deepEqual(a.people.map(p => p.name), ['Kacper', 'Robin', 'Sabine']);
  assert.deepEqual(b.people, []);
  assert.deepEqual(b.open.map(o => o.role + ':' + o.count), ['AL:1', 'MA:1']);
});

test('planParseWer: "1 (AL)" is one open AL slot, not a person named 1', () => {
  const w = P.planParseWer(['1 (AL)', '2 (MA)']);
  assert.deepEqual(w.people, []);
  assert.deepEqual(w.open.map(o => o.role + ':' + o.count), ['AL:1', 'MA:2']);
});

test('planParseWer: "xx MA" is an open MA place with unknown number', () => {
  const w = P.planParseWer(['1 (AL)', 'xx MA']);
  assert.deepEqual(w.people, []);
  assert.deepEqual(w.notes, []);
  assert.deepEqual(w.open.map(o => o.role + ':' + o.count + ':' + o.note), ['AL:1:null', 'MA:1:Anzahl offen']);
});

test('planWithoutProtocol: an Aufbau protocol does not cover the Abbau shift of the same event', () => {
  const sh = (wann) => ({ id: wann, date: '2026-12-11', venue: 'Estrel', title: 'Galadinner', location: [], wann: [wann], sort: 1, people: [{ name: 'Anna', role: 'AL' }] });
  const shifts = [sh('Aufbau: 9 Uhr'), sh('Abbau: 23.30 Uhr')];
  const out = P.planWithoutProtocol(shifts, [{ date: '2026-12-11', event: 'Galadinner', action: 'Aufbau' }], '2026-12-01', '2026-12-31');
  assert.deepEqual(out.map(s => s.wann[0]), ['Abbau: 23.30 Uhr']);
  assert.deepEqual(P.planWithoutProtocol(shifts, [{ date: '2026-12-11', event: 'Galadinner' }], '2026-12-01', '2026-12-31'), [], 'no action: covers both');
  assert.equal(P.planWithoutProtocol(shifts, [], '2026-12-01', '2026-12-31').length, 2, 'Aufbau and Abbau listed separately');
});

test('planParse: Wer lines beside a later team line start at its time; a van line beside a delivery takes that time (KW 50 Saal Europa)', () => {
  const r = P.planParse(synthShift(['Estrel'], ['Saal Europa'],
    ['Vorbau in Saal Europa: 14 Uhr', 'Anlieferung STB: 15 Uhr', 'Anlieferung Stehtische: 16 Uhr', 'Schnellumbau Team: 17:00 Uhr', '(Umbauzeitfenster: 17.30 - 19.30 Uhr)', 'Abholung: 22 Uhr'],
    ['Paul', 'BAR PL 1 | Kacper (AL)', 'BAR PL 2 | Marcin', 'Paul', 'Robin', 'Frank', '1 x Zenjob (16.30 - 20.30 Uhr)', 'Anas Yousif'], []));
  assert.deepEqual(r.shifts[0].people.map(p => p.name + ':' + p.note),
    ['Paul:ab 14 Uhr', 'Kacper:BAR PL 1, ab 15 Uhr', 'Marcin:BAR PL 2, ab 16 Uhr', 'Robin:ab 17 Uhr', 'Frank:ab 17 Uhr', 'Anas Yousif:16.30 - 20.30 Uhr']);
});

test('planParse: one team time → no extra notes, even when the list runs past delivery and pick-up lines', () => {
  const r = P.planParse(synthShift(['Estrel'], ['Gala'], ['Aufbau: 9 Uhr', 'Anlieferung Bar: 10 Uhr', 'Abholung Leergut: 12 Uhr'], ['Anna (AL)', 'Bob', 'Cem'], []));
  assert.deepEqual(r.shifts[0].people.map(p => p.note || null), [null, null, null]);
});

test('planIcs: Berlin time zone, and my own plan time ("ab 17 Uhr") over the shift start', () => {
  const s = { date: '2026-12-12', venue: 'Estrel', title: 'Saal Europa', wann: ['Vorbau: 14 Uhr', 'Schnellumbau Team: 17:00 Uhr'],
    plan_assignments: [{ user_id: 'me', role: 'MA', note: 'ab 17 Uhr' }, { user_id: 'paul', role: 'MA', note: null }] };
  const mine = P.planIcs([s], 'me', '20261205T000000Z'), paul = P.planIcs([s], 'paul', '20261205T000000Z');
  assert.match(mine, /X-WR-TIMEZONE:Europe\/Berlin/);
  assert.match(mine, /BEGIN:VTIMEZONE/);
  assert.match(mine, /DTSTART;TZID=Europe\/Berlin:20261212T170000/);
  assert.match(paul, /DTSTART;TZID=Europe\/Berlin:20261212T140000/);
});

test('planDate and planWhen reject impossible dates and minutes', () => {
  assert.equal(P.planDate('32.13.26'), null);
  assert.equal(P.planDate('31.12.26'), '2026-12-31');
  assert.equal(P.planDate('31.11.26'), null);
  assert.equal(P.planDate('29.02.28'), '2028-02-29');
  assert.equal(P.planDate('29.02.27'), null);
  assert.equal(P.planWhen(['Aufbau: 9:60 Uhr']).time, null);
  assert.equal(P.planWhen(['Aufbau: 9:30 Uhr']).time, '09:30');
});

test('planParseWer: "Team Kacper" makes Kacper the AL of the crew; "Team vor Ort" stays a note (KW 50 Showtheater)', () => {
  const w = P.planParseWer(['BAR PL 600 + 300 | Pepe', '', 'Marcin', 'Daniel (Stapler)', '', 'Team Kacper']);
  assert.deepEqual(w.people.map(p => [p.name, p.role]).filter(x => x[0] === 'Kacper'), [['Kacper', 'AL']]);
  assert.ok(!w.notes.some(n => /team kacper/i.test(n)));
  assert.equal(P.planParseWer(['Team vor Ort']).people.length, 0);
});

test('planParse: "Team Kacper" brings the crew of Kacper\'s earlier shift that day, without its van driver (KW 50 Montag)', () => {
  const rows = [
    [['Estrel'], ['Bühne'], ['Aufbau: 10 Uhr'], ['BAR PL 550 | Marcin', 'Kacper (AL)', 'Mohammad', 'Paul']],
    [['Estrel'], ['Showtheater'], ['Anlieferung: 11 Uhr'], ['BAR PL 600 | Pepe', 'Daniel (Stapler)', 'Team Kacper']],
  ];
  const col = { Datum: 10, Was: 100, Wann: 200, Wer: 300, AP: 400 }, items = [], hlines = [{ x0: 10, x1: 450, y: 30 }];
  Object.keys(col).forEach(k => items.push({ s: k, x: col[k], y: 10, h: 10 }));
  items.push({ s: 'Montag 02.11.26', x: 12, y: 33, h: 10 });
  hlines.push({ x0: 10, x1: 450, y: 50 });
  let y = 53;
  rows.forEach(cells => {
    cells.forEach((lines, c) => lines.forEach((s, i) => items.push({ s, x: Object.values(col)[c] + 2, y: y + i * 12, h: 10 })));
    y += Math.max(...cells.map(c => c.length)) * 12 + 4;
    hlines.push({ x0: 10, x1: 450, y });
    y += 3;
  });
  const r = P.planParse([{ items, hlines, fills: [] }]);
  assert.deepEqual(r.shifts[1].people.map(p => p.name).sort(), ['Daniel', 'Kacper', 'Mohammad', 'Paul', 'Pepe']);
  assert.equal(r.shifts[1].people.find(p => p.name === 'Kacper').role, 'AL');
});

test('planParse: the Abbau team starts at its van line even when that sits above the Abbau line (KW 50 Galadinner: Edib AL on the night shift)', () => {
  const r = P.planParse(synthShift(['Estrel'], ['Galadinner'],
    ['Aufbau: 9 Uhr', '', '', '', '', '', 'Abbau Galadinner: 23.30 - 7.30 Uhr'],
    ['Kacper (AL)', 'Robin', '', '', 'BAR PL XXX | Marcin', 'Edib (AL)', 'Patryk', 'Raaed'], []));
  assert.equal(r.shifts.length, 2);
  assert.deepEqual(r.shifts[0].people.map(p => p.name), ['Kacper', 'Robin']);
  assert.deepEqual(r.shifts[1].people.map(p => p.name + ':' + p.role), ['Marcin:Fahrer', 'Edib:AL', 'Patryk:MA', 'Raaed:MA']);
});

test('planParse: a blank line between the Abbau van and its AL does not keep them in the Aufbau (KW 50 Galadinner, second version)', () => {
  const r = P.planParse(synthShift(['Estrel'], ['Galadinner'],
    ['Aufbau: 9 Uhr', '', '', '', '', '', '', 'Abbau Galadinner: 23.30 - 7.30 Uhr'],
    ['Kacper (AL)', 'Robin', '', '', 'BAR PL XXX | Marcin', '', 'Edib (AL)', 'Patryk', 'Raaed'], []));
  assert.deepEqual(r.shifts[0].people.map(p => p.name), ['Kacper', 'Robin']);
  assert.deepEqual(r.shifts[1].people.map(p => p.name + ':' + p.role), ['Marcin:Fahrer', 'Edib:AL', 'Patryk:MA', 'Raaed:MA']);
});

test('planParse: the van beside "Anlieferung Bar & Deko: 10 Uhr" stays with the Aufbau, the AL below it leads the Abbau (KW 50 Galadinner)', () => {
  const r = P.planParse(synthShift(['Estrel'], ['Galadinner'],
    ['Aufbau: 9 Uhr', '', '', '', '', 'Anlieferung Bar & Deko: 10 Uhr', '', 'Abbau Galadinner: 23.30 - 7.30 Uhr'],
    ['Kacper (AL)', 'Robin', '', '', 'BAR PL XXX | Marcin', '', 'Edib (AL)', 'Patryk', 'Raaed'], []));
  assert.deepEqual(r.shifts[0].people.map(p => p.name), ['Kacper', 'Robin', 'Marcin']);
  assert.deepEqual(r.shifts[1].people.map(p => p.name + ':' + p.role), ['Edib:AL', 'Patryk:MA', 'Raaed:MA']);
});

test('planParse: a row running over a page break is read from both pages; the contact list after the table stays out (KW 51 Weihnachtsfeier)', () => {
  const col = { Datum: 10, Was: 100, Wann: 200, Wer: 300, AP: 400 }, at = (c) => Object.values(col)[c] + 2;
  const p1 = { items: [], hlines: [{ x0: 10, x1: 450, y: 30 }, { x0: 10, x1: 450, y: 50 }, { x0: 10, x1: 450, y: 62 }], fills: [] };
  Object.keys(col).forEach(k => p1.items.push({ s: k, x: col[k], y: 10, h: 10 }));
  p1.items.push({ s: 'Dienstag 15.12.26', x: 12, y: 51, h: 10 });
  // the Weihnachtsfeier starts at the bottom of page 1: no border below it
  [['Estrel', 0], ['Foyer Estrel Saal', 1], ['Aufbau: 9 Uhr', 2], ['BAR PL 50 | Marcin', 3], ['Jenni', 4]].forEach(([s, c]) => p1.items.push({ s, x: at(c), y: 65, h: 10 }));
  p1.items.push({ s: 'Mohammad (AL)', x: at(3), y: 77, h: 10 });
  // page 2: the rest of it above the first border, then a new row, then the contact list below the table
  const p2 = { items: [], hlines: [{ x0: 10, x1: 450, y: 40 }, { x0: 10, x1: 450, y: 60 }], fills: [] };
  p2.items.push({ s: '13 Buffet schwarz', x: at(1), y: 10, h: 10 }, { s: 'Daniel', x: at(3), y: 10, h: 10 }, { s: 'Steven', x: at(3), y: 22, h: 10 });
  [['FTA', 0], ['3 Beistelltisch', 1], ['Abholung: tagsüber', 2], ['BAR PL 50 | Marcin', 3]].forEach(([s, c]) => p2.items.push({ s, x: at(c), y: 43, h: 10 }));
  p2.items.push({ s: 'PL BER', x: at(0), y: 80, h: 10 }, { s: 'Event-Team Berlin:', x: at(3), y: 80, h: 10 });
  const r = P.planParse([p1, p2]);
  assert.deepEqual(r.shifts.map(s => s.venue), ['Estrel', 'FTA']);
  assert.deepEqual(r.shifts[0].people.map(p => p.name), ['Marcin', 'Mohammad', 'Daniel', 'Steven']);
});
