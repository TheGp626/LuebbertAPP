// Run from the repo root: node --test tests/material.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../js/material.js');

const job = { jobNo: '26-1234.01', name: 'Gala', materials: [
  { group: 'Mobiliar', items: [{ qty: 10, name: 'Stuhl Clara' }, { qty: 4, name: 'Stehtisch' }] },
  { group: 'Stoffe', items: [{ qty: 120, name: 'Husse weiß' }] }] };

test('phase, keys and job numbers', () => {
  assert.equal(M.mcPhaseOf('Abbau'), 'abbau');
  assert.equal(M.mcPhaseOf('Teilabbau'), 'abbau');
  assert.equal(M.mcPhaseOf('teardown'), 'abbau');
  assert.equal(M.mcPhaseOf('Umbau'), 'aufbau');
  assert.equal(M.mcPhaseOf(''), 'aufbau');
  assert.equal(M.mcJobKey('26-1234.01'), 'job:26-1234.01');
  assert.equal(M.mcPlanKey('2026-11-18', ' Breko '), 'plan:2026-11-18|breko');
  assert.ok(M.mcIsJobNo('26-1234.01'));
  assert.ok(!M.mcIsJobNo('26-1234'));
});

test('job items: keys from group and name, soll from qty', () => {
  const it = M.mcJobItems(job);
  assert.deepEqual(it.map(i => [i.key, i.group, i.name, i.soll]),
    [['j:mobiliar|stuhl clara', 'Mobiliar', 'Stuhl Clara', 10], ['j:mobiliar|stehtisch', 'Mobiliar', 'Stehtisch', 4], ['j:stoffe|husse weiß', 'Stoffe', 'Husse weiß', 120]]);
  assert.deepEqual(M.mcJobItems(null), []);
});

test('plan items: quantity lines, headings as groups, repeated lines numbered', () => {
  const it = M.mcPlanItems(['6 Flatsofa Eiche + Kissen schwarz', 'Barbereich', '3 Stehtisch Kris weiß', '3 Stehtisch Kris weiß', '']);
  assert.deepEqual(it.map(i => [i.key, i.group, i.soll]), [
    ['p:flatsofa eiche + kissen schwarz', '', 6], ['p:stehtisch kris weiß', 'Barbereich', 3], ['p:stehtisch kris weiß#2', 'Barbereich', 3]]);
  assert.deepEqual(M.mcPlanItems(['Barbereich']), []);
});

test('lines and summary: Aufbau against Soll, Abbau against what was set up', () => {
  const items = M.mcJobItems(job);
  const rows = [
    { phase: 'aufbau', item_key: 'j:mobiliar|stuhl clara', qty: 8, note: '2 mit Kratzern', updated_by: 'u1' },
    { phase: 'aufbau', item_key: 'j:mobiliar|stehtisch', qty: 4, note: '' },
    { phase: 'abbau', item_key: 'j:mobiliar|stuhl clara', qty: 7, note: '' },
  ];
  const by = M.mcIndexRows(rows);
  const up = M.mcLines(items, by, 'aufbau');
  assert.deepEqual(up.map(l => [l.base, l.ist, l.fehlt]), [[10, 8, 2], [4, 4, 0], [120, null, 0]]);
  assert.equal(M.mcSummary(up).text, '2 von 3 abgehakt, 1 mit Fehlmenge');
  const down = M.mcLines(items, by, 'abbau');
  assert.deepEqual(down.map(l => [l.base, l.ist, l.fehlt]), [[8, 7, 1], [4, null, 0], [120, null, 0]]);
  assert.equal(M.mcSummary(down).text, '1 von 3 abgehakt, 1 mit Fehlmenge');
});

test('shortages for the protocol: missing quantities and notes of ticked positions', () => {
  const items = M.mcJobItems(job);
  const rows = [
    { phase: 'aufbau', item_key: 'j:mobiliar|stuhl clara', qty: 8, note: '2 mit Kratzern' },
    { phase: 'aufbau', item_key: 'j:mobiliar|stehtisch', qty: 4, note: 'einer wackelt' },
    { phase: 'aufbau', item_key: 'j:stoffe|husse weiß', qty: 120, note: '' },
  ];
  const s = M.mcShortages(items, rows, 'aufbau');
  assert.deepEqual(s, [
    { name: 'Stuhl Clara', soll: 10, ist: 8, fehlt: 2, note: '2 mit Kratzern' },
    { name: 'Stehtisch', soll: 4, ist: 4, fehlt: 0, note: 'einer wackelt' }]);
  assert.equal(M.mcShortageText(s[0]), 'Stuhl Clara: 10 → 8, fehlt 2 (2 mit Kratzern)');
  assert.equal(M.mcShortageText(s[1]), 'Stehtisch: 4 → 4 (einer wackelt)');
  assert.deepEqual(M.mcShortages(items, [], 'abbau'), []);
});

test('a tick taken back (qty null) is open again: not counted, no shortage, Abbau starts from the Soll', () => {
  const items = M.mcJobItems(job);
  const rows = [{ phase: 'aufbau', item_key: 'j:mobiliar|stuhl clara', qty: null, note: 'kommt nach', updated_by: 'u1' }];
  const by = M.mcIndexRows(rows);
  const l = M.mcLines(items, by, 'aufbau')[0];
  assert.equal(l.ist, null);
  assert.equal(l.fehlt, 0);
  assert.equal(l.note, 'kommt nach');
  assert.equal(M.mcSummary(M.mcLines(items, by, 'aufbau')).text, '0 von 3 abgehakt');
  assert.deepEqual(M.mcShortages(items, rows, 'aufbau'), []);
  assert.equal(M.mcBase(items[0], by, 'abbau'), 10);
});

test('offline queue: newest change per position, pending wins over older server rows', () => {
  let q = M.mcQueuePut([], { list_key: 'job:1', phase: 'aufbau', item_key: 'a', qty: 1, changed_at: '2026-11-18T10:00:00Z' });
  q = M.mcQueuePut(q, { list_key: 'job:1', phase: 'aufbau', item_key: 'a', qty: 2, changed_at: '2026-11-18T10:01:00Z' });
  q = M.mcQueuePut(q, { list_key: 'job:1', phase: 'abbau', item_key: 'a', qty: 3, changed_at: '2026-11-18T10:02:00Z' });
  assert.equal(q.length, 2);
  const server = [{ list_key: 'job:1', phase: 'aufbau', item_key: 'a', qty: 9, changed_at: '2026-11-18T09:00:00Z' },
    { list_key: 'job:1', phase: 'aufbau', item_key: 'b', qty: 5, changed_at: '2026-11-18T09:00:00Z' }];
  const merged = M.mcIndexRows(M.mcWithPending(server, q, 'job:1'));
  assert.equal(merged['aufbau|a'].qty, 2);
  assert.equal(merged['aufbau|a']._pending, true);
  assert.equal(merged['aufbau|b'].qty, 5);
  assert.equal(merged['abbau|a'].qty, 3);
  // a newer change from someone else beats an older pending one
  const newer = [{ list_key: 'job:1', phase: 'aufbau', item_key: 'a', qty: 7, changed_at: '2026-11-18T11:00:00Z' }];
  assert.equal(M.mcIndexRows(M.mcWithPending(newer, q, 'job:1'))['aufbau|a'].qty, 7);
  // other lists are untouched
  assert.equal(M.mcWithPending([], q, 'job:2').length, 0);
});

test('pick source: Bestätigung first, a started plan list stays when the Bestätigung comes later', () => {
  const j = [{ key: '0.0' }], p = [{ key: 'p:x' }];
  assert.deepEqual(M.mcPickSource(j, p, [], []), { use: 'job', switchToJob: false });
  assert.deepEqual(M.mcPickSource(j, p, [], [{}]), { use: 'plan', switchToJob: true });
  assert.deepEqual(M.mcPickSource(j, p, [{}], [{}]), { use: 'job', switchToJob: false });
  assert.deepEqual(M.mcPickSource([], p, [], []), { use: 'plan', switchToJob: false });
  assert.deepEqual(M.mcPickSource([], [], [], []), { use: null, switchToJob: false });
});

test('mcJobsForShift: all rooms of one Bestätigung on the same day and phase', () => {
  const at = (d) => d + 'T07:00:00+01:00';
  const orders = [{ job_no: '26-0287.01', phase: 'setup', start_at: at('2026-11-26') }];
  const slots = [
    { job_no: '26-0287.01', phase: 'setup', start_at: at('2026-11-26') },
    { job_no: '26-0287.03', phase: 'setup', start_at: at('2026-11-26') },
    { job_no: '26-0287.02', phase: 'setup', start_at: at('2026-11-26') },
    { job_no: '26-0287.02', phase: 'teardown', start_at: at('2026-11-28') }, // other phase
    { job_no: '26-0287.04', phase: 'setup', start_at: at('2026-11-27') },    // other day
    { job_no: '26-0300.01', phase: 'setup', start_at: at('2026-11-26') },    // other Bestätigung
  ];
  assert.deepEqual(M.mcJobsForShift(orders, slots), ['26-0287.01', '26-0287.02', '26-0287.03']);
  assert.deepEqual(M.mcJobsForShift(orders, null), ['26-0287.01']);
  assert.deepEqual(M.mcJobsForShift([], slots), []);
  assert.equal(M.mcJobLabel(['26-0287.01', '26-0287.02', '26-0287.03']), '26-0287.01, .02, .03');
});

test('mcLinesMulti: each position reads the ticks of its own job', () => {
  const items = [{ key: '0.0', list: 'job:26-0287.01', name: 'Stehtischbrücke weiß', soll: 16 },
    { key: '0.0', list: 'job:26-0287.03', name: 'Glasbowl', soll: 4 }];
  const rows = [{ list_key: 'job:26-0287.03', phase: 'aufbau', item_key: '0.0', qty: 3, note: '' }];
  const l = M.mcLinesMulti(items, rows, 'aufbau');
  assert.equal(l[0].ist, null);
  assert.equal(l[1].ist, 3);
  assert.equal(l[1].fehlt, 1);
});

test('job items: a revised Bestätigung keeps ticks on their position; repeated lines are numbered', () => {
  const rev = { materials: [{ group: 'Mobiliar', items: [{ qty: 2, name: 'Sessel' }, { qty: 10, name: 'Stuhl Clara' }, { qty: 3, name: 'Stuhl Clara' }] }] };
  const it = M.mcJobItems(rev);
  assert.deepEqual(it.map(i => i.key), ['j:mobiliar|sessel', 'j:mobiliar|stuhl clara', 'j:mobiliar|stuhl clara#2']);
  // 'Stuhl Clara' is the same key as in the first Bestätigung although a new position came first
  assert.equal(it[1].key, M.mcJobItems(job)[0].key);
});

test('mcNormName: case, outer and inner whitespace do not matter', () => {
  assert.equal(M.mcNormName('  Loungetisch   "Acryl" '), 'loungetisch "acryl"');
  assert.equal(M.mcNormName(null), '');
});

const prods = [
  { id: 'p1', name: 'Stehtisch "Berlin"', images: [{ image_url: 'a.jpg' }] },
  { id: 'p2', name: 'Loungetisch Acryl', images: [{ image_url: 'b.jpg' }] },
];
test('mcPictureFor: a stored link wins over an exact name match', () => {
  const links = { 'stehtisch "berlin"': 'p2' };
  assert.equal(M.mcPictureFor({ name: 'Stehtisch "Berlin"' }, links, prods).id, 'p2');
});
test('mcPictureFor: without a link an exact normalized name match is used', () => {
  assert.equal(M.mcPictureFor({ name: ' stehtisch  "BERLIN" ' }, {}, prods).id, 'p1');
});
test('mcPictureFor: no link and no exact match gives null (no guessing)', () => {
  assert.equal(M.mcPictureFor({ name: 'Loungetisch "acryl" groß' }, {}, prods), null);
});
test('mcPictureFor: a link to a product that is gone gives null', () => {
  assert.equal(M.mcPictureFor({ name: 'Sessel' }, { sessel: 'deleted' }, prods), null);
});

test('mcRankProducts: products sharing most words first; nothing shared gives the whole list by name', () => {
  const list = [{ id: 'a', name: 'Sitzhocker gelb' }, { id: 'b', name: 'Loungetisch Acryl' }, { id: 'c', name: 'Loungechair Ron creme' }];
  assert.deepEqual(M.mcRankProducts('loungetisch "acryl" groß', list).map(p => p.id), ['b']);
  assert.deepEqual(M.mcRankProducts('lounge ron', list).map(p => p.id), ['c', 'b']);
  assert.deepEqual(M.mcRankProducts('xyz', list).map(p => p.id), ['c', 'b', 'a']);
  assert.deepEqual(M.mcRankProducts('', list).map(p => p.id), ['c', 'b', 'a']);
});

test('mcDeferRender: a late picture load must not rebuild the list while a quantity or note is being typed', () => {
  assert.equal(M.mcDeferRender('mc-ist-3'), true);
  assert.equal(M.mcDeferRender('mc-cist-0'), true);
  assert.equal(M.mcDeferRender('mc-note-0'), true);
  assert.equal(M.mcDeferRender('mc-pick-q'), false);
  assert.equal(M.mcDeferRender(''), false);
  assert.equal(M.mcDeferRender(undefined), false);
});

test('openMaterialCheck: a second open while the first still loads leaves one live channel', async () => {
  const vm = require('node:vm'), fs = require('node:fs'), path = require('node:path');
  let made = 0, removed = 0;
  const ok = (data) => Promise.resolve({ data, error: null });
  const chain = { select: () => chain, in: () => ok([]), order: () => ok([]), then: (f) => ok([]).then(f) };
  const modal = { classList: { add() {}, remove() {} }, style: { setProperty() {} }, firstChild: { innerHTML: '' }, addEventListener() {} };
  const ctx = vm.createContext({
    console, escapeHtml: (s) => String(s), localStorage: { getItem: () => null, setItem() {} },
    document: { getElementById: (id) => (id === 'mc-modal' ? modal : null), activeElement: null },
    supabaseClient: {
      rpc: () => ok(job), from: () => chain, removeChannel: () => { removed++; },
      channel: () => { made++; const ch = { on: () => ch, subscribe: () => ch }; return ch; }
    }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/material.js'), 'utf8'), ctx);
  const opts = { jobNos: ['26-1234.01'], date: '2026-12-08', phase: 'aufbau' };
  await Promise.all([ctx.openMaterialCheck(opts), ctx.openMaterialCheck(opts)]);
  assert.equal(made - removed, 1);
  ctx.closeMaterialCheck();
  assert.equal(made - removed, 0);
});

// ── Ganze Auftragsbestätigung: Ansichten Tag / Raum / Alle (Patryk 11.12.2026) ──
const evJobs = [
  { jobNo: '25-0483.02', name: 'DO // CH I AB // LOE', setupStart: '2026-12-10T08:00', teardownStart: '' },
  { jobNo: '25-0483.07', name: 'SA // Saal Europa // AVA', setupStart: '2026-12-12T13:00', teardownStart: '2026-12-13T02:00' },
  { jobNo: '25-0483.08', name: 'SA // CH II // AVA', setupStart: '2026-12-10T18:00', teardownStart: '2026-12-10T02:00' },
];
const evItems = [
  { key: 'a', name: 'Stehtischdeko', group: 'X', list: 'job:25-0483.02' },
  { key: 'b', name: 'Buffet Rhodos', group: 'Saal Europa', list: 'job:25-0483.07' },
  { key: 'c', name: 'Stehtisch Berlin', group: 'Saal Europa', list: 'job:25-0483.07' },
  { key: 'd', name: 'Clubsofa', group: 'Lounge', list: 'job:25-0483.08' },
];

test('mcDefaultView: tag when a job starts that day, alle otherwise', () => {
  assert.equal(M.mcPhaseDay(evJobs[1], 'aufbau'), '2026-12-12');
  assert.equal(M.mcPhaseDay(evJobs[0], 'abbau'), '');
  assert.equal(M.mcDefaultView(evJobs, 'aufbau', '2026-12-12'), 'tag');
  assert.equal(M.mcDefaultView(evJobs, 'aufbau', '2026-12-11'), 'alle');
  assert.equal(M.mcDefaultView(evJobs, 'abbau', '2026-12-12'), 'alle');
});

test("mcSections tag: the shift's day open first, other days folded, undated last", () => {
  const up = M.mcSections(evItems, evJobs, 'tag', 'aufbau', '2026-12-12');
  assert.deepEqual(up.map(s => s.key), ['2026-12-12', '2026-12-10']);
  assert.deepEqual(up.map(s => s.title), ['Sa 12.12.', 'Do 10.12.']);
  assert.deepEqual(up.map(s => s.folded), [false, true]);
  assert.deepEqual(up[1].items.map(i => i.key), ['a', 'd']);
  const down = M.mcSections(evItems, evJobs, 'tag', 'abbau', '2026-12-13');
  assert.deepEqual(down.map(s => s.key), ['2026-12-13', '2026-12-10', '']);
  assert.equal(down[2].title, 'ohne Datum');
  assert.ok(down[2].folded);
});

test('mcSections raum: one section per job with items, by job number', () => {
  const jobs = evJobs.concat([{ jobNo: '25-0483.01', name: 'leer', setupStart: '2026-12-09T11:00' }]);
  const s = M.mcSections(evItems, jobs, 'raum', 'aufbau', '2026-12-12');
  assert.deepEqual(s.map(x => x.title), ['DO / CH I AB / LOE', 'SA / Saal Europa / AVA', 'SA / CH II / AVA']);
  assert.ok(s.every(x => !x.folded));
});

test('mcSections alle: one section with every item', () => {
  const s = M.mcSections(evItems, evJobs, 'alle', 'aufbau', '2026-12-12');
  assert.equal(s.length, 1);
  assert.equal(s[0].items.length, 4);
});

test('mcFolderJob: the first job number of the folder’s Einsätze, cancelled and untagged ones skipped', () => {
  assert.equal(M.mcFolderJob([{ job_no: null }, { job_no: '25-0483.01', cancelled: true }, { job_no: '25-0483.04' }, { job_no: '25-0483.06' }]), '25-0483.04');
  assert.equal(M.mcFolderJob([{ job_no: 'kaputt' }, {}]), '');
  assert.equal(M.mcFolderJob(null), '');
});

// ── Alle: gleiche Artikel aller Räume zusammen (Patryk 11.12.2026) ──
const L = (name, base, ist, list) => ({ item: { name, list }, base, ist, fehlt: ist != null && base != null && ist < base ? base - ist : 0, note: '' });

test('mcCombine: same name across rooms adds up, A to Z, done only when every room is complete', () => {
  const c = M.mcCombine([L('STB weiß', 10, 10, 'job:1'), L('Bar', 4, null, 'job:1'), L('STB  Weiß', 10, 8, 'job:2')]);
  assert.deepEqual(c.map(x => x.name), ['Bar', 'STB weiß']);
  const stb = c[1];
  assert.equal(stb.lines.length, 2);
  assert.equal(stb.base, 20);
  assert.equal(stb.ist, 18);
  assert.equal(stb.fehlt, 2);
  assert.equal(stb.done, false);
  assert.equal(c[0].ist, null);
  assert.equal(M.mcCombine([L('A', 1, 1, 'job:1'), L('A', 2, 2, 'job:2')])[0].done, true);
  assert.equal(M.mcCombine([L('A', null, null, 'job:1'), L('A', 2, null, 'job:2')])[0].base, null);
});

test('mcComboTick: completes every open room, a complete total is taken back', () => {
  const open = M.mcCombine([L('STB', 10, 10, 'job:1'), L('STB', 10, null, 'job:2')])[0];
  assert.deepEqual(M.mcComboTick(open).write.map(w => [w[0].item.list, w[1]]), [['job:2', 10]]);
  const done = M.mcCombine([L('STB', 10, 10, 'job:1'), L('STB', 10, 10, 'job:2')])[0];
  assert.deepEqual(M.mcComboTick(done).write.map(w => [w[0].item.list, w[1]]), [['job:1', null], ['job:2', null]]);
  const noSoll = M.mcCombine([L('STB', null, null, 'job:1'), L('STB', 10, null, 'job:2')])[0];
  assert.deepEqual(M.mcComboTick(noSoll), { open: true });
});

test('mcComboQty: the full total ticks all, empty takes back, anything else opens the rooms', () => {
  const c = M.mcCombine([L('STB', 10, null, 'job:1'), L('STB', 10, 10, 'job:2')])[0];
  assert.deepEqual(M.mcComboQty(c, '20').write.map(w => w[1]), [10, 10]);
  assert.deepEqual(M.mcComboQty(c, '').write.map(w => [w[0].item.list, w[1]]), [['job:2', null]]);
  assert.deepEqual(M.mcComboQty(c, '18'), { open: true });
  assert.deepEqual(M.mcComboQty(c, 'x'), { open: false });
  const one = M.mcCombine([L('Bar', 4, null, 'job:1')])[0];
  assert.deepEqual(M.mcComboQty(one, '3').write.map(w => w[1]), [3]);
});
