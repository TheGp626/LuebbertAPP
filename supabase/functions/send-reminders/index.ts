// send-reminders: daily 9:00 (Berlin) reminders for planned jobs without a protocol.
// Day 1–5 after the job → Web Push to the AL; from day 6 one mail to the PL (retried until day 10).
// Jobs come from project folders (einsaetze) and, when switched on, from the Wochenplan (AL + date).
// Cron runs several times in the 9:00 hour; reminder_log / plan_reminder_log make later runs no-ops and retry failures.
// Body: { mode? ("evening" → evening push), force?, only_user_id?, dry_run? (list only, send/log nothing), plan_override? (daily dry runs: treat plan reminders as on) } or { mode: "test", user_id } (test push, Admin only)
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { berlinDate, isBerlinNineAm, classify, groupPushes, plMail, mergePlanJobs, groupPlanPushes, planJobVenue, planWindowStart, buildEveningPushes, berlinHour, planMailLogKeys, pendingPlIds, testPush, testPushResult, dropWaivedPlanRows, LOOKBACK_DAYS, isHoursCheckDay, hoursCheckPush, inactivityPlan } from './reminders.mjs';
import { gmailConfigured, sendGmail } from '../_shared/gmail.ts';
import { loadSettings } from '../_shared/settings.ts';
import { callerRole, isAdminRole } from '../_shared/caller.ts';
import { stripDebug, wantsDebug } from '../_shared/debug-input.mjs';
import { pushTo, vapidReady, flushPushQueue } from '../_shared/push.ts';
import { chooseRecipient, emailOf } from '../_shared/recipient.mjs';
import { planGuessAction } from '../_shared/plan-time.mjs';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

function shiftDate(iso: string, days: number) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

type Input = { force?: boolean; only_user_id?: string; dry_run?: boolean; plan_override?: boolean; mode?: string; user_id?: string; pin?: string };
// deno-lint-ignore no-explicit-any
type Db = any;

async function runDaily(db: Db, input: Input, settings: Record<string, unknown>, now: Date) {
  if (!input.force && !isBerlinNineAm(now)) return json({ skipped: 'not_9am' });
  // Pushes that waited over the Ruhezeit (20–8 Uhr) go out first, whatever the reminder switches say
  if (!input.dry_run && vapidReady()) {
    try { await flushPushQueue(db); } catch (e) { console.error('send-reminders: push queue flush failed', e); }
  }
  const inactivity = await runInactivity(db, input, settings, berlinDate(now));
  if (!settings.reminders_enabled && !input.dry_run) return json({ skipped: 'disabled', inactivity });
  const today = berlinDate(now);
  const from = shiftDate(today, -LOOKBACK_DAYS), to = shiftDate(today, -1);
  const dry = !!input.dry_run;
  const hoursCheck = await runHoursCheck(db, input, settings, today);

  // ── Folder jobs ──
  let q = db.from('einsaetze')
    .select(`id, date, action, al_id, cancelled,
      folder:project_folders(name, pl_id, pl:app_users!project_folders_pl_id_fkey(full_name, app_user_private(email))),
      al:app_users!einsaetze_al_id_fkey(full_name)`)
    .eq('cancelled', false).gte('date', from).lte('date', to);
  if (input.only_user_id) q = q.eq('al_id', input.only_user_id);
  const { data: einsaetze, error } = await q;
  if (error) { console.error('send-reminders: load einsaetze failed', error); return json({ error: 'db_error' }, 500); }

  // ── Plan jobs (AL + date) ──
  let planJobs: ReturnType<typeof mergePlanJobs> = [];
  const planOn = settings.plan_reminders_enabled || (dry && input.plan_override);
  if (planOn) {
    // Only jobs from the day the switch went on (dry-run overrides look at the whole window)
    let planFrom = from;
    if (settings.plan_reminders_enabled) {
      const { data: sw } = await db.from('app_settings').select('updated_at').eq('key', 'plan_reminders_enabled').maybeSingle();
      planFrom = planWindowStart(from, sw?.updated_at || null);
    }
    let pq = db.from('plan_assignments')
      .select('user_id, role, shift:plan_shifts!inner(key, date, venue, title, wann, ap_user_id)')
      .eq('role', 'AL').not('user_id', 'is', null)
      .gte('shift.date', planFrom).lte('shift.date', to);
    if (input.only_user_id) pq = pq.eq('user_id', input.only_user_id);
    const { data: rows, error: rErr } = await pq;
    if (rErr) { console.error('send-reminders: load plan failed', rErr); return json({ error: 'db_error' }, 500); }
    // "Kein Protokoll nötig" in the Protokoll-Übersicht: no push and no PL mail for those (a failed read reminds as before)
    const { data: waivers, error: wvErr } = await db.from('protocol_waivers').select('shift_keys').gte('date', planFrom).lte('date', to);
    if (wvErr) console.error('send-reminders: load protocol_waivers failed', wvErr);
    const planRows = (rows || []).map((r: Db) => ({ key: r.shift.key, al_id: r.user_id, date: r.shift.date, venue: r.shift.venue,
      title: r.shift.title, wann: r.shift.wann, ap_user_id: r.shift.ap_user_id }));
    planJobs = mergePlanJobs(einsaetze || [], dropWaivedPlanRows(planRows, wvErr ? [] : waivers));
  }
  if (!(einsaetze || []).length && !planJobs.length) return json({ pushed: 0, mailed: 0, removed_subscriptions: 0, hours_check: hoursCheck, ...(dry ? { dry_run: true } : {}) });

  // Which (al_id, date) pairs already have a protocol
  const all = [...(einsaetze || []), ...planJobs];
  const { data: prots, error: pErr } = await db.from('protocols').select('al_id, date')
    .in('al_id', [...new Set(all.map(e => e.al_id))]).in('date', [...new Set(all.map(e => e.date))]);
  if (pErr) { console.error('send-reminders: load protocols failed', pErr); return json({ error: 'db_error' }, 500); }
  const done = new Set((prots || []).map((p: Db) => `${p.al_id}|${p.date}`));

  // Today's sends (any kind) + PL mails from earlier days; a failed read must not cause double sends
  let already = new Set<string>(), plMailedEarlier = new Set<string>();
  if ((einsaetze || []).length) {
    const { data: logged, error: logErr } = await db.from('reminder_log').select('einsatz_id, kind, day')
      .in('einsatz_id', einsaetze.map((e: Db) => e.id)).or(`day.eq.${today},kind.eq.pl_mail`);
    if (logErr) { console.error('send-reminders: load reminder_log failed', logErr); return json({ error: 'db_error' }, 500); }
    already = new Set((logged || []).filter((l: Db) => l.day === today).map((l: Db) => `${l.einsatz_id}|${l.kind}`));
    plMailedEarlier = new Set((logged || []).filter((l: Db) => l.kind === 'pl_mail').map((l: Db) => l.einsatz_id));
  }
  // planPlMailed: "al_id|date|pl_id" of PL mails already sent (kind 'pl_mail:<pl_id>'), so a retry skips them
  let planAlready = new Set<string>(), planMailedEarlier = new Set<string>(), planPlMailed = new Set<string>();
  if (planJobs.length) {
    // Bounded to the job window: the log keeps growing and PostgREST caps unbounded reads
    const { data: pl, error: plErr } = await db.from('plan_reminder_log').select('al_id, date, day, kind')
      .in('al_id', [...new Set(planJobs.map(j => j.al_id))]).gte('date', from).lte('date', to)
      .or(`day.eq.${today},kind.eq.pl_mail,kind.like.pl_mail:*`);
    if (plErr) { console.error('send-reminders: load plan_reminder_log failed', plErr); return json({ error: 'db_error' }, 500); }
    planAlready = new Set((pl || []).filter((l: Db) => l.day === today).map((l: Db) => `${l.al_id}|${l.date}|${l.kind}`));
    planMailedEarlier = new Set((pl || []).filter((l: Db) => l.kind === 'pl_mail').map((l: Db) => `${l.al_id}|${l.date}`));
    planPlMailed = new Set((pl || []).filter((l: Db) => String(l.kind).startsWith('pl_mail:')).map((l: Db) => `${l.al_id}|${l.date}|${String(l.kind).slice(8)}`));
  }

  // ── Classify ──
  const pushItems: Db[] = [], mailItems: Db[] = [], planPush: typeof planJobs = [], planMail: typeof planJobs = [];
  for (const e of einsaetze || []) {
    const kind = classify(e, done.has(`${e.al_id}|${e.date}`), today, plMailedEarlier.has(e.id));
    if (kind === 'none' || already.has(`${e.id}|${kind}`)) continue;
    const folderName = e.folder?.name || 'Projekt';
    if (kind === 'push') pushItems.push({ einsatz: e, folderName });
    else mailItems.push({ einsatz: e, folderName, alName: e.al?.full_name || '—' });
  }
  for (const j of planJobs) {
    const k = `${j.al_id}|${j.date}`;
    const kind = classify(j, done.has(k), today, planMailedEarlier.has(k));
    if (kind === 'none' || planAlready.has(`${k}|${kind}`)) continue;
    (kind === 'push' ? planPush : planMail).push(j);
  }

  // Names/emails for plan ALs and PLs
  const userIds = [...new Set([...planMail.map(j => j.al_id), ...planMail.flatMap(j => j.pl_ids)])];
  const users = new Map<string, { full_name: string; email: string | null }>();
  if (userIds.length) {
    const { data: us, error: uErr } = await db.from('app_users').select('id, full_name, app_user_private(email)').in('id', userIds);
    if (uErr) { console.error('send-reminders: load users failed', uErr); return json({ error: 'db_error' }, 500); }
    (us || []).forEach((u: Db) => users.set(u.id, { full_name: u.full_name, email: emailOf(u) || null }));
  }

  const folderPushes = groupPushes(pushItems), planPushes = groupPlanPushes(planPush);
  // PL mails: one per PL; plan jobs without PL go to the 'none' bucket like folders without PL
  type MailGroup = { plId: string | null; plName: string; plEmail: string; items: Db[]; logFolder: string[]; logPlan: { al_id: string; date: string }[] };
  const groups = new Map<string, MailGroup>();
  const group = (plId: string | null, plName: string, plEmail: string) => {
    const key = plId || 'none';
    if (!groups.has(key)) groups.set(key, { plId, plName, plEmail, items: [], logFolder: [], logPlan: [] });
    return groups.get(key)!;
  };
  for (const it of mailItems) {
    const g = group(it.einsatz.folder?.pl_id || null, it.einsatz.folder?.pl?.full_name || 'keine PL', emailOf(it.einsatz.folder?.pl));
    g.items.push(it); g.logFolder.push(it.einsatz.id);
  }
  // A plan job whose PLs were all mailed in an earlier run (only the aggregate log is missing) counts as resolved
  const planResults: { keys: { al_id: string; date: string }[]; resolved: boolean }[] = [];
  for (const j of planMail) {
    const item = { einsatz: { date: j.date, action: planGuessAction(j.wann) }, folderName: planJobVenue(j), alName: users.get(j.al_id)?.full_name || '—' };
    const pls = pendingPlIds(j, planPlMailed);
    if (!pls.length) planResults.push({ keys: [{ al_id: j.al_id, date: j.date }], resolved: true });
    for (const plId of pls) {
      const u = plId ? users.get(plId) : null;
      const g = group(plId, u?.full_name || 'keine PL', u?.email || '');
      g.items.push(item);
      if (!g.logPlan.some(x => x.al_id === j.al_id && x.date === j.date)) g.logPlan.push({ al_id: j.al_id, date: j.date });
    }
  }
  const testRecipient = Deno.env.get('TEST_RECIPIENT') || '';
  const mailPlans = [...groups.values()].map(g => ({ g, rcpt: chooseRecipient({ mailEnabled: true, testMode: settings.mail_test_mode as boolean,
    testRecipient, plEmail: g.plEmail, plId: g.plId }), m: plMail(g.items) }));

  if (dry) {
    return json({ dry_run: true, hours_check: hoursCheck, enabled: settings.reminders_enabled, plan_enabled: settings.plan_reminders_enabled,
      pushes: [...folderPushes.map(p => ({ al_id: p.al_id, title: p.title, body: p.body, url: p.url })), ...planPushes.map(p => ({ al_id: p.al_id, title: p.title, body: p.body, url: p.url }))],
      mails: mailPlans.map(x => ({ pl: x.g.plName, to: x.rcpt.to ? (x.rcpt.test ? 'TEST_RECIPIENT' : 'PL') : null, reason: x.rcpt.reason, subject: x.m.subject })) });
  }

  const log = async (ids: string[], kind: 'push' | 'pl_mail') => {
    if (!ids.length) return;
    const { error: lErr } = await db.from('reminder_log').upsert(ids.map(id => ({ einsatz_id: id, day: today, kind })), { ignoreDuplicates: true });
    if (lErr) console.error('send-reminders: log failed', lErr);
  };
  const logPlan = async (keys: { al_id: string; date: string }[], kind: string) => {
    if (!keys.length) return;
    const { error: lErr } = await db.from('plan_reminder_log').upsert(keys.map(k => ({ ...k, day: today, kind })), { ignoreDuplicates: true });
    if (lErr) console.error('send-reminders: plan log failed', lErr);
  };

  // ── Push (one per AL and source) ──
  let pushed = 0, removed = 0;
  const vapid = (folderPushes.length || planPushes.length) ? vapidReady() : false;
  if (vapid) {
    for (const g of folderPushes) {
      const r = await pushTo(db, g.al_id, g);
      pushed += r.ok; removed += r.removed;
      // Logged when at least one device got it, or when there's nothing to retry (no device / only dead ones)
      if (r.ok > 0 || r.failed === 0) await log(g.einsatz_ids, 'push');
    }
    for (const g of planPushes) {
      const r = await pushTo(db, g.al_id, g);
      pushed += r.ok; removed += r.removed;
      if (r.ok > 0 || r.failed === 0) await logPlan(g.keys, 'push');
    }
  }

  // ── Day-6 mail (one per PL) ──
  let mailed = 0;
  // A plan job with several PLs is logged only when all of its PL mails are resolved (planMailLogKeys)
  for (const { g, rcpt, m } of mailPlans) {
    if (rcpt.reason === 'no_pl' || rcpt.reason === 'no_email') {
      console.error('send-reminders: kein PL/E-Mail für', g.items.map((it: Db) => it.folderName).join(', '));
      await log(g.logFolder, 'pl_mail'); planResults.push({ keys: g.logPlan, resolved: true }); // nothing to retry
      continue;
    }
    if (rcpt.reason || !gmailConfigured()) { // not_configured / no Gmail → retried
      console.error('send-reminders: PL mail held back', rcpt.reason || 'gmail_not_configured');
      planResults.push({ keys: g.logPlan, resolved: false });
      continue;
    }
    try {
      await sendGmail({ to: rcpt.to!, subject: rcpt.test ? `[TEST → ${g.plName}] ${m.subject}` : m.subject, text: m.text, html: m.html });
      mailed++;
      // Test mode only goes to TEST_RECIPIENT: the real PL must still get the mail after test mode is switched off
      if (rcpt.test) { planResults.push({ keys: g.logPlan, resolved: false }); continue; }
      await log(g.logFolder, 'pl_mail');
      // Remember this PL per plan job: if another PL's mail fails, the retry does not mail this PL again
      if (g.plId) await logPlan(g.logPlan, `pl_mail:${g.plId}`);
      planResults.push({ keys: g.logPlan, resolved: true });
    } catch (e) {
      console.error('send-reminders: PL mail failed', e);
      planResults.push({ keys: g.logPlan, resolved: false });
    }
  }
  await logPlan(planMailLogKeys(planResults), 'pl_mail');

  return json({ pushed, mailed, removed_subscriptions: removed, hours_check: hoursCheck, inactivity, ...((folderPushes.length || planPushes.length) && !vapid ? { push_skipped: 'vapid_not_configured' } : {}) });
}

// Automatische Abmeldung (migration 20261224): only with the switch auto_deregister_enabled (a dry run lists it anyway).
// 4 weeks → person + Personalteam, 1 week before → Vorwarnung, due → inactive + Personalteam. inactivity_notices keeps
// every message to once per person, stage and episode. Never fails the daily run.
async function runInactivity(db: Db, input: Input, settings: Record<string, unknown>, today: string) {
  if (!settings.auto_deregister_enabled && !input.dry_run) return { skipped: 'disabled' };
  try {
    const { data: rows, error } = await db.rpc('inactivity_watch', { p_today: today });
    if (error) throw error;
    if (!rows || !rows.length) return { people: 0 };
    const { data: sentRows, error: sErr } = await db.from('inactivity_notices').select('user_id, stage, since').in('user_id', rows.map((r: Db) => r.user_id));
    if (sErr) throw sErr;
    const { data: team, error: tErr } = await db.from('app_users').select('id').eq('personalteam', true).not('is_active', 'is', false);
    if (tErr) throw tErr;
    const plan = inactivityPlan(rows, new Set((sentRows || []).map((s: Db) => `${s.user_id}|${s.stage}|${s.since}`)), (team || []).map((u: Db) => u.id));
    if (input.dry_run) return { dry_run: true, enabled: settings.auto_deregister_enabled, ...plan };
    let done: string[] = [];
    if (plan.deregister.length) {
      const { data: ids, error: dErr } = await db.rpc('deregister_inactive', { p_ids: plan.deregister, p_today: today });
      if (dErr) throw dErr;
      done = (ids || []).map((x: Db) => (typeof x === 'string' ? x : x.deregister_inactive));
    }
    // a person the database did not set inactive (activity came in meanwhile) gets no „abgemeldet“ message and no log
    const skip = new Set(plan.deregister.filter((id: string) => !done.includes(id)));
    const pushes = plan.pushes.filter((p: Db) => !(p.stage === 'abgemeldet' && skip.has(p.about)));
    let pushed = 0;
    if (vapidReady()) for (const p of pushes) pushed += (await pushTo(db, p.user_id, { title: p.title, body: p.body, url: p.url })).ok;
    const log = plan.log.filter((l: Db) => !(l.stage === 'abgemeldet' && skip.has(l.user_id)));
    if (log.length) {
      const { error: lErr } = await db.from('inactivity_notices').upsert(log, { ignoreDuplicates: true });
      if (lErr) console.error('send-reminders: inactivity log failed', lErr);
    }
    return { people: rows.length, deregistered: done.length, pushed };
  } catch (e) {
    console.error('send-reminders: inactivity failed', e);
    return { error: 'failed' };
  }
}

// "Check mal deine Stunden" (Jenni, 25.11.2026): once a month to everyone with push (not Gast), logged per person in
// plan_reminder_log (kind 'hours_check', date = day = today), so the later runs in the 9:00 hour send nothing twice.
// Never fails the daily run: an error is logged and reported.
async function runHoursCheck(db: Db, input: Input, settings: Record<string, unknown>, today: string) {
  const cutoff = Number(settings.billing_cutoff);
  // force (an Admin re-running the daily reminders) must not push this to everyone; a dry run only counts
  if (!input.dry_run && !isHoursCheckDay(today, cutoff)) return { skipped: 'not_today' };
  try {
    let q = db.from('push_subscriptions').select('user_id, app_users!inner(role, is_active)').eq('app_users.is_active', true).neq('app_users.role', 'Gast');
    if (input.only_user_id) q = q.eq('user_id', input.only_user_id);
    const { data: subs, error } = await q;
    if (error) throw error;
    const users = [...new Set((subs || []).map((s: Db) => s.user_id))] as string[];
    if (!users.length) return { pushed: 0 };
    const { data: logged, error: lErr } = await db.from('plan_reminder_log').select('al_id').in('al_id', users).eq('date', today).eq('day', today).eq('kind', 'hours_check');
    if (lErr) throw lErr;
    const done = new Set((logged || []).map((l: Db) => l.al_id));
    const todo = users.filter((u) => !done.has(u));
    if (input.dry_run) return { dry_run: true, users: todo.length };
    if (!todo.length) return { pushed: 0 };
    if (!vapidReady()) return { pushed: 0, push_skipped: 'vapid_not_configured' };
    const p = hoursCheckPush(cutoff);
    let pushed = 0;
    for (const u of todo) {
      const r = await pushTo(db, u, p);
      pushed += r.ok;
      if (r.ok > 0 || r.failed === 0) {
        const { error: wErr } = await db.from('plan_reminder_log').upsert({ al_id: u, date: today, day: today, kind: 'hours_check' }, { ignoreDuplicates: true });
        if (wErr) console.error('send-reminders: hours check log failed', wErr);
      }
    }
    return { pushed, users: todo.length };
  } catch (e) {
    console.error('send-reminders: hours check failed', e);
    return { error: 'failed' };
  }
}

// Evening push (cron 'send-evening-push', body {"mode":"evening"}): one message per AL about tomorrow.
// Runs every 15 min in the afternoon/evening; sends once the Berlin hour equals evening_push_hour, at most once per AL per evening.
async function runEvening(db: Db, input: Input, settings: Record<string, unknown>, now: Date) {
  const dry = !!input.dry_run;
  if (!settings.evening_push_enabled && !dry) return json({ skipped: 'disabled' });
  if (!input.force && berlinHour(now) !== settings.evening_push_hour) return json({ skipped: 'not_time' });
  const today = berlinDate(now), tomorrow = shiftDate(today, 1);

  let pq = db.from('plan_assignments')
    .select('user_id, shift:plan_shifts!inner(date, sort, venue, title, wann, ap, open_slots, plan_assignments(name, role, user_id))')
    .eq('role', 'AL').not('user_id', 'is', null).eq('shift.date', tomorrow);
  if (input.only_user_id) pq = pq.eq('user_id', input.only_user_id);
  const { data: rows, error: rErr } = await pq;
  if (rErr) { console.error('send-reminders: evening plan load failed', rErr); return json({ error: 'db_error' }, 500); }
  let fq = db.from('einsaetze').select('al_id, date, action, folder:project_folders(name)').eq('cancelled', false).eq('date', tomorrow);
  if (input.only_user_id) fq = fq.eq('al_id', input.only_user_id);
  const { data: folder, error: fErr } = await fq;
  if (fErr) { console.error('send-reminders: evening folder load failed', fErr); return json({ error: 'db_error' }, 500); }

  const agency = ['Zenjob', 'ROCKiT'];
  const items = [
    ...(rows || []).sort((a: Db, b: Db) => a.shift.sort - b.shift.sort).map((r: Db) => ({
      al_id: r.user_id, date: tomorrow, source: 'plan', venue: r.shift.venue || 'Einsatz', title: r.shift.title || '',
      wann: r.shift.wann ? String(r.shift.wann).split('\n') : [],
      team: (r.shift.plan_assignments || []).filter((a: Db) => a.user_id !== r.user_id && agency.indexOf(a.role) === -1).map((a: Db) => String(a.name || '').split(' ')[0]).filter(Boolean),
      open: r.shift.open_slots || [], pl: r.shift.ap || null,
    })),
    ...(folder || []).map((e: Db) => ({ al_id: e.al_id, date: tomorrow, source: 'folder', folderName: e.folder?.name || 'Projekt', action: e.action })),
  ];
  if (!items.length) return json({ pushed: 0, ...(dry ? { dry_run: true, pushes: [] } : {}) });

  const { data: logged, error: lErr } = await db.from('plan_reminder_log').select('al_id')
    .in('al_id', [...new Set(items.map(i => i.al_id))]).eq('date', tomorrow).eq('day', today).eq('kind', 'evening');
  if (lErr) { console.error('send-reminders: evening log read failed', lErr); return json({ error: 'db_error' }, 500); }
  const done = new Set((logged || []).map((l: Db) => l.al_id));
  const pushes = buildEveningPushes(items.filter(i => !done.has(i.al_id)));
  if (dry) return json({ dry_run: true, enabled: settings.evening_push_enabled, hour: settings.evening_push_hour, tomorrow, pushes });
  if (!pushes.length) return json({ pushed: 0 });
  if (!vapidReady()) return json({ pushed: 0, push_skipped: 'vapid_not_configured' });

  let pushed = 0, removed = 0;
  for (const p of pushes) {
    const r = await pushTo(db, p.al_id, p);
    pushed += r.ok; removed += r.removed;
    if (r.ok > 0 || r.failed === 0) {
      const { error: wErr } = await db.from('plan_reminder_log')
        .upsert({ al_id: p.al_id, date: tomorrow, day: today, kind: 'evening' }, { ignoreDuplicates: true });
      if (wErr) console.error('send-reminders: evening log failed', wErr);
    }
  }
  return json({ pushed, users: pushes.length, removed_subscriptions: removed });
}

// Test push from the admin page: one fixed message to all devices of one user, nothing logged.
// A logged-in Admin is enough (checked from the JWT in callerRole); old apps still send a pin, it is ignored.
async function runTest(db: Db, input: Input, now: Date, isAdmin: boolean) {
  if (!isAdmin) return json({ error: 'forbidden' }, 403);
  if (!input.user_id) return json({ error: 'missing_input' }, 400);
  if (!vapidReady()) return json({ error: 'vapid_not_configured' }, 500);
  // the Admin's test: at once, also at night
  return json(testPushResult(await pushTo(db, input.user_id, testPush(now.toISOString()), { now: true })));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  let input: Input = {};
  try { input = await req.json(); } catch { /* empty body from cron */ }

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const now = new Date();
  // Cron calls with the anon key and no switches; only an Admin may test, dry-run or force
  const isAdmin = (input.mode === 'test' || wantsDebug(input)) && isAdminRole(await callerRole(db, req));
  if (input.mode === 'test') return runTest(db, input, now, isAdmin);
  input = stripDebug(input, isAdmin) as Input;
  const settings = await loadSettings(db);
  return input.mode === 'evening' ? runEvening(db, input, settings, now) : runDaily(db, input, settings, now);
});
