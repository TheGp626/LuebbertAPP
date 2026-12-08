// Run: node --test supabase/functions/_shared/inactivity.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inactivityPlan } from './inactivity.mjs';
test('inactivityPlan: gelb tells person and team, bald warns, fällig deregisters; each stage once per episode', () => {
  const rows = [
    { user_id: 'r', name: 'Robin Ruhig', since: '2026-11-01', due: '2027-01-01', stage: 'gelb' },
    { user_id: 'e', name: 'Erik Eile', since: '2026-10-07', due: '2026-12-07', stage: 'bald' },
    { user_id: 'v', name: 'Victor Weg', since: '2026-09-30', due: '2026-11-30', stage: 'faellig' },
  ];
  const p = inactivityPlan(rows, new Set(), ['J', 'K']);
  assert.deepEqual(p.deregister, ['v']);
  assert.deepEqual(p.log.map((l) => l.user_id + ':' + l.stage), ['r:gelb', 'e:bald', 'v:abgemeldet']);
  assert.equal(p.pushes.filter((x) => x.user_id === 'r').length, 1); // the person
  assert.equal(p.pushes.filter((x) => x.user_id === 'J').length, 3); // the team hears about all three
  assert.match(p.pushes.find((x) => x.user_id === 'e').body, /am 07\.12\./);
  assert.match(p.pushes.find((x) => x.user_id === 'K' && /abgemeldet/.test(x.body) && /Victor/.test(x.body)).body, /2 Monaten/);
  // already sent → nothing again
  const again = inactivityPlan(rows, new Set(['r|gelb|2026-11-01', 'e|bald|2026-10-07', 'v|abgemeldet|2026-09-30']), ['J']);
  assert.deepEqual([again.pushes.length, again.log.length, again.deregister.length], [0, 0, 0]);
});
test('inactivityPlan: every push says whom and which stage it is about', () => {
  const p = inactivityPlan([{ user_id: 'v', name: 'Victor Weg', since: '2026-09-30', due: '2026-11-30', stage: 'faellig' }], new Set(), ['J']);
  assert.deepEqual(p.pushes.map((x) => [x.user_id, x.about, x.stage]), [['J', 'v', 'abgemeldet']]);
});
