import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isQuietHour, berlinHourOf } from './quiet.mjs';

test('isQuietHour: 20–8 Uhr Berlin, summer and winter time', () => {
  assert.equal(berlinHourOf(new Date('2026-12-01T18:59:00Z')), 19);
  assert.equal(isQuietHour(new Date('2026-12-01T18:59:00Z')), false); // 19:59 MEZ
  assert.equal(isQuietHour(new Date('2026-12-01T19:00:00Z')), true);  // 20:00 MEZ
  assert.equal(isQuietHour(new Date('2026-12-01T06:59:00Z')), true);  // 7:59 MEZ
  assert.equal(isQuietHour(new Date('2026-12-01T07:00:00Z')), false); // 8:00 MEZ
  assert.equal(isQuietHour(new Date('2026-07-01T18:30:00Z')), true);  // 20:30 MESZ
  assert.equal(isQuietHour(new Date('2026-07-01T06:00:00Z')), false); // 8:00 MESZ
});
