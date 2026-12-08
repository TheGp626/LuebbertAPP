// pin-change: logged-in user changes own PIN. Old PIN is verified with the same lockout bookkeeping as pin-login.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { isValidPin, isWrongCredentials, pinPassword } from '../_shared/pin.mjs';
import { beginPinAttempt, clearPinAttempts, failPinAttempt } from '../_shared/pin-attempt.ts';
import { CORS, json } from '../_shared/http.ts';

const serverError = () => json({ error: 'server_error' }, 500);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
  const pub = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });

  const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: au, error: aErr } = jwt ? await admin.auth.getUser(jwt) : { data: null, error: true };
  if (aErr || !au?.user) return json({ error: 'unauthorized' }, 401);
  const id = au.user.id;

  const { data: caller, error: cErr } = await admin.from('app_users').select('id, role, is_active').eq('id', id).maybeSingle();
  if (cErr) { console.error('pin-change: load caller failed', cErr); return serverError(); }
  if (!caller || caller.is_active === false) return json({ error: 'unauthorized' }, 401);
  if (caller.role === 'Gast') return json({ error: 'forbidden' }, 403);

  let input: { old_pin?: unknown; new_pin?: unknown } = {};
  try { input = await req.json(); } catch { return json({ error: 'invalid_input' }, 400); }
  if (!input || !isValidPin(input.old_pin) || !isValidPin(input.new_pin)) return json({ error: 'invalid_pin' });

  // The try is counted before the old PIN is checked
  const v0 = await beginPinAttempt(admin, id);
  if (v0 === 'server') return serverError();
  if (v0) return json(v0);

  // the login email is random per account: take it from the caller's own auth user
  const email = au.user.email;
  if (!email) { console.error('pin-change: caller has no login email'); return serverError(); }
  const { data: sign, error: sErr } = await pub.auth.signInWithPassword({ email, password: pinPassword(input.old_pin as string) });
  if (sErr && !isWrongCredentials(sErr)) { console.error('pin-change: sign-in failed', sErr); return serverError(); }
  if (sErr || !sign?.session) {
    const v = await failPinAttempt(admin, id, 'wrong_pin');
    return v === 'server' ? serverError() : json(v);
  }

  // the old-PIN check opened a session nobody needs
  const { error: oErr } = await admin.auth.admin.signOut(sign.session.access_token, 'local');
  if (oErr) console.error('pin-change: revoke check session failed', oErr);
  const { error: uErr } = await admin.auth.admin.updateUserById(id, { password: pinPassword(input.new_pin as string) });
  if (uErr) { console.error('pin-change: update password failed', uErr); return serverError(); }
  await clearPinAttempts(admin, id);
  return json({ ok: true });
});
