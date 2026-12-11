// Run from the repo root: node --test tests/order-parser.test.js
// Fixtures are pdf.js rows of real easyjob Auftragsbestätigungen, anonymised (names, numbers, phones made up).
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const fs = require('fs');
const path = require('path');

let ctx;
beforeEach(() => {
  ctx = vm.createContext({ console });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/order-parser.js'), 'utf8'), ctx, { filename: 'order-parser.js' });
});
const plain = v => JSON.parse(JSON.stringify(v));

const HEAD = [
  'Muster Event GmbH - Weg 1 - 12345 Ort',
  'Kunde GmbH Datum: Ort,',
  'Sonnenallee 1 Projektnummer: 26-0447',
  'Auftragsbestätigung BER26-0447 / 261112_Estrel_Test Event',
  '261112_Estrel_Test Event',
];
const SINGLE = HEAD.concat([
  '26-0447.01 / Test Event im Auditorium am 12.11.2026',
  'Ihr Zeichen: 11111',
  'Lieferadresse: Hotel GmbH, Sonnenallee 1, 12057 Berlin, Deutschland',
  'Foyer Auditorium, 1st Floor',
  'Aufbau: 11.11.2026 09:00 - 16:00',
  'Veranstaltung: 12.11.2026 09:00 - 18:00',
  'Abbau: 12.11.2026 19:15 - 22:00',
  'Pos. Anzahl Bezeichnung Einzelpreis Faktor Gesamt',
  'Kunde Projektleitung: Erika Muster // Tel. +4930111222333',
  'Kunde Koordination: 0170 1112223',
  'Auf- & Abbauleitung: ???',
  'Aufbauzeit: 11.11.2026 I 11 Uhr',
  'Transport über: rein über Tor 1, raus über Tor 3',
  'Abbauzeit: 12.11.2026 I 19:15 Uhr',
  'Job',
  'Chillout Zone',
  'Job.Gruppe',
  '1 4 Loungesofa 110,00 1,00 440,00',
  '26-0447.01 / Test Event im Auditorium am 12.11.2026 ........................ € 2.009,60',
]);
const MULTI = [
  'Auftragsbestätigung BER26-0394 / 261101-05_Estrel_Kongress',
  '26-0394.01 / CH II // Aufbau 01.11.',
  'Lieferadresse: Hotel GmbH, Sonnenallee 1, 12057 Berlin, Deutschland',
  'Aufbau: 01.11.2026 17:00 - 20:00',
  'Veranstaltung: 02.11.2026 08:00 - 05.11.2026 01:00',
  'Abbau: 05.11.2026 01:00 - 06:00',
  'Pos. Anzahl Bezeichnung Einzelpreis Faktor Gesamt',
  'Auf- & Abbauleitung: ???',
  'Aufbauzeit: So., 01.11. abends: STB',
  'bis Mo., 02.11. 11 Uhr: Deko STB',
  'Umbau: Mi., 04.11. 16 - 19 Uhr Umbau auf AVA',
  'Job',
  '26-0394.02 / CH II // Deko für 02.11.',
  'Lieferadresse: Hotel GmbH, Sonnenallee 1, 12057 Berlin, Deutschland',
  'Aufbau: 02.11.2026 08:00 - 11:00',
  'Veranstaltung: 02.11.2026 08:00 - 05.11.2026 01:00',
  'Abbau: 05.11.2026 01:00 - 06:00',
  'Pos. Anzahl Bezeichnung Einzelpreis Faktor Gesamt',
  'Job',
  '26-0394.04 / Personal- & Transportkosten (Rabatt)',
  'Lieferadresse: Hotel GmbH, Sonnenallee 1, 12057 Berlin, Deutschland',
  'Zeitraum: 01.11.2026 - 05.11.2026 12:00',
  'Pos. Anzahl Bezeichnung Einzelpreis Faktor Gesamt',
  'Job',
  '26-0394.01 / CH II // Aufbau 01.11. ......................... € 2.880,00',
];
const DATE_ONLY = [
  'Auftragsbestätigung BER26-0415 / 261112_Estrel_Vernissage',
  '26-0415.01 / Speicher',
  'Lieferadresse: Hotel GmbH, Sonnenallee 1, 12057 Berlin, Deutschland',
  'Speicherhalle',
  'Aufbau: 09.11.2026 10:00 - 18:00',
  'Veranstaltung: 12.11.2026 18:00 - 13.11.2026',
  'Abbau: 13.11.2026 10:00 - 18:00',
  'Pos. Anzahl Bezeichnung Einzelpreis Faktor Gesamt',
  'Auf- & Abbauleitung: Max // 0176 1234567',
  'Lena // 01578 7654321',
  'Info: Montag Servietten an Service übergeben',
  'Job',
];

test('orderParse: project and title', () => {
  const r = ctx.orderParse(SINGLE);
  assert.equal(r.project, '26-0447');
  assert.equal(r.title, '261112_Estrel_Test Event');
});

test('orderParse: single job with room, times, lead ???', () => {
  const r = plain(ctx.orderParse(SINGLE));
  assert.equal(r.jobs.length, 1); // summary header at the end is not a second job
  const j = r.jobs[0];
  assert.equal(j.jobNo, '26-0447.01');
  assert.equal(j.name, 'Test Event im Auditorium am 12.11.2026');
  assert.equal(j.address, 'Hotel GmbH, Sonnenallee 1, 12057 Berlin, Deutschland');
  assert.equal(j.room, 'Foyer Auditorium, 1st Floor');
  assert.deepEqual(j.setup, { start: '2026-11-11T09:00', end: '2026-11-11T16:00' });
  assert.deepEqual(j.event, { start: '2026-11-12T09:00', end: '2026-11-12T18:00' });
  assert.equal(j.teardown.start, '2026-11-12T19:15');
  assert.equal(j.lead, '');
  assert.match(j.notes, /Aufbauzeit: 11\.11\.2026 I 11 Uhr/);
  assert.match(j.notes, /Transport über:/);
  assert.doesNotMatch(j.notes, /Projektleitung|Koordination|Ihr Zeichen|Loungesofa/);
  assert.deepEqual(r.warnings, []);
});

test('orderParse: multi-day event, cost job dropped, continuation lines kept', () => {
  const r = plain(ctx.orderParse(MULTI));
  assert.deepEqual(r.jobs.map(j => j.jobNo), ['26-0394.01', '26-0394.02']);
  assert.deepEqual(r.jobs[0].event, { start: '2026-11-02T08:00', end: '2026-11-05T01:00' });
  assert.equal(r.jobs[0].notes, 'Aufbauzeit: So., 01.11. abends: STB\nbis Mo., 02.11. 11 Uhr: Deko STB\nUmbau: Mi., 04.11. 16 - 19 Uhr Umbau auf AVA');
  assert.equal(r.jobs[1].notes, '');
});

test('orderParse: end date only, lead phones stripped, second lead kept', () => {
  const j = plain(ctx.orderParse(DATE_ONLY)).jobs[0];
  assert.deepEqual(j.event, { start: '2026-11-12T18:00', end: '2026-11-13' });
  assert.equal(j.lead, 'Max, Lena');
  assert.equal(j.room, 'Speicherhalle');
  assert.equal(j.notes, 'Info: Montag Servietten an Service übergeben');
  for (const r of [SINGLE, MULTI, DATE_ONLY]) {
    const jobs = JSON.stringify(ctx.orderParse(r).jobs.map(x => [x.lead, x.notes, x.room, x.name]));
    assert.doesNotMatch(jobs, /\d[\d \/+-]{6,}\d/, 'no phone-like digit run survives');
  }
});

test('orderParse: no room line when next line is a label', () => {
  assert.equal(ctx.orderParse(MULTI).jobs[0].room, '');
});

test('orderParse: unreadable time → field null + warning', () => {
  const lines = DATE_ONLY.map(l => l.startsWith('Aufbau:') ? 'Aufbau: nach Absprache' : l);
  const r = plain(ctx.orderParse(lines));
  assert.equal(r.jobs[0].setup, null);
  assert.equal(r.jobs.length, 1); // teardown still makes it a job
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /26-0415\.01/);
  assert.match(r.warnings[0], /Aufbau/);
});

test('orderParse: foreign PDF → no jobs, one warning', () => {
  const r = plain(ctx.orderParse(['Rechnung 123', 'Betrag: 10,00 €']));
  assert.deepEqual(r.jobs, []);
  assert.equal(r.warnings.length, 1);
});

test('orderLines: groups items by row, sorts by x', () => {
  const pages = [{ items: [
    { s: '11.11.2026 09:00 - 16:00', x: 145, y: 100.4, h: 8 },
    { s: 'Aufbau:', x: 60, y: 100, h: 8 },
    { s: 'Abbau:', x: 60, y: 112, h: 8 },
  ] }, { items: [{ s: 'Job', x: 57, y: 50, h: 8 }] }];
  assert.deepEqual(plain(ctx.orderLines(pages)), ['Aufbau: 11.11.2026 09:00 - 16:00', 'Abbau:', 'Job']);
});

test('orderIsAb: by file name', () => {
  assert.equal(ctx.orderIsAb('26-0447_Auftragsbestaetigung_Neu.pdf'), true);
  assert.equal(ctx.orderIsAb('Auftragsbestätigung 26-0394.pdf'), true);
  assert.equal(ctx.orderIsAb('Packliste.pdf'), false);
});

test('orderParse: phones with brackets and dots stripped, also in name and room', () => {
  const lines = DATE_ONLY.map(l => l.startsWith('Info:') ? 'Info: Hausmeister (0521) 123456 oder 0521.96677-0, +49 (0) 171 1234567' : l)
    .map(l => l === 'Speicherhalle' ? 'Speicherhalle Tel. 030 1234567' : l)
    .map(l => l === '26-0415.01 / Speicher' ? '26-0415.01 / Speicher Kontakt 0176 1112223' : l);
  const j = plain(ctx.orderParse(lines)).jobs[0];
  assert.doesNotMatch(JSON.stringify([j.notes, j.room, j.name]), /\d{3}/);
  assert.match(j.notes, /^Info: Hausmeister/);
  assert.equal(j.room, 'Speicherhalle');
  assert.equal(j.name, 'Speicher Kontakt');
});

test('orderParse: start without time is kept as a date', () => {
  const lines = DATE_ONLY.map(l => l.startsWith('Aufbau:') ? 'Aufbau: 09.11.2026 - 10.11.2026 12:00' : l);
  const r = plain(ctx.orderParse(lines));
  assert.deepEqual(r.jobs[0].setup, { start: '2026-11-09', end: '2026-11-10T12:00' });
  assert.deepEqual(r.warnings, []);
});

// Item section as pdf.js rows (real catalog names, prices made up); page header repeats mid-list
const ITEMS = [
  'Auftragsbestätigung BER26-0415 / 261112_Test',
  '26-0415.01 / Speicher',
  'Aufbau: 09.11.2026 10:00 - 18:00',
  'Abbau: 13.11.2026 10:00 - 18:00',
  'Pos. Anzahl Bezeichnung Einzelpreis Faktor Gesamt',
  'Endabnahme: ???',
  'Info: Servietten übergeben',
  'Job',
  'Bar',
  'Job.Gruppe',
  '1 2 Barelement weiß, beleuchtet 0,00 1,00 0,00',
  'mit weißem Rahmen und hinterleuchteter Plexiglasfront,',
  'Maße: 2,00 x 0,80 x 1,06 m',
  'Job.Gruppe.Artikel',
  '2 2 Bar Skirting, weiß 8,00 1,00 16,00',
  'Job.Gruppe.Artikel',
  'Zwischensumme Bar: 16,00',
  'Job.GruppeFußzeile',
  'Dinner',
  'Job.Gruppe',
  '7 7 Tafel rechteckig 2,35 m 0,00 1,00 0,00',
  'Job.Gruppe.Artikel Job.Gruppe.Artikel.Referenzartikel',
  '8 7 Molton für eckige Tafel 2,40x1,00m, weiß 0,00 1,00 0,00',
  'Job.Gruppe.Artikel',
  'Test Event',
  'Pos. Anzahl Bezeichnung Einzelpreis Faktor Gesamt',
  '12 55 Stuhl "Clara" transparent 1.200,00 1,00 66.000,00',
  'Maße: B45 x T52 x H87cm I Sitzhöhe: 46cm',
  'Job.Gruppe.Artikel',
  'Zwischensumme Dinner: 0,00',
  'Job.GruppeFußzeile',
  '26-0415.01 / Speicher ............................ € 0,00',
  '1 9 Nicht mehr im Job 0,00 1,00 0,00',
];

test('orderParse: materials per group with quantity, no prices or descriptions, across a page break', () => {
  const j = plain(ctx.orderParse(ITEMS)).jobs[0];
  assert.deepEqual(j.materials, [
    { group: 'Bar', items: [{ qty: 2, name: 'Barelement weiß, beleuchtet' }, { qty: 2, name: 'Bar Skirting, weiß' }] },
    { group: 'Dinner', items: [{ qty: 7, name: 'Tafel rechteckig 2,35 m' }, { qty: 7, name: 'Molton für eckige Tafel 2,40x1,00m, weiß' },
      { qty: 55, name: 'Stuhl "Clara" transparent' }] },
  ]);
});

test('orderParse: Endabnahme and item-section lines are not notes', () => {
  const j = plain(ctx.orderParse(ITEMS)).jobs[0];
  assert.equal(j.notes, 'Info: Servietten übergeben');
});

test('orderParse: job without item section has empty materials', () => {
  assert.deepEqual(plain(ctx.orderParse(MULTI)).jobs[1].materials, []);
});

test('ORDER_PARSER_VERSION: positive integer (bump on every parser change)', () => {
  assert.ok(Number.isInteger(ctx.ORDER_PARSER_VERSION) && ctx.ORDER_PARSER_VERSION >= 2);
});

// Several jobs of one Bestätigung (Aufbau / Deko / Umbau) share one Abbau
const ESTREL = [
  { jobNo: '26-0394.01', name: 'CH II // Aufbau 01.11.', setup: { start: '2026-11-01T17:00', end: '2026-11-01T20:00' }, teardown: { start: '2026-11-05T01:00', end: '2026-11-05T06:00' } },
  { jobNo: '26-0394.02', name: 'CH II // Deko für 02.11.', setup: { start: '2026-11-02T08:00', end: '2026-11-02T11:00' }, teardown: { start: '2026-11-05T01:00', end: '2026-11-05T06:00' } },
  { jobNo: '26-0394.03', name: 'CH II // 04.11. Umbau AVA', setup: { start: '2026-11-04T16:00', end: '2026-11-04T19:00' }, teardown: { start: '2026-11-05T01:00', end: '2026-11-05T06:00' } },
];
test('orderSharedPhases: a phase with the same time as an earlier job of the file points to that job', () => {
  assert.deepEqual(plain(ctx.orderSharedPhases(ESTREL)), { '26-0394.02|teardown': '26-0394.01', '26-0394.03|teardown': '26-0394.01' });
  assert.deepEqual(plain(ctx.orderSharedPhases([ESTREL[0], Object.assign({}, ESTREL[1], { teardown: { start: '2026-11-05T02:00', end: null } })])), {});
  assert.deepEqual(plain(ctx.orderSharedPhases(null)), {});
});
test('orderPhaseAction: Umbau / Teilaufbau / Teilabbau from the job name, else Aufbau / Abbau', () => {
  assert.equal(ctx.orderPhaseAction(ESTREL[2], 'setup'), 'Umbau');
  assert.equal(ctx.orderPhaseAction(ESTREL[0], 'setup'), 'Aufbau');
  assert.equal(ctx.orderPhaseAction({ name: 'Teilaufbau Halle 2' }, 'setup'), 'Teilaufbau');
  assert.equal(ctx.orderPhaseAction({ name: 'Teilabbau Foyer' }, 'teardown'), 'Teilabbau');
  assert.equal(ctx.orderPhaseAction(ESTREL[2], 'teardown'), 'Abbau');
});

test('orderParse: Angebot, header repeated after a page break, Zeitraum only, lead from first job', () => {
  const r = plain(ctx.orderParse([
    'Angebot BER26-0193 / 261014_Estrel_Test',
    '26-0193.01 / Rotunde',
    'Zeitraum: 11.10.2026 - 17.10.2026 22:00',
    'Auf- & Abbauleitung: Max 0170 1234567',
    'Lena 0171 7654321',
    'Fr., 09.10. – Speicher geblockt!',
    'Geschäftsführung Bankverbindung Tel: +49 30 1234567-0',
    'Projekt: 261014_Estrel_Test',
    'Datum: 07.10.2026',
    'Seite: 2 von 49',
    '26-0193.01 / Rotunde',
    'Zeitraum: 11.10.2026 - 17.10.2026 22:00',
    'Hinweis: Rotunde ab 08:00 Uhr',
    '26-0193.03 / Lounge',
    'Aufbau: 12.10.2026 14:00 - 13.10.2026 14:00',
    'Abbau: 16.10.2026 14:00 - 17.10.2026 05:00',
    'Abbau: bis mittags räumen',
    '26-0193.16 / Personal- & Transportkosten (Rabatt)',
    'Zeitraum: 11.10.2026 - 17.10.2026 22:00',
  ]));
  assert.equal(r.project, '26-0193');
  assert.deepEqual(r.jobs.map(j => j.jobNo), ['26-0193.01', '26-0193.03']);
  const [a, b] = r.jobs;
  assert.deepEqual(a.setup, { start: '2026-10-11', end: null });
  assert.deepEqual(a.teardown, { start: '2026-10-17', end: '2026-10-17T22:00' });
  assert.equal(a.fromPeriod, true);
  assert.equal(a.notes, 'Fr., 09.10. – Speicher geblockt!\nHinweis: Rotunde ab 08:00 Uhr');
  assert.equal(a.lead, 'Max, Lena');
  assert.equal(b.lead, 'Max, Lena');
  assert.deepEqual(b.teardown, { start: '2026-10-16T14:00', end: '2026-10-17T05:00' });
  assert.equal(b.notes, 'Abbau: bis mittags räumen');
  assert.deepEqual(r.warnings, []);
});

test('orderDays: day rows + Aufbau / Umbau / Abbau lines, Hinweis lines skipped, year rolls over', () => {
  const notes = 'Fr., 09.10. – Speicher geblockt!\n⦁ Hinweis: Foyer 4 – Fremdfirma Abbau\nSo., 11.10.\n⦁ Foyer 3: Aufbau ganztägig\n⦁ Raum 5: Aufbau ab 08:00 Uhr\n' +
    'Di., 13.10.\n⦁ Dekoaufbau: ab mittags\nMi., 14.10.\n⦁ Foyer 3: Umbau (Get Together)\nDo., 15.10.\n⦁ Leergut anliefern\nSo., 18.10.\n⦁ CH I: Abbau bis Sonntag 05 Uhr';
  assert.deepEqual(plain(ctx.orderDays(notes, '2026-10-11')), [
    { date: '2026-10-11', action: 'Aufbau' }, { date: '2026-10-13', action: 'Aufbau' },
    { date: '2026-10-14', action: 'Umbau' }, { date: '2026-10-18', action: 'Abbau' },
  ]);
  assert.deepEqual(plain(ctx.orderDays('Sa., 02.01.\n⦁ Abbau', '2026-12-28')), [{ date: '2027-01-02', action: 'Abbau' }]);
  assert.deepEqual(plain(ctx.orderDays('', '2026-10-11')), []);
  // Audit round 3: a day row just before the Zeitraum start must not jump a year ahead (or behind)
  assert.deepEqual(plain(ctx.orderDays('Mi., 30.09.\n⦁ Aufbau', '2026-10-02')), [{ date: '2026-09-30', action: 'Aufbau' }]);
  assert.deepEqual(plain(ctx.orderDays('Mi., 30.12.\n⦁ Aufbau', '2027-01-02')), [{ date: '2026-12-30', action: 'Aufbau' }]);
});

test('orderParse: day plan in the notes of a Zeitraum job sets Aufbau / Abbau for every Zeitraum job', () => {
  const r = plain(ctx.orderParse([
    '26-0193.01 / Rotunde', 'Lieferadresse: Halle 1', 'Zeitraum: 11.10.2026 - 17.10.2026 22:00', 'Info: Plan',
    'Mo., 12.10.', '⦁ CH I: Aufbau ab 08:00 Uhr',
    'Geschäftsführung Bankverbindung', 'Datum: 07.10.2026',
    '26-0193.01 / Rotunde', 'Lieferadresse: Halle 1', 'Zeitraum: 11.10.2026 - 17.10.2026 22:00',
    'Pos. Anzahl Bezeichnung Einzelpreis Faktor Gesamt',
    'Sa., 17.10.', '⦁ CH I: Abbau ganztägig', 'So., 18.10.', '⦁ Raum 5: Abbau bis 05 Uhr',
    '26-0193.02 / Catering', 'Zeitraum: 11.10.2026 - 17.10.2026 22:00',
  ]));
  const [a, b] = r.jobs;
  assert.equal(a.notes, 'Info: Plan\nMo., 12.10.\n⦁ CH I: Aufbau ab 08:00 Uhr\nSa., 17.10.\n⦁ CH I: Abbau ganztägig\nSo., 18.10.\n⦁ Raum 5: Abbau bis 05 Uhr');
  assert.deepEqual(a.setup, { start: '2026-10-12', end: null });
  assert.deepEqual(a.teardown, { start: '2026-10-17', end: '2026-10-18' });
  assert.deepEqual(b.setup, a.setup);
  assert.deepEqual(b.teardown, a.teardown);
  assert.equal(b.days.length, 3);
});

test('orderParse: Angebot without Job marker rows → material groups up to Zwischensumme; "Auf- und Abbau via" job dropped', () => {
  const r = plain(ctx.orderParse([
    'Angebot BER25-0483 / 261209_Test',
    '25-0483.04 / FR // CH II // Gala',
    'Lieferadresse: Hotel, Berlin',
    'Aufbau: 11.12.2026 08:00 - 16:30',
    'Abbau: 11.12.2026 23:30 - 12.12.2026 07:30',
    'Pos. Anzahl Bezeichnung Einzelpreis Faktor Gesamt',
    'Leergutlager: Saal Europa',
    'CH II // Galadinner',
    '2 30 Strauß [Estrel] 52,00 1,33 2.074,80',
    'weiß',
    '3 310 Strauß 32,00 1,00 9.920,00',
    'Zwischensumme CH II // Galadinner 11.994,80',
    'CH II // Deko',
    '4 208 Kerzenleuchter, silber 52,00 1,00 10.816,00',
    '25-0483.06 / SA // CH I // ME',
    'Aufbau: 12.12.2026 08:00 - 11:00',
    'Auf- und Abbau via Service Hotel.',
  ]));
  assert.equal(r.project, '25-0483');
  assert.deepEqual(r.jobs.map(j => j.jobNo), ['25-0483.04']);
  assert.equal(r.jobs[0].notes, 'Leergutlager: Saal Europa');
  assert.deepEqual(r.jobs[0].materials, [
    { group: 'CH II // Galadinner', items: [{ qty: 30, name: 'Strauß [Estrel]' }, { qty: 310, name: 'Strauß' }] },
    { group: 'CH II // Deko', items: [{ qty: 208, name: 'Kerzenleuchter, silber' }] },
  ]);
});

test('orderIsBillingJob: a position that is only a discount or credit is no Einsatz', () => {
  const job = (name, items) => ({ name, materials: [{ group: name, items: items.map(n => ({ qty: 1, name: n })) }] });
  assert.equal(ctx.orderIsBillingJob(job('Personal- & Transportkosten (Rabatt)', ['Rabatt Personal- und Transportkosten'])), true);
  assert.equal(ctx.orderIsBillingJob(job('Gutschrift', ['Gutschrift aus Rechnung 123', 'Nachlass 5 %'])), true);
  assert.equal(ctx.orderIsBillingJob(job('CH II AVA', ['Stuhlhusse Estrel', 'Tischdekoration (klein)', 'Schnellumbaupauschale'])), false);
  assert.equal(ctx.orderIsBillingJob(job('Saal A', ['Stuhlhusse', 'Rabatt Stammkunde'])), false);
  assert.equal(ctx.orderIsBillingJob(job('Leer', [])), false);
});

test('orderParse: page footer without a "Datum:" header after it (Projekt format) does not swallow the next page', () => {
  const r = plain(ctx.orderParse([
    'Auftragsbestätigung 26-0369 / 261124_Estrel_PE26 Partner Event',
    '26-0369.01 / Showtheater',
    'Lieferadresse: Estrel Berlin', 'Showtheater',
    'Aufbau: 23.11.2026 08:00 - 23.11.2026 18:00',
    'Abbau: 24.11.2026 22:00 - 25.11.2026 02:00',
    'Pos. Anzahl Bezeichnung Einzelpreis Faktor Gesamt',
    '1 30 Stehtischbrücke "Berlin" 95,00 1,00 2.850,00',
    '6 48 Barhocker "Leo" 18,00 1,00 864,00',
    'mit weißer Holzsitzschale',
    'Geschäftsführung Bankverbindung Tel: +49 30 1234567-0',
    'Sonja Muster Deutsche Bank Berliner Volksbank Berlin Fax:',
    'HRB 12345FF IBAN: DE00 0000 0000 0000 0000 00 IBAN: DE00 0000 0000 0000 0000 00 info@example.de',
    'Projekt: 261124_Estrel_PE26',
    'Partner Event des',
    'Volkswagen und Audi',
    'Pos. Anzahl Bezeichnung Einzelpreis Faktor Gesamt',
    '7 54 Stehtischbrückendekoration "S" 32,00 1,00 1.728,00',
    'Größe S: kleine Vasen mit Schnittblumen und Pflanzen im',
    '8 30 Stehtisch "Berlin" 45,00 1,00 1.350,00',
    '9 30 Stehtischdekoration "S" 16,00 1,00 480,00',
    '10 138 Kerzenglas 1,00 1,00 138,00',
    '11 138 Gellicht 3,80 1,00 524,40',
    'Zwischensumme Showtheater: 11.230,40',
  ]));
  assert.equal(r.jobs.length, 1);
  const items = r.jobs[0].materials.flatMap(g => g.items).map(i => i.qty + '× ' + i.name);
  assert.deepEqual(items, ['30× Stehtischbrücke "Berlin"', '48× Barhocker "Leo"', '54× Stehtischbrückendekoration "S"', '30× Stehtisch "Berlin"',
    '30× Stehtischdekoration "S"', '138× Kerzenglas', '138× Gellicht']);
  assert.ok(!/Partner Event|Volkswagen|IBAN/.test(r.jobs[0].notes), 'footer and page header stay out of the notes');
});

test('Lieferschein (easyjob Job Lieferschein): one job with times, Ablauf as notes, groups and articles, footer skipped', () => {
  const lines = ['Lieferschein 26-0361.01', 'Job: 261127_Estrel_Championsgala', 'Seite: 1 von 2', 'Gedruckt: 25.11.2026 11:00 | mawe',
    'Estrel Congress Center GmbH Estrel Hotel GmbH', 'Daniela Scholz Sonnenallee 225', '12057 Berlin',
    'Bearbeiter: Maike Weber Volumen: 2,09 m³', 'Aufbau: 27.11.2026, 12:00 - 20:00 Gewicht: 829,90 kg', 'Abbau 29.11.2026, 02:30 - 12:00 Anzahl Packstücke: 0 Stk.',
    'Pos. Anzahl Bezeichnung', 'Estrel Projektleitung: Dani Scholz', 'Estrel Koordination: 0176 1683 1030', 'Ablauf:',
    '- Start mit Aufbau Lounge ab 12 Uhr', '- Zählen der Hussen durch Lübbert, Abbau der', 'Kerzenleuchter', '- Anhänger bleibt im Estrel',
    'CH I', '1 1600 Stuhlhusse Estrel, mit Armlehne, weiß', '2 160 Kerzenleuchter, silber', 'Raum II/III', '4 17 Flatsofa, weiß',
    'Geschäftsführung Bankverbindung Tel: +49 30 911468-0', 'Sonja Bertling Deutsche Bank', 'Lieferschein 26-0361.01', 'Job: 261127_Estrel_Championsgala',
    'Seite: 2 von 2', 'Pos. Anzahl Bezeichnung', 'Ablauf:', '- Start mit Aufbau Lounge ab 12 Uhr', '- Anhänger bleibt im Estrel', '8 3 Loungetisch "Birdy", weiß [TRIO]',
    'Name in Druckschrift - Unterschrift - Ahrensfelde - Lindenberg, 25.11.2026', 'Hiermit bestätige ich den vollständigen Erhalt'];
  const r = JSON.parse(JSON.stringify(ctx.orderParse(lines)));
  assert.equal(r.kind, 'lieferschein');
  assert.equal(r.project, '26-0361');
  assert.equal(r.jobs.length, 1);
  const j = r.jobs[0];
  assert.equal(j.jobNo, '26-0361.01');
  assert.deepEqual(j.setup, { start: '2026-11-27T12:00', end: '2026-11-27T20:00' });
  assert.deepEqual(j.teardown, { start: '2026-11-29T02:30', end: '2026-11-29T12:00' });
  assert.equal(j.notes, '- Start mit Aufbau Lounge ab 12 Uhr\n- Zählen der Hussen durch Lübbert, Abbau der Kerzenleuchter\n- Anhänger bleibt im Estrel');
  assert.deepEqual(j.materials.map(g => [g.group, g.items.map(i => i.qty)]), [['CH I', [1600, 160]], ['Raum II/III', [17, 3]]]);
  assert.doesNotMatch(JSON.stringify(r), /0176|Scholz/);
  assert.equal(ctx.orderIsAb('LI26-0361.01 261127_Estrel_Championsgala Job Lieferschein.pdf'), true);
});

test('orderParse: Bestätigung without prices („für App“) reads the articles, " // " lines start a group', () => {
  const r = plain(ctx.orderParse(HEAD.concat([
    '26-0447.01 / SA // CH II // Party',
    'Aufbau: 12.11.2026 09:00 - 16:00',
    'Pos. Anzahl Bezeichnung',
    'CH II // Party allgemeiner Bereich',
    '1 24 Stehtischdekoration "S"',
    'Größe S: kleine Vase (1 Stück)',
    '2 9 Bar schwarz',
    'CH II // Party Lounge',
    '3 4 Clubsofa, grau',
  ])));
  assert.deepEqual(r.jobs[0].materials, [
    { group: 'CH II // Party allgemeiner Bereich', items: [{ qty: 24, name: 'Stehtischdekoration "S"' }, { qty: 9, name: 'Bar schwarz' }] },
    { group: 'CH II // Party Lounge', items: [{ qty: 4, name: 'Clubsofa, grau' }] },
  ]);
});

// Preise abdecken (Patryk 11.12.2026): rows as pdf.js gives them on a priced easyjob Bestätigung (x from the left edge)
test('orderPriceBoxes: covers every amount in the price columns, keeps names, sizes and the header', () => {
  const it = (s, x, y, w) => ({ s, x, y, w: w || 30, h: 8 });
  const pages = [{ width: 595, height: 842, items: [
    it('26-0394', 440, 47), it('08.10.2026', 440, 61),                      // header right column: no amount
    it('Tafel rechteckig 2,35 m', 122, 220, 100),                            // size in the name stays
    it('sichtbares Maß: 176 x 87,5 cm', 122, 237, 235),                       // ends at 357, starts left
    it('90,00', 389, 220, 26), it('1,00', 438, 220, 19), it('2.880,00', 532, 220, 39),
    it('Zwischensumme CH II:', 406, 256, 94), it('2.880,00', 535, 256, 36),
    it('€', 497, 201, 5), it('-502,40', 542, 201, 28),
    it('Alle Preise sind Nettopreise 3,00', 60, 407, 400),                     // prose at the left stays
  ] }, { width: 595, height: 842, items: [it('Seite 2 von 8', 440, 74)] }];
  const boxes = plain(ctx.orderPriceBoxes(pages));
  assert.deepEqual(boxes.map(b => b.page + ':' + (b.x + 2)), ['0:389', '0:438', '0:532', '0:535', '0:542']);
  assert.ok(boxes.every(b => b.w > 0 && b.h > 8));
});

test('orderPriceBoxes: nothing on a Bestätigung without prices', () => {
  const pages = [{ width: 595, height: 842, items: [{ s: '1 24 Stehtischdekoration', x: 60, y: 200, w: 150, h: 8 }] }];
  assert.equal(ctx.orderPriceBoxes(pages).length, 0);
});
