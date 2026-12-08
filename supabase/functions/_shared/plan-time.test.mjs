// Run: node --test supabase/functions/_shared/plan-time.test.mjs
// The Edge Function copy must behave exactly like js/plan-parser.js (browser).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { planWhen, planGuessAction } from './plan-time.mjs';

const browser = createRequire(import.meta.url)('../../../js/plan-parser.js');

const whenCases = [
  ['Aufbau: 8 - 9 Uhr', 'Abbau: 12 Uhr'], ['Aufbau Team 1: 8 Uhr', '@Team: Material bereits vor Ort!!'], ['19.30 - 21 Uhr'],
  ['Abbau: 0.30 Uhr'], ['Aufbau Deko: bis 11 Uhr'], ['Abbau: ab 17 Uhr'], ['Umbau: 16 - 19 Uhr', 'Leergut hinter Vorhang'],
  ['Aufbau Barhocker & Deko : 10 Uhr'], ['KW 45-46'], ['Aufbau: nach Aufbau gedatec'], [],
  ['Abbau: 21 – 24 Uhr'], ['Abbau: 22 — 2 Uhr'], ['Abbau: 24 Uhr'], ['Aufbau: 9:60 Uhr'], ['Abbau: 8 - 9.75 Uhr'],
];
const actionCases = [['Aufbau: 9 - 14 Uhr', 'Abbau: 0.30 Uhr'], ['Abbau: 8 - 11 Uhr'], ['Umbau: 16 - 19 Uhr'], [],
  ['Abbau 01.30 - 6 Uhr', '(Umbau auf Plenum)'], ['Anlieferung: 13 Uhr', 'Schnellaufbau: 16 - 19 Uhr'], ['Umbau: 14 Uhr', 'Abbau: 22 Uhr'],
  ['Teilabbau 22 Uhr'], ['Teilaufbau: 9 Uhr', 'Abbau: 22 Uhr'], ['Umstellen: 10 Uhr'], ['Abbau: 8 Uhr', 'Aufbau: 9 Uhr']];

test('planWhen matches the browser parser', () => {
  whenCases.forEach(c => assert.deepEqual(planWhen(c), browser.planWhen(c), JSON.stringify(c)));
});

test('planGuessAction matches the browser parser', () => {
  actionCases.forEach(c => assert.equal(planGuessAction(c), browser.planGuessAction(c), JSON.stringify(c)));
});
