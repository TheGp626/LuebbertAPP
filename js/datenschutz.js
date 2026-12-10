// Datenschutzhinweis (Art. 13 DSGVO) as a sheet, reachable from the login screen and from "Ich". Static text, works offline.
// Text drafted 10.12.2026 from what the code and database really store; Inge Marlow (DSB) still has to sign it off.
const DATENSCHUTZ_STAND = '10.12.2026';
const DATENSCHUTZ_HTML = `
<p>Hier steht, welche Daten die Lübbert App über dich speichert, wofür, wer sie sieht und wie lange sie bleiben. Die App ist ein internes Werkzeug für Mitarbeitende der Peter Lübbert Event Interiors GmbH.</p>

<h4>1. Wer ist verantwortlich</h4>
<p>Peter Lübbert Event Interiors GmbH<br>[Adresse]<br>[E-Mail, Telefon]</p>
<p>Datenschutzbeauftragte: Inge Marlow, [E-Mail]<br>Fragen zur App: Patryk</p>

<h4>2. Welche Daten</h4>
<ul>
<li><b>Konto:</b> Name, Rolle, Abteilung, Funktionen, deine PIN (nur verschlüsselt als Hash), Login-Fehlversuche. Freiwillig ein Profilbild.</li>
<li><b>Beschäftigung</b> (sehen nur PL, Buchhaltung, Admin): E-Mail, Stundensätze, Verdienstgrenze, Art der Anstellung, Befristung, Führerschein und Sprinter-Erfahrung. Bei unter 18: Geburtsdatum, für den Jugendarbeitsschutz.</li>
<li><b>Arbeitszeit:</b> Schichten mit Beginn, Ende, Pause, Ort und Unterschrift der AL, „Ich bin da“ und „Ich gehe“ am Einsatz.</li>
<li><b>Planung:</b> Wochenplan, Verfügbarkeit, Meldungen auf Schichten, Zu- und Absagen.</li>
<li><b>Protokolle:</b> wer wann im Einsatz war, Fahrzeuge, Kosten, Vorkommnisse, Fotos. Dazu Vermerke wie verspätet, abgesagt, krank oder nicht erschienen und interne Bewertungen nach dem Einsatz. Die Bewertungen sehen nur, wer bewertet hat, die PL und das Personalteam.</li>
<li><b>Technik:</b> Push-Anmeldung deines Geräts, dein privater Kalender-Link, Fehlerberichte (Fehlermeldung, Gerät, Browser, letzte Schritte in der App).</li>
</ul>
<p>Nur auf deinem Handy und nie auf dem Server: deine Anmeldung (30 Tage), Hell/Dunkel, eigener Stundenlohn, Protokoll-Entwurf.</p>
<p>Kein Tracking, keine Werbung, keine Analyse-Tools, kein Standort.</p>

<h4>3. Wofür und auf welcher Grundlage</h4>
<ul>
<li>Arbeitszeit, Lohn, Einsatzplanung, Protokolle: Durchführung des Arbeitsverhältnisses, Art. 6 Abs. 1 lit. b DSGVO, § 26 BDSG.</li>
<li>Aufbewahrung von Arbeitszeit und Lohn, Jugendarbeitsschutz: gesetzliche Pflicht, Art. 6 Abs. 1 lit. c DSGVO.</li>
<li>Vermerk „krank“: Art. 9 Abs. 2 lit. b DSGVO, § 26 Abs. 3 BDSG.</li>
<li>Sicherheit, Fehlerberichte, Bewertungen für die Planung: berechtigtes Interesse, Art. 6 Abs. 1 lit. f DSGVO.</li>
<li>Pushes und Profilbild: deine Einwilligung, Art. 6 Abs. 1 lit. a DSGVO. Jederzeit widerrufbar: Pushes in den Optionen ausschalten, Bild löschen.</li>
</ul>
<p>Die App entscheidet nichts automatisch über dich. Hinweise und Vorschläge sind nur Hinweise, entscheiden tut ein Mensch.</p>

<h4>4. Wer die Daten sieht</h4>
<p>In der Firma nur, wer sie für seine Rolle braucht. Das prüft die Datenbank bei jeder Abfrage. Protokolle gehen als PDF per Mail an die zuständige PL und Abteilung.</p>
<p>Dienstleister, die in unserem Auftrag arbeiten:</p>
<ul>
<li><b>Supabase:</b> Datenbank, Login und Dateien, Server in der EU (Irland).</li>
<li><b>GitHub:</b> liefert die App-Dateien aus, dabei fällt deine IP-Adresse an. Dazu eine nächtliche, verschlüsselte Sicherung der Datenbank.</li>
<li><b>Mailversand:</b> Google (Gmail).</li>
<li><b>Push-Dienste</b> deines Handys (Apple, Google oder Mozilla).</li>
</ul>
<p>Die Anbieter sitzen in den USA. Grundlage für die Übermittlung ist der Angemessenheitsbeschluss der EU-Kommission zum EU-US Data Privacy Framework (Art. 45 DSGVO), wo der Anbieter danach zertifiziert ist, sonst Standardvertragsklauseln (Art. 46 DSGVO).</p>
<p>Links in der App (Google Maps, Google Kalender, Zenjob) öffnen den Dienst erst, wenn du draufdrückst.</p>

<h4>5. Wie lange</h4>
<ul>
<li>Check-ins: 14 Tage. Fehlerberichte: 90 Tage. Projektordner: 7 Tage nach dem letzten Einsatz.</li>
<li>Geburtsdatum bei unter 18: bis zum 18. Geburtstag.</li>
<li>Profilbild: bis du es löschst.</li>
<li>Schichten, Stundenzettel, Protokolle, Lohn: so lange, wie es gesetzlich vorgeschrieben ist (Arbeitszeit 2 Jahre, Lohn- und Buchungsunterlagen bis 10 Jahre).</li>
<li>Bewertungen, Verfügbarkeit und Vermerke: [Frist]</li>
</ul>

<h4>6. Deine Rechte</h4>
<p>Du kannst Auskunft verlangen, falsche Daten berichtigen und Daten löschen lassen (wenn keine Aufbewahrungspflicht dagegen steht). Außerdem kannst du die Verarbeitung einschränken lassen, deine Daten mitnehmen und einer Verarbeitung aus berechtigtem Interesse widersprechen (Art. 15 bis 21 DSGVO). Melde dich dafür bei Inge Marlow.</p>
<p>Beschweren kannst du dich bei der Berliner Beauftragten für Datenschutz und Informationsfreiheit, Alt-Moabit 59–61, 10555 Berlin.</p>
`;

function openDatenschutz() {
  const m = document.createElement('div');
  m.className = 'sig-modal ui-sheet open datenschutz-sheet';
  m.style.zIndex = '10001'; // above #auth-overlay (10000)
  m.style.setProperty('--sheet-w', '560px');
  m.setAttribute('role', 'dialog');
  m.setAttribute('aria-label', 'Datenschutz');
  m.innerHTML = '<div class="sig-modal-inner"><div class="ui-sheet-head"><h3 class="ui-title" style="font-size:18px;">Datenschutz</h3>' +
    '<button type="button" class="ui-icon-btn" data-close aria-label="Schließen"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>' +
    '<div class="datenschutz-text">' + DATENSCHUTZ_HTML + '<p class="ui-sub">Stand: ' + DATENSCHUTZ_STAND + '</p></div>' +
    '<div class="ui-sheet-actions"><button type="button" class="ui-btn ui-btn-primary" data-close>Schließen</button></div></div>';
  m.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => m.remove(); });
  m.addEventListener('click', e => { if (e.target === m) m.remove(); });
  document.body.appendChild(m);
}

if (typeof module !== 'undefined' && module.exports) module.exports = { DATENSCHUTZ_HTML, DATENSCHUTZ_STAND };
