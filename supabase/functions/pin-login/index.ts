// pin-login: personal PIN login. Account id = app_users.id, password derived server-side from the PIN, login email random per account.
// Gast has no PIN (password = GAST_LOGIN_SECRET, no lockout). Others: 5 tries, then a lock that doubles each time (_shared/pin-attempt.ts).
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import {
  firstPinNeedsAdminPin, isLegacyPinEmail, isValidPin, isUuid, isWrongCredentials, newPinEmail, pinPassword,
} from '../_shared/pin.mjs';
import { beginPinAttempt, clearPinAttempts, failPinAttempt } from '../_shared/pin-attempt.ts';
import { CORS, json } from '../_shared/http.ts';

const serverError = () => json({ error: 'server_error' }, 500);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  let input: { user_id?: unknown; pin?: unknown; set?: unknown; admin_pin?: unknown } = {};
  try { input = await req.json(); } catch { return json({ error: 'invalid_input' }, 400); }
  if (!input || !isUuid(input.user_id)) return json({ error: 'invalid_input' }, 400);
  const id = input.user_id as string;

  const url = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const pub = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: user, error: uErr } = await admin.from('app_users').select('id, role, is_active').eq('id', id).maybeSingle();
  if (uErr) { console.error('pin-login: load user failed', uErr); return serverError(); }
  if (!user || user.is_active === false) return json({ error: 'not_found' });

  const isGast = user.role === 'Gast';
  let password: string;
  if (isGast) {
    const secret = Deno.env.get('GAST_LOGIN_SECRET');
    if (!secret) { console.error('pin-login: GAST_LOGIN_SECRET missing'); return serverError(); }
    password = secret;
  } else {
    if (input.pin === undefined || input.pin === null || input.pin === '') return json({ error: 'pin_required' });
    if (!isValidPin(input.pin)) return json({ error: 'invalid_pin' });
    password = pinPassword(input.pin as string);
  }

  let created = false;
  const { data: existing } = await admin.auth.admin.getUserById(id);
  let email = existing?.user?.email || newPinEmail();
  if (existing?.user && isLegacyPinEmail(id, email)) {
    // an account the migration missed: move it to a random email before anything else
    const fresh = newPinEmail();
    const { error: mErr } = await admin.auth.admin.updateUserById(id, { email: fresh, email_confirm: true });
    if (mErr) { console.error('pin-login: move legacy email failed', mErr); return serverError(); }
    email = fresh;
  }
  // client view of has_pin may be stale: never create an account unless the client is explicitly setting a PIN
  if (!isGast && !existing?.user && input.set !== true) return json({ error: 'pin_not_set' });
  if (!isGast && existing?.user && input.set === true) return json({ error: 'pin_already_set' });
  // The try is counted here, before the admin password or the PIN is checked
  if (!isGast) {
    const v = await beginPinAttempt(admin, id);
    if (v === 'server') return serverError();
    if (v) return json(v);
  }
  if (!existing?.user && firstPinNeedsAdminPin(user.role)) {
    if (typeof input.admin_pin !== 'string' || !input.admin_pin) return json({ error: 'admin_pin_required' });
    const { data: ok, error: vErr } = await admin.rpc('verify_admin_pin', { input_pin: input.admin_pin });
    if (vErr) { console.error('pin-login: verify_admin_pin failed', vErr); return serverError(); }
    if (ok !== true) {
      // wrong admin password counts toward this account's lockout (no unlimited guessing of the shared password)
      const v = await failPinAttempt(admin, id, 'admin_pin_wrong');
      return v === 'server' ? serverError() : json(v);
    }
  }
  if (!existing?.user) {
    // getUserById reports "not found" as an error too, so only the missing user matters here
    const { error: cErr } = await admin.auth.admin.createUser({ id, email, password, email_confirm: true });
    if (!cErr) created = true;
    else if (!/already|registered|exists/i.test(cErr.message || '')) {
      console.error('pin-login: create user failed', cErr);
      return serverError();
    }
  }

  const signIn = () => pub.auth.signInWithPassword({ email, password });
  let { data: sign, error: sErr } = await signIn();
  if (isGast && (sErr || !sign?.session)) {
    // Gast secret was rotated: re-sync the account password and retry once
    const { error: uErr2 } = await admin.auth.admin.updateUserById(id, { password });
    if (!uErr2) ({ data: sign, error: sErr } = await signIn());
  }
  if (sErr && !isGast && !isWrongCredentials(sErr)) { console.error('pin-login: sign-in failed', sErr); return serverError(); }
  if (sErr || !sign?.session) {
    if (isGast) { console.error('pin-login: Gast sign-in failed', sErr); return serverError(); }
    const v = await failPinAttempt(admin, id, 'wrong_pin');
    return v === 'server' ? serverError() : json(v);
  }

  if (!isGast) await clearPinAttempts(admin, id);
  return json({ session: { access_token: sign.session.access_token, refresh_token: sign.session.refresh_token }, created });
});
