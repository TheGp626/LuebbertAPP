import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askRef, askLabel, askPush, mayAsk, mayBeAsked } from './ask.mjs';

test('askRef: plan entry or Auftrag phase, anything else refused', () => {
  assert.equal(askRef({ kind: 'shift', week_id: '11111111-2222-3333-4444-555555555555', shift_key: 'mo|estrel' }), 'shift:11111111-2222-3333-4444-555555555555|mo|estrel');
  assert.equal(askRef({ kind: 'order', job_no: '26-0415.01', phase: 'setup' }), 'order:26-0415.01|setup');
  assert.equal(askRef({ kind: 'order', job_no: '26-0415', phase: 'setup' }), null);
  assert.equal(askRef({ kind: 'shift', week_id: 'x', shift_key: 'k' }), null);
  assert.equal(askRef({ kind: 'shift', week_id: '11111111-2222-3333-4444-555555555555', shift_key: '' }), null);
  assert.equal(askRef(null), null);
});

test('askLabel / askPush: one clean line, first name of the asker, link that opens the Ja/Nein popup', () => {
  assert.equal(askLabel(' Fr 28.11.\n07:00 \u0007 Estrel '), 'Fr 28.11. 07:00 Estrel');
  assert.equal(askLabel('x'.repeat(200)).length, 120);
  const p = askPush('Jenni Muster', 'Fr 28.11. · Estrel');
  assert.equal(p.title, 'Hast du Zeit?');
  assert.equal(p.body, 'Jenni fragt: Fr 28.11. · Estrel. Tippen zum Antworten.');
  assert.equal(p.url, './index.html?ask=1');
});

test('mayAsk: Admin or „Sieht Bewerbungen“, never inactive', () => {
  assert.equal(mayAsk({ role: 'Admin' }), true);
  assert.equal(mayAsk({ role: 'PL', plan_interest_viewer: true }), true);
  assert.equal(mayAsk({ role: 'PL' }), false);
  assert.equal(mayAsk({ role: 'Admin', is_active: false }), false);
  assert.equal(mayAsk(null), false);
});

test('mayBeAsked: only active, unlocked for Verfügbarkeit, never Gast', () => {
  assert.equal(mayBeAsked({ role: 'MA', availability_enabled: true }), true);
  assert.equal(mayBeAsked({ role: 'MA' }), false);
  assert.equal(mayBeAsked({ role: 'MA', availability_enabled: true, is_active: false }), false);
  assert.equal(mayBeAsked({ role: 'Gast', availability_enabled: true }), false);
  assert.equal(mayBeAsked({ role: 'MA' }, true), true);
  assert.equal(mayBeAsked({ role: 'Gast' }, true), false);
  assert.equal(mayBeAsked(null), false);
  assert.equal(mayBeAsked({ role: 'MA', availability_enabled: true, paused_until: '2026-12-31' }, false, '2026-12-01'), false);
  assert.equal(mayBeAsked({ role: 'MA', availability_enabled: true, paused_until: '2026-11-30' }, false, '2026-12-01'), true);
});
