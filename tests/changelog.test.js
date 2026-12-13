// Run from the repo root: node --test tests/changelog.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { CHANGELOG, unseenChangelog } = require('../js/changelog.js');
test('unseenChangelog: only entries newer than the seen one', () => {
  const list = [{ version: 'c' }, { version: 'b' }, { version: 'a' }];
  assert.deepEqual(unseenChangelog(list, 'b').map(e => e.version), ['c']);
  assert.deepEqual(unseenChangelog(list, 'c'), []);
  assert.deepEqual(unseenChangelog(list, '').map(e => e.version), ['c', 'b', 'a']);
  assert.deepEqual(unseenChangelog(list, 'gone').map(e => e.version), ['c', 'b', 'a']);
});
test('CHANGELOG: newest entry is Material abhaken, then the new app, the November release and the PIN entry', () => {
  assert.deepEqual(CHANGELOG.map(e => e.version), ['2026-12-material', '2026-12-neue-app', '2026-11-release', '2026-11-pin']);
  assert.equal(CHANGELOG[0].title, 'Neu bei Material abhaken');
  // outside a test build (no window here) the test-only Zeitschätzung line is left out and there is no hint line
  assert.equal(CHANGELOG[0].items.length, 5);
  assert.ok(!CHANGELOG[0].items.some(t => t.includes('Testversion')));
  assert.equal(CHANGELOG[0].lastIsHint, false);
  assert.ok(CHANGELOG[1].items[CHANGELOG[1].items.length - 1].includes('Patryk'));
  assert.ok(CHANGELOG[1].items[CHANGELOG[1].items.length - 1].includes('Fehler melden'));
  assert.ok(CHANGELOG[2].items[CHANGELOG[2].items.length - 1].includes('AL oder PL'));
  assert.equal(CHANGELOG[3].title, 'Neu: deine eigene PIN');
  // someone who saw the new-app entry sees only the Material one
  assert.deepEqual(unseenChangelog(CHANGELOG, '2026-12-neue-app').map(e => e.version), ['2026-12-material']);
});

test('CHANGELOG in a test build: the Zeitschätzung line comes last, as the hint', () => {
  const vm = require('node:vm'), fs = require('fs'), path = require('path');
  const ctx = { window: { IS_TEST_BUILD: true } };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/changelog.js'), 'utf8') + ';this.C = CHANGELOG;', ctx);
  const e = ctx.C[0];
  assert.equal(e.items.length, 6);
  assert.ok(e.items[5].startsWith('Nur in der Testversion'));
  assert.equal(e.lastIsHint, true);
});
