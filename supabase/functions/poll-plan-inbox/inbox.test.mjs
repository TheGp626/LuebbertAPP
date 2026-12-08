import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAllowed, authPassed, planParts, PLAN_FILE_RE, senderAllowed, storagePath } from './inbox.mjs';


test('parseAllowed', () => {
  assert.deepEqual(parseAllowed(' Max@X.de, lena@y.de ,'), ['max@x.de', 'lena@y.de']);
  assert.deepEqual(parseAllowed(undefined), []);
});
test('authPassed', () => {
  assert.equal(authPassed('mx.google.com; dkim=pass header.i=@x.de; spf=fail', 'a@x.de'), true);
  assert.equal(authPassed('mx.google.com; dkim=pass header.d=mail.x.de header.i=@mail.x.de', 'a@x.de'), true);
  assert.equal(authPassed('mx.google.com; dkim=pass header.i=@evil.com; spf=fail', 'a@x.de'), false); // forged From, own DKIM
  assert.equal(authPassed('mx.google.com; dkim=fail; dmarc=pass', 'a@x.de'), true);
  assert.equal(authPassed('mx.google.com; dkim=fail; spf=pass', 'a@x.de'), false);
  assert.equal(authPassed(undefined, 'a@x.de'), false);
});
test('PLAN_FILE_RE: KW + number, with or without a space, PDF only', () => {
  for (const ok of ['KW49.pdf', 'KW 49.pdf', 'kw7.PDF', 'KW 7 Abbau.pdf', 'KW49_v2.pdf']) assert.equal(PLAN_FILE_RE.test(ok), true, ok);
  for (const no of ['KW49.xlsx', 'Rechnung KW49.pdf', 'KW.pdf', 'KW123.pdf', 'KWabc.pdf', 'logo.png']) assert.equal(PLAN_FILE_RE.test(no), false, no);
});
test('planParts: only KW PDFs from nested parts, too big or empty ones skipped', () => {
  const tree = { type: 'multipart/mixed', childNodes: [
    { part: '1', type: 'text/plain', size: 300 },
    { part: '2', type: 'application/pdf', size: 2000, dispositionParameters: { filename: 'KW 49.pdf' } },
    { part: '3', type: 'multipart/related', childNodes: [{ part: '3.1', type: 'application/pdf', size: 900, parameters: { name: 'KW50.pdf' } }] },
    { part: '4', type: 'application/pdf', size: 900, dispositionParameters: { filename: 'Angebot.pdf' } },
    { part: '5', type: 'application/pdf', size: 20 * 1024 * 1024, dispositionParameters: { filename: 'KW51.pdf' } },
    { part: '6', type: 'application/pdf', size: 0, dispositionParameters: { filename: 'KW52.pdf' } }
  ] };
  assert.deepEqual(planParts(tree), [{ part: '2', filename: 'KW 49.pdf', size: 2000 }, { part: '3.1', filename: 'KW50.pdf', size: 900 }]);
  assert.deepEqual(planParts({ part: '1', type: 'application/pdf', size: 10, parameters: { name: 'KW1.pdf' } }), [{ part: '1', filename: 'KW1.pdf', size: 10 }]);
  assert.deepEqual(planParts(null), []);
});
test('storagePath is stable, unique per attachment and path-safe', () => {
  const a = storagePath('<id@x>', 0, 'Wochenplan KW48 ../ä.pdf');
  assert.equal(a, storagePath('<id@x>', 0, 'Wochenplan KW48 ../ä.pdf'));
  assert.notEqual(a, storagePath('<id@x>', 1, 'Wochenplan KW48 ../ä.pdf'));
  assert.match(a, /^[0-9a-f]{16}-0-[A-Za-z0-9._-]+$/);
});
test('senderAllowed: address or whole domain', () => {
  assert.equal(senderAllowed('Lena@firma.de', ['@firma.de']), true);
  assert.equal(senderAllowed('x@evilfirma.de', ['@firma.de']), false);
  assert.equal(senderAllowed('max@x.de', ['max@x.de']), true);
  assert.equal(senderAllowed('', ['@firma.de']), false);
});
