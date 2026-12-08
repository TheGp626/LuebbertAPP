// PIN tries for pin-login and pin-change (migration 20270106_pin_sperre_atomar): a try is counted BEFORE the PIN is
// checked, so parallel requests can't get more guesses than allowed. Without the migration the old read-then-count
// path is used (code must run before its migration is applied).
import { PIN_LOCK_MIN, PIN_MAX_FAILS, lockoutRemainingMin } from './pin.mjs';

// deno-lint-ignore no-explicit-any
type Db = any;
type Verdict = { error: string; minutes?: number; remaining?: number } | null;
const missing = (e: { code?: string; message?: string } | null) => !!e && (e.code === 'PGRST202' || /pin_attempt_/.test(e.message || ''));

// null = go on and check the PIN; otherwise the answer for the client ({ error: 'locked', minutes }) or 'server'
export async function beginPinAttempt(db: Db, userId: string): Promise<Verdict | 'server'> {
  let { data, error } = await db.rpc('pin_attempt_begin', { p_user_id: userId, p_max: PIN_MAX_FAILS, p_lock_min: PIN_LOCK_MIN });
  if (missing(error)) ({ data, error } = await db.from('pin_lockouts').select('failed_count, locked_until').eq('user_id', userId).maybeSingle());
  if (error) { console.error('pin: begin attempt failed', error); return 'server'; }
  const mins = lockoutRemainingMin(data, new Date());
  return mins > 0 ? { error: 'locked', minutes: mins } : null;
}

// After a wrong PIN (or wrong admin password): wrongError is 'wrong_pin' / 'admin_pin_wrong'
export async function failPinAttempt(db: Db, userId: string, wrongError: string): Promise<Verdict | 'server'> {
  let { data, error } = await db.rpc('pin_attempt_failed', { p_user_id: userId, p_max: PIN_MAX_FAILS, p_lock_min: PIN_LOCK_MIN });
  if (missing(error)) ({ data, error } = await db.rpc('pin_register_failure', { p_user_id: userId, p_max: PIN_MAX_FAILS, p_lock_min: PIN_LOCK_MIN }));
  if (error) { console.error('pin: register failure failed', error); return 'server'; }
  const mins = lockoutRemainingMin(data, new Date());
  if (mins > 0) return { error: 'locked', minutes: mins };
  return { error: wrongError, remaining: Math.max(0, PIN_MAX_FAILS - (data?.failed_count ?? 0)) };
}

export async function clearPinAttempts(db: Db, userId: string) {
  const { error } = await db.from('pin_lockouts').delete().eq('user_id', userId);
  if (error) console.error('pin: clear lockout failed', error);
}
