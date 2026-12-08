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
test('CHANGELOG: newest entry is the new app, then the November release and the PIN entry', () => {
  assert.deepEqual(CHANGELOG.map(e => e.version), ['2026-12-neue-app', '2026-11-release', '2026-11-pin']);
  for (const e of CHANGELOG.slice(0, 2)) assert.ok(e.items[e.items.length - 1].includes('AL oder PL'));
  assert.equal(CHANGELOG[2].title, 'Neu: deine eigene PIN');
  // someone who saw the November entry on the old live app sees only the new one
  assert.deepEqual(unseenChangelog(CHANGELOG, '2026-11-release').map(e => e.version), ['2026-12-neue-app']);
});
