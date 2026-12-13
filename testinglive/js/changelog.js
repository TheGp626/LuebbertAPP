// "Was ist neu" popup. Newest entry first. lastIsHint: render the last item as a highlighted line instead of a list step.
// bullets: a list of news instead of numbered steps.
const CHANGELOG = [{
  version: '2026-12-neue-app',
  title: 'Die App hat ein neues Gesicht',
  bullets: true,
  lastIsHint: true,
  items: [
    'Unten findest du jetzt Heute, Plan, Unterlagen und Ich. PL, Admin und Buchhaltung haben dazu den Tab Büro.',
    'Heute: dein nächster Einsatz mit Adresse, Team, Aufbauplan und Material auf einen Blick.',
    'Am Einsatz: tippe „Ich bin da“, wenn du ankommst, und „Ich gehe“, wenn du fertig bist. Dein AL übernimmt die Zeiten ins Protokoll.',
    'Ich: deine Stunden und dein Verdienst im Abrechnungszeitraum, auch als PDF.',
    'Unterlagen: Pläne, Ordner und Produkte an einem Ort.',
    'Fahrer: im neuen Tab „Fahrten“ trägst du Beginn, Stopps und Feierabend selbst ein.',
    'Zwischen 20 und 8 Uhr kommen keine Benachrichtigungen mehr, sie kommen morgens um 8. Nur Änderungen für heute oder morgen kommen sofort.',
    'Etwas sieht komisch aus oder klappt nicht? Tippe auf „Fehler melden“ (unten auf Heute oder oben rechts im Menü „…“) oder sag Patryk Bescheid.'
  ]
}, {
  version: '2026-11-release',
  title: 'Neu in der App',
  bullets: true,
  lastIsHint: true,
  items: [
    'Startseite: Die Karte „Heute“ zeigt Adresse, Route, Team und Material für deinen Einsatz.',
    'Wochenplan: Fehlen bei einer Schicht noch Leute, tippe „Ich kann“. Du siehst dann, ob du angenommen wurdest.',
    'Doch keine Zeit? Tippe „Ich kann doch nicht“ und sag bitte kurz deinem AL Bescheid.',
    'Material abhaken: beim Aufbau und Abbau direkt an deiner Schicht im Wochenplan.',
    'Profilbild (freiwillig): oben rechts „…“ → Optionen → Profilbild.',
    'Aufbaupläne und Produktbilder öffnen jetzt viel schneller.',
    'Etwas klappt nicht oder du hast eine Frage? Sag deinem AL oder PL Bescheid.'
  ]
}, {
  version: '2026-11-pin',
  title: 'Neu: deine eigene PIN',
  lastIsHint: true,
  items: [
    'Namen auswählen.',
    'Beim ersten Mal: eine 4-stellige PIN ausdenken und zweimal eingeben.',
    'Ab jetzt meldest du dich mit dieser PIN an. Sie gilt 30 Tage pro Gerät, danach fragt die App wieder.',
    'PIN ändern: oben rechts im Menü „…“ → „PIN ändern“.',
    'PIN vergessen? Sag deinem AL oder PL Bescheid – die können sie zurücksetzen. Danach wählst du einfach eine neue.'
  ]
}];

function unseenChangelog(list, seenVersion) {
  const i = list.findIndex(e => e.version === seenVersion);
  return i < 0 ? list.slice() : list.slice(0, i);
}

function showChangelogIfNew() {
  let seen = '';
  try { seen = localStorage.getItem('luebbert_changelog_seen') || ''; } catch (e) {}
  const entries = unseenChangelog(CHANGELOG, seen);
  if (!entries.length) return;
  const esc = typeof escapeHtml === 'function' ? escapeHtml : s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const body = entries.map(e => {
    const steps = e.lastIsHint ? e.items.slice(0, -1) : e.items;
    const hint = e.lastIsHint ? e.items[e.items.length - 1] : '';
    return '<h4 style="margin:12px 0 6px;font-size:15px;">' + esc(e.title) + '</h4>' +
      '<' + (e.bullets ? 'ul' : 'ol') + ' style="margin:0 0 8px;padding-left:20px;line-height:1.5;">' + steps.map(t => '<li>' + esc(t) + '</li>').join('') + '</' + (e.bullets ? 'ul' : 'ol') + '>' +
      (hint ? '<div style="margin-top:10px;padding:10px 12px;border-radius:var(--r-control);background:var(--bg3);font-weight:500;">' + esc(hint) + '</div>' : '');
  }).join('');
  const m = document.createElement('div');
  m.className = 'sig-modal ui-sheet open';
  m.style.zIndex = '10001'; // above #auth-overlay (10000)
  m.style.setProperty('--sheet-w', '520px');
  m.innerHTML = '<div class="sig-modal-inner"><div class="ui-sheet-head"><h3 class="ui-title" style="font-size:18px;">Was ist neu</h3></div>' + body +
    '<div class="ui-sheet-actions">' + (typeof openProblemForm === 'function' ? '<button type="button" class="ui-btn" data-report>Fehler melden</button>' : '') +
    '<button type="button" class="ui-btn ui-btn-primary" data-ok>Verstanden</button></div></div>';
  const close = () => {
    try { localStorage.setItem('luebbert_changelog_seen', CHANGELOG[0].version); } catch (e) {}
    m.remove();
  };
  m.querySelector('[data-ok]').onclick = close;
  const rep = m.querySelector('[data-report]');
  if (rep) rep.onclick = () => { close(); openProblemForm(); };
  document.body.appendChild(m);
}

if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', showChangelogIfNew);

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { CHANGELOG: CHANGELOG, unseenChangelog: unseenChangelog };
}
