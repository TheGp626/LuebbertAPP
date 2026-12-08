// auto-deregister: daily (cron 'auto-deregister-daily', 9:05 Berlin in winter) automatische Abmeldung, only while the tick
// „Automatisch abmelden“ (app_settings.auto_deregister_enabled, Admin → Einstellungen → Personal) is on.
// 4 weeks without an Einsatz → push to the person and the Personalteam, 1 week before → Vorwarnung, due (inactive_months)
// → set inactive (deregister_inactive) and tell the Personalteam. inactivity_notices keeps every message to once per
// person, stage and episode, so a second run the same day sends nothing. Rule: public.inactivity_watch (migration 20261224).
// Body: {} from cron; { dry_run: true } (Admin only) lists what would happen, also while the tick is off.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { pushTo, vapidReady } from '../_shared/push.ts';
import { loadSettings } from '../_shared/settings.ts';
import { callerRole, isAdminRole } from '../_shared/caller.ts';
import { inactivityPlan } from '../_shared/inactivity.mjs';
import { isQuietHour } from '../_shared/quiet.mjs';
import { CORS, json } from '../_shared/http.ts';

// deno-lint-ignore no-explicit-any
type Db = any;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  let input: { dry_run?: boolean } = {};
  try { input = await req.json(); } catch { /* empty body from cron */ }
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const dry = !!input.dry_run && isAdminRole(await callerRole(db, req));
  const settings = await loadSettings(db);
  if (!settings.auto_deregister_enabled && !dry) return json({ skipped: 'disabled' });
  if (!dry && isQuietHour(new Date())) return json({ skipped: 'quiet_hours' }); // never at night: messages would only wait
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date());
  try {
    const { data: rows, error } = await db.rpc('inactivity_watch', { p_today: today });
    if (error) throw error;
    if (!rows || !rows.length) return json({ people: 0 });
    const { data: sentRows, error: sErr } = await db.from('inactivity_notices').select('user_id, stage, since').in('user_id', rows.map((r: Db) => r.user_id));
    if (sErr) throw sErr;
    const { data: team, error: tErr } = await db.from('app_users').select('id').eq('personalteam', true).not('is_active', 'is', false);
    if (tErr) throw tErr;
    const plan = inactivityPlan(rows, new Set((sentRows || []).map((s: Db) => `${s.user_id}|${s.stage}|${s.since}`)), (team || []).map((u: Db) => u.id));
    if (dry) return json({ dry_run: true, enabled: settings.auto_deregister_enabled, people: rows.length, deregister: plan.deregister.length, pushes: plan.pushes.length });
    let done: string[] = [];
    if (plan.deregister.length) {
      const { data: ids, error: dErr } = await db.rpc('deregister_inactive', { p_ids: plan.deregister, p_today: today });
      if (dErr) throw dErr;
      done = (ids || []).map((x: Db) => (typeof x === 'string' ? x : x.deregister_inactive));
    }
    // someone the database did not set inactive (an Einsatz came in meanwhile) gets no „abgemeldet“ message and no log
    const skip = new Set(plan.deregister.filter((id: string) => !done.includes(id)));
    // Claim the log first: the endpoint takes the public anon key, so two runs can overlap; only the run whose insert
    // created the row sends that person's messages (a failed claim sends all, as before)
    const log = plan.log.filter((l: Db) => !(l.stage === 'abgemeldet' && skip.has(l.user_id)));
    let claimed: Set<string> | null = new Set();
    if (log.length) {
      const { data: got, error: lErr } = await db.from('inactivity_notices').upsert(log, { ignoreDuplicates: true }).select('user_id, stage');
      if (lErr) { console.error('auto-deregister: log failed', lErr); claimed = null; }
      else claimed = new Set((got || []).map((r: Db) => `${r.user_id}|${r.stage}`));
    }
    let pushed = 0;
    if (vapidReady()) {
      for (const p of plan.pushes) {
        if (p.stage === 'abgemeldet' && skip.has(p.about)) continue;
        if (claimed && !claimed.has(`${p.about}|${p.stage}`)) continue;
        pushed += (await pushTo(db, p.user_id, { title: p.title, body: p.body, url: p.url })).ok;
      }
    }
    return json({ people: rows.length, deregistered: done.length, pushed });
  } catch (e) {
    console.error('auto-deregister failed', e);
    return json({ error: 'failed' }, 500);
  }
});
