// Runs fn over items, size at a time in parallel, results in input order. Big push fan-outs (a new Wochenplan to everyone,
// the morning queue) one after another took about a minute, close to the Edge Function limits.
export async function mapChunked(items, size, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(...await Promise.all(items.slice(i, i + size).map(fn)));
  return out;
}
