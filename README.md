# Lübbert App

> gebaut weil Zettelwirtschaft und manuelle Stundenberechnung beschissen sind.

angefangen als kleiner Stundenzettel für mich selbst, jetzt irgendwie eine halbe Unternehmens-Software geworden. läuft als PWA: im browser öffnen, zum homescreen hinzufügen, fertig. funktioniert offline, keine installation über einen store nötig.

🌐 **live:** https://thegp626.github.io/LuebbertAPP/
🧪 **testversion:** https://thegp626.github.io/LuebbertAPP/testing/ (eigene testdatenbank, eigenes homescreen-icon)

---

## was drin ist

### 🏠 Startseite
- ist dein einsatz heute, zeigt die startseite alles für den tag aufgeklappt: adresse mit route-link, team mit rollen und zeiten, fahrzeuge, material und "protokoll starten" für die AL
- "Hallo \<name\>" + dein nächster einsatz aus dem wochenplan
- kacheln für alles, was deine rolle sehen darf

### ⏱️ Stundenzettel
- woche auswählen, tage aufklappen, zeiten eintragen — pause wird automatisch berechnet (0/30/45 min je nach schichtlänge)
- mehrere schichten pro tag, abteilung pro schicht (standard MA frei)
- 3h minimum wird automatisch angerechnet
- live-verdienst basierend auf deinem stundenlohn
- mehrere abteilungen in einer woche → im verlauf eine karte ("KW 44 gemischt"), beim export trotzdem getrennte PDFs
- schichten aus einem protokoll ersetzen deine eigene schicht am selben tag zur selben zeit (keine doppelten stunden)
- monatliche übersicht exportierbar, stichtag zentral vom admin eingestellt (standard 20.)
- AL-unterschrift direkt aufs handy zeichnen, landet im PDF
- alles wird in supabase gesichert — trägst du eine schicht von vor zwei wochen ein, steht im dashboard trotzdem das richtige datum

### 📋 Protokoll
- jedes protokoll kann die projektnummer aus der auftragsbestätigung tragen (26-0447, gern auch mit auftrag: 26-0447.01). sie kommt von selbst mit, wenn du aus der erinnerung oder dem wochenplan startest, sonst trägst du sie ein oder lässt sie leer
- startest du das protokoll aus der erinnerung oder dem wochenplan, ist es vorausgefüllt: titel, ort, AL, PL, leute mit startzeit und die fahrer unter transport. was du schon selbst eingetragen hast bleibt stehen
- aufbauprotokolle direkt aufs handy, kein papier mehr
- dein name wird automatisch als AL eingetragen, personal kann aus dem wochenplan vorbefüllt werden
- transport: fahrzeuge mit fahrer, fahrerstunden, pünktlichkeit, verspätungsminuten
- equipment: 5 gewerke mit status und anmerkungen, bei stoffe werden hussen gezählt
- personal: alle leute mit position, zeiten, fest/frei — zenjob/rockit wird automatisch nach tag/nacht/sonntag/feiertag aufgeteilt
- live-kostenkalkulation während du tippst
- nach dem speichern geht das protokoll als PDF per mail an die zuständige PL
- vertippt? im verlauf bearbeiten und neu abschicken
- zusatzauftrag: lief ein kleiner auftrag beim auf/abbau eines anderen mit (gleiches team, gleicher LKW), schalte unter basis "zusatzauftrag" an und wähl das hauptprotokoll. dann gibts nur bereiche, bemerkungen und unterschrift, personal, transport und kosten zählen einmal im hauptprotokoll. die PL des zusatzauftrags kriegt trotzdem ihre mail
- alles wird lokal gespeichert während du tippst, handy weggelegt ist egal
- nachträgliche protokolle funktionieren, datum ist frei wählbar

### 📅 Wochenplan
- absagen: bei der eigenen schicht "ich kann doch nicht", ohne grund. die planung sieht es im planer an der zeile und trägt mit einem tipp ersatz ein. die app bittet, die AL der schicht anzurufen oder ihr zu schreiben (ist man selbst AL: die PL)
- vor dem speichern prüft die vorschau den plan: unter 11 stunden ruhe zwischen zwei arbeitstagen, jemand gleichzeitig an zwei orten, ein kennzeichen doppelt, ein auftrag mit 3+ leuten ohne AL, eingeplant trotz "geht nicht". nur hinweise, speichern geht trotzdem
- PL lädt den wochenplan als PDF hoch, die app liest ihn selbst aus
- "meine schichten" + die ganze woche für alle
- kalender-abo (iPhone, google kalender) oder .ics zum runterladen
- push nur wenn es dich wirklich betrifft: neue schicht, andere zeit, schicht weg oder entfallen. pro planstand maximal eine push, auch wenn sich zehn schichten ändern
- bei "geändert" steht dabei was sich geändert hat (wann, wer, PL, was, ort, hinweis), ein umbenannter eintrag gilt nicht mehr als entfallen + neu
- verfügbarkeit: grün = verfügbar, das ist die voreinstellung
- optional abends eine erinnerung für morgen

### 🧩 Besetzungsplaner (testversion)
- reiter "Planen" im wochenplan: die woche wird in der app besetzt statt in excel
- aufträge der woche stehen als zeilen drin, angenommene meldungen sind schon eingetragen, alles andere als freier eintrag
- vorschläge pro zeile: wer sich gemeldet hat zuerst, mit hinweis "geht nicht", "nur im notfall", "schon eingeplant"
- namenssuche, verfügbare leute stehen oben, wer AL ist wird pro schicht ausgewählt
- meldungen der MAs landen direkt an der zeile und werden dort angenommen oder abgelehnt
- vier arten mit den farben aus dem alten plan: auftrag (weiß, standard), angebot (blau), intern (gelb), busfahrt (grün)
- "was" ist ein feld mit mehreren zeilen fürs material
- eine ganze woche lässt sich wieder löschen
- PLs besetzen ihre aufträge, veröffentlichen kann nur wer den schalter "Plant den Wochenplan" hat (admin vergibt ihn)
- veröffentlichen läuft über dieselbe vorschau wie der PDF-upload, danach verhält sich die woche wie jede andere
- pro woche gilt entweder app oder PDF, eine PDF auf eine app-woche warnt vorher
- PDF-export im gewohnten spaltenlayout

### 📦 Produktdatenbank
- alle produkte mit fotos, PDFs, videos und aufbau-dateien
- AL / PL / Admin können pflegen, alle anderen schauen

### 📁 Projektordner
- ordner + unterordner pro projekt, dateien hochladen und mit anmerkung versehen
- einsätze mit datum und AL — die zugewiesenen ALs kriegen eine push
- ordner löschen sich 7 tage nach dem letzten einsatz von selbst (datum anpassbar)
- dateien sind privat und öffnen nur über die app (link gilt 1 stunde)

### 🔔 Erinnerungen
- fehlt nach einem einsatz das protokoll: tag 1–5 push an die AL, ab tag 6 eine mail an die PL
- einsätze mit "kein protokoll nötig" (dashboard) bekommen keine erinnerung mehr
- banner in der app, solange noch was offen ist

### ⚙️ Optionen
- eigenes menü über "…": hell / dunkel / automatisch, pushes an diesem gerät, PIN ändern, kalender-abo, stundenlohn und abteilungen, abmelden
- stundenlohn, abteilungen und hell / dunkel liegen nur auf dem gerät, auf einem neuen handy einmal neu eintragen
- sicherung speichern / einspielen gibt es nicht mehr, schichten und protokolle liegen in der datenbank

### 📊 Dashboard (AL, PL, Buchhaltung, Admin)
- monatsabschluss (buchhaltung, admin): ein PDF für den ganzen abrechnungsmonat, vorne die übersicht aller mit app-konto (schichten, offene, stunden, lohn, anteil an der verdienstgrenze), dahinter jeder stundenzettel mit zeiten, ort, AL und unterschriften. die übersicht gibts auch als CSV für excel
- nachkalkulation pro projekt: alle protokolle mit derselben projektnummer zusammengezählt, aufbau und abbau getrennt. leute gegen die geplanten MA, stunden, personal, transport, gesamt. admin und PL sehen sie im reiter aufträge, buchhaltung und AL hier
- **protokolle:** alles auf einen blick mit suche, kosten pro monat, bearbeiten
- **einsätze ohne protokoll:** plan-einsätze der letzten 14 tage ohne protokoll. AL, PL und admin können "kein protokoll nötig" drücken (abgesagt, nur lieferung …): dann ist der einsatz für alle weg und die erinnerungen dafür hören auf. zurückholen geht für den der es markiert hat und für PL/admin (tabelle `protocol_waivers`)
- **mitarbeiter:** alle schichten eines MAs nach tatsächlichem arbeitsdatum, ausstehendes wird rot, monat als PDF
- schichten als "eingetragen" verbuchen — nur buchhaltung / admin
- mitarbeiter anlegen, bearbeiten, deaktivieren — PL, buchhaltung, admin
- PIN zurücksetzen direkt beim mitarbeiter, button neben "bearbeiten" (admin → alle, PL → AL/MA, AL → MA)
- schalter "Plant den Wochenplan" und "Sieht Bewerbungen" pro person, vergibt nur der admin
- einstellungen und fehlerberichte sind auf die admin-seite umgezogen (siehe unten)

### 🛡️ Admin-Seite (nur Admin)
- eigene seite unter **/admin** (oder kachel „Admin“ auf der startseite), adresse bleibt `…/#admin`, `#admin/settings`, `#admin/errors`
- **übersicht:** schichten im laufenden monat mit vergleich zum vormonat bis zum gleichen tag, stunden, leute im einsatz, protokolle. dazu schichten gesamt, letzter monat, protokolle gesamt, Ø stunden pro schicht, ein balkendiagramm der letzten 12 monate (tippen zeigt schichten + stunden, auch als tabelle), wer die meisten schichten hat, verteilung nach funktion und wochentag
- **einstellungen:** erinnerungen, pushes, protokoll-mail, abteilungs-mails, stichtag, verdienstgrenzen, fahrzeug- und stundensätze, test-push
- **fehler:** automatische fehlerberichte und „problem melden“-meldungen, mit status neu / gesehen / behoben / ignoriert. neue zählen als badge auf der kachel. ein fehler, der seit 2 app-versionen und 3 tagen nicht mehr kam, wird beim öffnen automatisch auf behoben gesetzt (kommt er wieder, steht er wieder auf neu). verbindungsabbrüche werden gar nicht erst gemeldet

---

## login

| wer | wie |
|---|---|
| alle (außer gast) | namen wählen + **eigene 4-stellige PIN** |
| gast (zenjob / rockit) | "Gast Zugang" wählen, keine PIN |

- beim ersten login denkst du dir deine PIN selbst aus (AL / PL / buchhaltung / admin brauchen dafür ein letztes mal das alte passwort)
- pro gerät 30 tage eingeloggt, danach fragt die app nochmal
- PIN ändern: oben rechts **„…" → „PIN ändern"**
- PIN vergessen: AL oder PL bescheid sagen → **dashboard → mitarbeiter → „PIN zurücksetzen"**, oder über **„…" → „PIN zurücksetzen"** (AL → MA, PL → AL/MA, admin → alle)
- nach 5 falschen versuchen 15 minuten pause

---

## wer darf was

| | MA | AL | PL | buchhaltung | admin | gast |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| eigene stunden | ✅ | ✅ | ✅ | ✅ | ✅ | – |
| protokolle schreiben / alle sehen | – | ✅ | ✅ | ✅ | ✅ | – |
| wochenplan sehen | ✅ | ✅ | ✅ | ✅ | ✅ | – |
| wochenplan hochladen, projektordner pflegen | – | – | ✅ | – | ✅ | – |
| produkte pflegen | – | ✅ | ✅ | – | ✅ | – |
| stundensätze & e-mails sehen | nur eigene | nur eigene | ✅ | ✅ | ✅ | – |
| mitarbeiter anlegen / bearbeiten | – | – | ✅¹ | ✅ | ✅ | – |
| schichten verbuchen | – | – | – | ✅ | ✅ | – |
| produkte & projektordner ansehen | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |

¹ PL vergibt nie buchhaltung/admin, bearbeitet keine buchhaltung/admin-konten und ändert die eigene rolle nicht.

---

## sicherheit

- jeder hat einen echten login, die datenbank prüft bei **jeder** abfrage, wer du bist und welche rolle du hast. ein MA kann keine daten von anderen sehen, auch nicht wenn er wüsste wie.
- der supabase anon-key liegt im code — das ist so designed. ohne login darf er nichts außer die namensliste für den login holen.
- stundensätze, verdienstgrenze und e-mails liegen in einer eigenen tabelle, die nur PL / buchhaltung / admin lesen.
- projektdateien sind privat, öffnen nur mit kurzlebigem link aus der app.
- datenbank in der EU (supabase, irland).
- die login-mail hinter jeder PIN ist zufällig (nicht aus der user-id gebaut), sonst könnte man supabase auth direkt fragen und die 5-versuche-sperre umgehen.
- das admin-passwort liegt nur als bcrypt-hash in `app_secrets`, prüfen darf es nur der server. einstellungen speichern und test-push gehen seit 23.11.26 ohne passwort, die datenbank prüft nur die rolle admin (`save_app_settings`, migration `20261127_admin_ohne_passwort.sql`).
- edge functions: der anon-key ist öffentlich und zählt als "gültiges jwt". testmodus, dry runs und `force` gehen deshalb nur mit admin-login (`_shared/caller.ts`), cron läuft ohne.
- produktbilder: nur jpg/png/gif/webp (kein svg), links aus der datenbank werden nur als `https://` benutzt.
- pentest vom 17.11.26: `supabase/migrations/20261117_security_haertung.sql`, prüfung in `supabase/tests/security_haertung_check.sql`.

---

## für entwickler

- vanilla JS, kein build — `index.html` + `js/*.js` + `css/`, service worker in `sw.js`
- **nach jeder änderung:** `?v=` der geänderten scripts in `index.html` hochzählen **und** `CACHE` in `sw.js`, sonst behalten installierte apps den alten code
- tests: `node --test tests/*.test.js supabase/functions/**/*.test.mjs`
- datenbank-änderungen: `supabase/migrations/`, dazu immer rollback (`supabase/rollback/`) und prüfskript (`supabase/tests/`, nur in einer transaktion mit rollback ausführen)
- edge functions (mails, pushes, PIN-login, kalender-feed, ordner-aufräumen): `supabase/functions/`
- der besetzungsplaner liegt in `js/planer.js`: oben reine funktionen (getestet in `tests/planer.test.js`), unten alles was die seite anfasst. veröffentlichen baut den entwurf in das format um, das der PDF-parser liefert, und nimmt denselben weg wie der upload
- was sich zwischen zwei planständen geändert hat rechnet `planDiff` in `js/plan-parser.js` aus, wer eine push bekommt entscheidet `supabase/functions/notify-plan-change/notify.mjs`
- code der eine neue spalte braucht muss auch ohne sie laufen, bis die migration eingespielt ist
- fremde bibliotheken (supabase-js, jsPDF, pdf.js, chart.js) liegen mit fester version in `vendor/`, kein CDN. update: siehe `vendor/README.md`
- jsPDF, pdf.js und chart.js lädt die app erst, wenn sie gebraucht werden (`loadLib` in `utils.js`, buttons nehmen `needLib`). `sw.js` speichert sie trotzdem vorab (`LAZY_ASSETS`), damit PDFs offline gehen. neue lib = in beide listen.
- start ohne warten: der service worker liefert `index.html` sofort aus dem speicher. eine neue version kommt nur über einen neuen `CACHE`-namen in `sw.js`, also bei jeder änderung hochzählen, sonst bleibt das handy auf der alten version. vendor-dateien werden beim update aus dem alten speicher kopiert statt neu geladen.
- neue arbeit auf branch `redesign`, `tools/publish.sh "<nachricht>"` baut daraus `testing/` (testdatenbank) und `testinglive/` (live-daten) auf `main`. `experimental/` ist eingefroren
- tests kurz: `tools/test.sh`

---

## easter egg

🤐

---

gebaut mit zu viel koffein und zu wenig schlaf. funktioniert trotzdem.
