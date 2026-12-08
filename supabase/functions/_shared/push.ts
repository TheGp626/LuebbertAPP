// Web Push helpers shared by every Edge Function that pushes.
import webpush from 'npm:web-push@3.6.7';
import { isQuietHour } from './quiet.mjs';
import { mapChunked } from './chunked.mjs';

// Sets the VAPID keys from the secrets; false when they are missing or invalid (caller skips pushing)
export function vapidReady() {
  try {
    webpush.setVapidDetails(Deno.env.get('VAPID_SUBJECT') || 'mailto:noreply@example.com',
      Deno.env.get('VAPID_PUBLIC_KEY') || '', Deno.env.get('VAPID_PRIVATE_KEY') || '');
    return true;
  } catch (e) {
    console.error('push: VAPID not configured', (e as Error).message);
    return false;
  }
}

// Sends one push to all devices of a user. ok = devices reached, failed = retryable failures,
// removed = expired subscriptions (404/410) deleted on the way, queued = 1 when it waits for the end of the Ruhezeit.
// 20–8 Uhr Berlin every push goes to push_queue (migration push_ruhezeit) and flushPushQueue sends it in the morning;
// without the table it is sent at once as before. opts.now: send now anyway (Admin test push, the morning flush).
// deno-lint-ignore no-explicit-any
export async function pushTo(db: any, userId: string, p: { title: string; body: string; url: string }, opts: { now?: boolean } = {}) {
  if (!opts.now && isQuietHour(new Date())) {
    const { error } = await db.from('push_queue').insert({ user_id: userId, title: p.title, body: p.body, url: p.url });
    if (!error) return { ok: 0, failed: 0, removed: 0, queued: 1 };
    console.error('push: queue failed, sending now', error);
  }
  const { data: subs, error: subErr } = await db.from('push_subscriptions').select('endpoint, p256dh, auth').eq('user_id', userId);
  if (subErr) { console.error('push: load subscriptions failed', subErr); return { ok: 0, failed: 1, removed: 0 }; }
  let ok = 0, failed = 0, removed = 0;
  for (const s of subs || []) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify({ title: p.title, body: p.body, url: p.url }), { TTL: 86400 });
      ok++;
    } catch (e) {
      const code = (e as { statusCode?: number })?.statusCode;
      if (code === 404 || code === 410) {
        await db.from('push_subscriptions').delete().eq('endpoint', s.endpoint);
        removed++;
      } else {
        console.error('push: send failed', code, e);
        failed++;
      }
    }
  }
  return { ok, failed, removed, queued: 0 };
}

// Morning run (send-reminders from 8 Uhr): sends what waited over the Ruhezeit, oldest first, and forgets sent rows after 30 days.
// A failed send stays in the queue for the next run; nobody reached (no device) counts as done.
// deno-lint-ignore no-explicit-any
export async function flushPushQueue(db: any) {
  if (isQuietHour(new Date())) return { sent: 0, skipped: 'quiet' };
  const { data, error } = await db.from('push_queue').select('id, user_id, title, body, url').is('sent_at', null).order('created_at').limit(500);
  if (error) { if (!/push_queue/.test(error.message || '')) console.error('push: load queue failed', error); return { sent: 0 }; }
  // deno-lint-ignore no-explicit-any
  const counts = await mapChunked(data || [], 10, async (q: any) => {
    // claim first: two overlapping morning runs must not both send the same row
    const { data: claimed } = await db.from('push_queue').update({ sent_at: new Date().toISOString() }).eq('id', q.id).is('sent_at', null).select('id');
    if (!claimed || !claimed.length) return 0;
    const r = await pushTo(db, q.user_id, { title: q.title, body: q.body, url: q.url }, { now: true });
    if (r.failed && !r.ok) { await db.from('push_queue').update({ sent_at: null }).eq('id', q.id); return 0; } // retry next run
    return r.ok;
  });
  const sent = counts.reduce((a: number, b: number) => a + b, 0);
  await db.from('push_queue').delete().lt('sent_at', new Date(Date.now() - 30 * 86400000).toISOString());
  return { sent };
}
