import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapChunked } from './chunked.mjs';

test('mapChunked: keeps order, never more than size at once, empty list is fine', async () => {
  let running = 0, peak = 0;
  const r = await mapChunked([1, 2, 3, 4, 5], 2, async (x) => {
    running++; peak = Math.max(peak, running);
    await new Promise(res => setTimeout(res, 5 - x));
    running--;
    return x * 10;
  });
  assert.deepEqual(r, [10, 20, 30, 40, 50]);
  assert.equal(peak, 2);
  assert.deepEqual(await mapChunked([], 10, async x => x), []);
});
