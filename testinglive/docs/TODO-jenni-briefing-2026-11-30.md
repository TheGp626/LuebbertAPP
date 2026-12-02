# Lübbert App: Aufgabenliste (Stand 30.11.2026)

Quelle: Jennis Briefing 26.11. (Zeitplan: Freigabe 07.–11.12., Stichtag 01.01.2027), Patryks Antwort 26.11., Jennis Mail 29.11.
Gegen den Code abgeglichen am 29./30.11. (Branch `redesign`; ein Kopf `778d423`). Alles per Code-Lesen/grep, nichts live geprüft.

## Regeln für den Bearbeiter (aus CLAUDE.md)
- Vanilla JS PWA, kein Build. Nach jeder Änderung: `?v=` der Datei in `index.html` und `CACHE` in `sw.js` hochzählen.
- Arbeit auf `redesign`, dann `tools/publish.sh "<msg>"` (veröffentlicht `/testing/` und `/testinglive/`). Live-App (`main` Root) nur auf ausdrückliche Bitte.
- Tests: `tools/test.sh` (aktuell grün, 887). Neue Logik braucht Tests in `tests/`.
- Datenbank: Migration in `supabase/migrations/`, Rollback in `supabase/rollback/`, Prüfskript in `supabase/tests/`. Zuerst testing-DB `bdbjimmmksjyqmvopklk`, live `jbrvghmkftvnkjmyoigv` nur auf Bitte.
- Code, der eine neue Spalte braucht, muss auch ohne sie laufen, bis die Migration eingespielt ist.
- UI-Prüfung zuerst per Text: `node tools/ui-check.js <role> <steps…>`. Screenshots sparsam.
- Vor jeder Codefrage `graphify query "<frage>"`, danach `graphify update .`.
- Nicht ändern: `main:/experimental/`. Tests mit Testdaten, nicht mit echten Personaldaten.

## A. Schnelle Fixes (Jennis Mail 29.11.)

- [x] **A1 Anfrage nur an aktivierte Mitarbeitende.**
  ✅ 30.11.: Client (`ordAskPick`, Planen „Fragen“ nur bei `tracked`) und `ask-shift` (`mayBeAsked`, beachtet „Verfügbarkeit für alle“ und „pausiert“). `ask-shift` am 30.11. auf testing und live deployt (ohne Ruhezeit-Warteschlange).
  `js/auftraege.js:596` (`ordAskPick`) filtert nur `is_active`/`Gast`. `js/auftraege.js:549` (Liste "Hätten Zeit") nutzt schon `availability_enabled`. Server: `supabase/functions/ask-shift/index.ts:41` prüft nur `is_active`.
  Tun: gleiche Regel (`availability_enabled`) im Client an beiden Stellen und serverseitig. Prüfen, ob `js/planen.js:362` / `plCandidates` (`js/planer.js:329`) eine eigene Anfrageliste haben.
  **Vorher klären:** meint Jenni `availability_enabled` oder "hat PIN" (`has_pin`)? Wahrscheinlich Ersteres. Test in `supabase/functions/ask-shift/ask.test.mjs` bzw. `tests/auftraege.test.js`.
- [x] **A2 Einsatzname = Ort + Kunde statt Ort + erster Gegenstand.**
  ✅ 30.11.: `planShiftName` (plan-parser.js) in Aufträge, Planen, Meine Stunden.
  `[p.venue, p.title]` in `js/auftraege.js:482` und `:570`, `js/planen.js:362` und `:811`, `js/meine.js:48`. `title` ist oft die erste Material-Zeile.
  Tun: `planEventName(s)` (`js/plan-parser.js:703`, Fallback `venue`) verwenden. Prüfen, ob Draft-Rows in `planen.js` `location` haben. Tests ergänzen. Gespeicherte `ask_log.label` bleiben alt.
- [~] **A3 Icon "Personal" tauschen** (`js/nav.js`, `icon: 'chart'` etc. prüfen, welches Icon gemeint ist; Jenni schickt CI: Teal `#56ADC2`, Grau `#7D7F80`).
  ✖ Gestrichen (Patryk 30.11.).
- [ ] **A4 Material-Bilder (Daniel) abschließen.** Code ist da (`js/material.js`, Migrationen `20261214`, `20261215`). Prüfen: Migration auf testing eingespielt, `publish.sh` gelaufen, Ablauf mit "Lounge-Tisch" durchspielen. Danach Jenni: "fertig, einmal pro Gegenstand verknüpfen".
  ⏳ 30.11.: Migration `20261215` auf testing eingespielt. publish.sh und Durchspielen mit „Lounge-Tisch“ fehlen noch.

## B. Priorität 1 bis zur Freigabe (07.–11.12.)

- [x] **B1 3-Stunden-Tageslogik (größte Lücke).**
  ✅ 02.12.: verdrahtet ohne Fahrtzeiten (Patryk: nur die Pause zwischen Einsätzen). Stundenzettel (Tage, Woche, Badges, PDF, Verlauf), Büro (Monat der Person, Monatsabschluss, Bienen, Nachkalkulation-Stunden), Admin-Übersicht, Meine Stunden/Heute, SQL `income_shares` (Verdienst-Balken). Einstellung „Max. Pause zwischen Einsätzen“ (`min_hours_max_gap`, 60 Min.) unter Admin → Einstellungen → Abrechnung. Migration `20261221_drei_stunden_tag` auf testing und live (02.12., nur für /testinglive/: neue Funktion `income_shares_day`, `income_shares` der Live-App unverändert; die Live-App zählt weiter 3 h pro Schicht, bis sie den neuen Code bekommt). Noch pro Schicht: Protokoll-Kosten (`calcSplitShiftCosts`, `total_cost`), Netto-Spalte in der Protokoll-Ansicht und Protokoll-PDF (nur dieses Protokoll bekannt), AppDev-PDF.
  ⏳ 30.11.: Rechenkern `dayPaidMins` (formulas.js) mit Tests, NICHT verdrahtet (Stundenzettel, Dashboard, Monatsabschluss, SQL `greatest(180, …)` rechnen weiter pro Schicht). Offen: Fahrtzeit-Quelle, Einstellung maxGap, Abgleich Jenni/Conni, dann überall gleichzeitig umstellen.
  Heute pro Schicht: `Math.max(180, …)` in `js/utils.js:147`, `js/stundenzettel.js` (Zeilen ~459, 714, 834, 847, 869, 1587), `js/dashboard.js:2068`.
  Soll (Briefing S. 2): pro Person und Tag alle Protokolle plus Fahrten zwischen den Einsatzorten zusammenrechnen, Minimum 3 h einmal pro Arbeitstag.
  - Pause zwischen zwei Einsätzen unbezahlt und löst kein neues Minimum aus, wenn danach ein neuer Auftrag folgt. Fahrt zwischen Orten und Wartezeit auf Anweisung sind Arbeitszeit.
  - Maximale Pausenlänge als Einstellung (zunächst 60 Min.): längere Lücke = neuer Einsatz mit eigenem Minimum; danach ohne Grenze. Einstellung in `app_settings` / `js/settings.js` / `supabase/functions/_shared/settings-defaults.mjs`.
  - Beispiel: A 8–10, 30 Min. Fahrt, 30 Min. Pause, B 11–12:30 → 2 + 0,5 + 1,5 = 4 h bezahlt.
  - Personalkosten je Auftrag: aufgefüllte Zeit kommt auf den ersten Einsatz des Tages (Patryks Zusage). Betrifft Protokoll-Kosten und Nachkalkulation.
  - Tests mit mehreren Beispielen (ein Einsatz, zwei Einsätze mit kurzer/langer Lücke, Nacht über Mitternacht, U18).
  - Risiko: ändert die Lohnberechnung. Mit Jenni/Conni abgleichen, bevor es auf Live-Daten läuft.
- [x] **B2 Einstellbare Pausenlänge (Crewcatering).** `autoPause` in `js/utils.js:79` ist fest (U18 strenger). Verlängerte Pausenzeit pro Einsatz bzw. Einstellung ermöglichen.
  ✅ 30.11.: Protokoll: verlängerte Pause bleibt bei Zeitänderung, AL-Pause geht an alle mit gleicher Pause (nie unter gesetzlichem Minimum).
- [x] **B3 Neue Rolle Personalteam** (Jenni, Kacper, Daniel). Heute Platzhalter `plan_interest_viewer` ("Sieht Bewerbungen"); `supabase/functions/notify-attendance/index.ts:46` sendet an Admin plus Schalter. Echte Rolle/Flag, Empfänger aller Personalmeldungen, Sichtbarkeit von Bewertungen/Auswertungen (nur intern). Policies in `20261212_bewertungen_intern.sql` und `20261210_anwesenheit.sql` anpassen.
  ✅ 02.12.: eigener Haken `app_users.personalteam` (Migration `20261222_personalteam`, testing + live; nur Admin darf ihn setzen, Trigger). Live gesetzt für Jennifer Wolf, Kacper Tomen, Daniel Rex. Seit 02.12. (Migration `20261228_personalteam_eins`) sind „Personaler“ und Personalteam ein Schalter: plans_week, plan_interest_viewer und personalteam bleiben per Trigger gleich, nur Admin ändert sie. Live nur noch Jennifer Wolf, Kacper Tomen, Daniel Rex (die 4 PLs, Sonja, TestAL ohne). Personalteam sieht Anwesenheit, interne Bewertungen, Kasten „Ausfälle“ auf Heute (auch Daniel als MA). `notify-attendance` schickt Ausfälle nur noch ans Personalteam (live v2 deployt, alte push.ts ohne Warteschlange; die Live-App ruft die Funktion nicht auf). Haken im Personen-Editor (nur Admin).
- [x] **B4 Fahrer erfassen Zeiten selbst.** Pro Tag Projekte/Touren angeben oder Tag beschreiben; Kontrolle durch Daniel und Sonja. Nicht gefunden (nur `can_drive`, Fahrerstunden im Transport). Neues Konzept nötig, vor dem Bauen kurz mit Jenni abstimmen.
  ✅ 02.12.: Fahrertag im eigenen Tab „Fahrten“ (nur für Funktion Fahrer und „Gibt Fahrertage frei“) (`js/fahrertag.js`): Beginn, Stopps (Ort, an, ab), Feierabend, Fahrzeug (Vorschlag aus dem Protokoll des Tages), am selben Tag und unterwegs änderbar, frühere Tage auch. Gespeichert als eigene Fahrer-Schicht mit `stops`/`vehicle` (Migration `20261229_fahrertag`, testing + live). Freigabe nur mit „Gibt Fahrertage frei“ (live: Daniel Rex, Sonja Bertling), im Tab „Fahrten“; Admin/PL können Fahrertage nicht freigeben. Keine Erinnerung. Protokoll-Fahrerstunden bleiben Platzhalter.
- [x] **B5 Mehrere Rollen pro Person im Protokoll.** `position_role` pro Schicht und `role_rates` pro Person existieren. Prüfen, ob pro Einsatz gewählt werden kann (Kacper: AL im einen, Fahrer im anderen Protokoll).
  ✅ 30.11. geprüft: Funktion (AL/MA/Fahrer) wird pro Zeile im Protokoll gewählt, also pro Einsatz.
  ✅ 02.12.: Funktionen als Chips im Profil (`app_users.functions`: Hand, Senior Hand, AL, Fahrer, Sprinter; Migration `20261227_funktionen`, testing + live, Startwerte aus Rolle/„Kann Fahrer“/Sprinter, can_drive und sprinter_experience bleiben per Trigger gleich). AL-Funktion passt auf AL-Plätze (Wochenplan, Aufträge, `fits_plan_slot`), Filter je Funktion in Büro → Mitarbeitende, Protokoll setzt bei „nur AL“ / „nur Fahrer“ diese Funktion vor. Editor „Mitarbeiter bearbeiten“ neu: fünf aufklappbare Gruppen mit Zusammenfassung.
- [x] **B6 Position "Sprinterfahrer".** Zusätzlich zu Hand, Senior Hand, AL. Profilangaben Führerschein und Sprinter-Erfahrung, Filter "kann Sprinter fahren" (heute nur `can_drive`, `js/auftraege.js:536`).
  ✅ 02.12.: Profil „Führerschein“ + „Sprinter-Erfahrung“ (Migration `20261223_sprinter`, testing + live), Filter „Kann Sprinter fahren“ (beides) und Etikett „Sprinter“ in Büro → Mitarbeitende. Keine eigene Platzrolle im Planer (kommt zusätzlich zu Hand/Senior/AL); falls Jenni Sprinter-Plätze im Wochenplan will, ist das ein eigener Schritt (Planer, Parser, `fits_plan_slot`).
  ⏳ 30.11.: nicht gebaut, braucht neue Platzrolle in Planer + SQL `fits_plan_slot`; Profilfelder mit Jenni klären.
- [x] **B7 Festangestellte und Praktikant:innen ohne Stundensatz.** Typ "Fest" existiert (`js/formulas.js:76` `EMPLOYMENT_TYPES`); "Praktikum" fehlt. Prüfen, dass in Protokoll, Stundenzettel und Auswertung kein Betrag erscheint, nur Stunden.
  ✅ 30.11.: Typ „Praktikum“ (Migration `20261216`, testing + live). `isUnpaid`: Fest/Praktikum zeigen keinen Lohn in Monatsabschluss, Personenseite, Stundenzettel-PDF.
- [x] **B8 Personalbestand: Status "pausiert" mit Rückkehrdatum** (heute `is_active` + `keep_until`). Inaktive bleiben für die Aufbewahrung erhalten.
  ✅ 30.11.: `paused_until` (Migration `20261217`, testing + live): Feld „Pausiert bis“, Liste „bis TT.MM.“, nicht in „hat Zeit“/fragbar/„Lange kein Einsatz“.
- [x] **B9 Fremdpersonal: Lücken schließen.** "Gern wieder / nicht mehr" intern markieren; Externe dürfen nie in der Lohnauswertung für Conni auftauchen (prüfen: Monatsabschluss-PDF/CSV in `js/dashboard.js`). Zenjob-Bewertungslink ist da (`js/protokoll.js:975`).
  ✅ 30.11. geprüft: Monatsabschluss nimmt nur Schichten mit Konto (Externe raus); Fremdkräfte haben 👍/👎/⭐ (worker_ratings).
- [x] **B10 Prüfen: "Geänderte Stunden springen bei der Buchhaltung auf offen".** `js/protokoll.js:1990` setzt auf `offen` nur bei `paidChange`. Fälle prüfen: Person ersetzt, Zeiten, Pause, Rolle, Person entfernt. Test ergänzen.
  ✅ 30.11.: Rollenwechsel setzt gebuchte Schicht auch auf offen (Protokoll + Dashboard). Person entfernt: gebuchte Schicht bleibt, AL bekommt Fehlermeldung (wie bisher).
- [x] **B11 Ruhezeiten für Push (20–8 Uhr).** Briefing: "gelten weiter". In den Edge Functions (`_shared/push.ts`) nicht gefunden, nur Treffer in `js/wochenplan.js`. Klären und ggf. zentral in `pushTo` einbauen (Personalmeldungen wie No-Show sofort sind eventuell ausgenommen: mit Jenni klären).
  ✅ 30.11.: gilt für alle Benachrichtigungen (Patryk). `pushTo` legt Pushes von 20–8 Uhr in `push_queue` (Migration `20261219`, testing eingespielt), `send-reminders` schickt sie im 9-Uhr-Lauf. Ausnahme nur der Admin-Testpush. Migration auf testing und live. ⚠ Noch NICHT aktiv: dafür müssen send-reminders, notify-plan-change, notify-folder, poll-plan-inbox neu deployt werden (notify-attendance seit 30.11. auf testing und live, ohne Warteschlange); der Repo-Stand dieser Funktionen enthält seit 17.–23.11. weitere, nie deployte Änderungen. testing hat kein send-reminders (Warteschlange würde dort nie geleert).

Bereits fertig (nur auf testing/live-Stand prüfen): Zeiterfassung übers Protokoll (`js/protokoll.js:2151-2172`), Sperre und "nachgetragen" mit Freigabe (`20261209`), Anwesenheit/No-Shows (`20261210`, `notify-attendance`), Protokoll-Verlauf und "nach Versand geändert" (`20261211`), interne Bewertungen (`20261212`), Agentursätze und Abgaben 32,7 %/22 % (`20261208`), Personalbuchung Testversion (`js/planer.js`, `js/planen.js`).

## C. Priorität 2 (Stichtag 01.01.2027, alles nicht gebaut)

Reihenfolge-Empfehlung: C1 → C2 → Rest, weil Abrechnung, Nachtregel und Balken darauf aufbauen.

- [x] **C1 Stufen und Stundensätze** (Vergütungsordnung, Briefing Abschnitt 5): Stufe im Profil mit Satz, Wechsel immer zum Monatsersten mit Verlauf, Rückstufung mit Bewährungszeit 1 Monat sichtbar. `PERSONNEL_RATE_DEFAULTS` (`js/formulas.js:78`: MA Minijob 21,50, AL 25) passt nicht zur Ordnung (Schüler 15, Hand 17, Senior Hand 20, AL 25 / nur als AL; Freelancer Hand 20, Senior 25, AL 35).
  ✅ 02.12.: Stufe im Personen-Editor (Schüler:in, Hand, Senior Hand, AL) ab Monatserstem, Verlauf als Liste, optional „Bewährung 1 Monat“ (bis Monatsende). `app_users.pay_levels` (Migration `20261225_stufen`, testing + live, Prüfung „immer der 1.“). Ab 01.01.2027 ersetzt die Stufe den allgemeinen Lohn; ein eigener Satz pro Funktion (role_rates) geht vor (Patryk 02.12.). Sätze fest in `PAY_LEVEL_RATES` (formulas.js). Verdienst-Balken (`income_shares_day`), Monatsabschluss, Person, Protokoll-Kosten und Stundenzettel-PDF rechnen damit. Offen: Stufen für alle eintragen (Jenni), Erinnerung „Bewährungszeit endet“ (C10).
- [x] **C2 Satz nach Rolle im Einsatz.** AL-Satz nur, wenn die Person im Protokoll als AL eingetragen ist; als AL ohne Führungsfunktion rechnet die App den Senior-Satz (20 € bzw. 25 € Freelancer). Ein AL pro Projekt. Festangestellte ohne Satz.
  ✅ 02.12.: mit C1 – Funktion AL im Protokoll → AL-Satz (25 / 35 €), AL-Stufe als MA → Senior-Satz (20 / 25 €). Fahrer: kein Stufen-Satz (wie bisher).
- [ ] **C3 Mehrere Anstellungsarten pro Person** (z. B. Praktikum 0 € plus Minijob; Auswahl im Protokoll).
- [x] **C4 Befristung und Austritt:** Feld "befristet bis", Erinnerung 3 Monate vorher, Status "inaktiv ab Datum".
  ✅ 30.11.: „Befristet bis“ (Migration `20261218`, testing + live), Kasten „Befristung endet“ 3 Monate vorher. „Inaktiv ab Datum“ offen.
- [ ] **C5 U18-Quote:** Warnung ans Personalteam bei Anteil unter 18 über 25 % der aktiven Hands, bei Neueinstellung und Statusänderung. U18-Sperre 6–20 Uhr, 12 h Ruhe, max. 8 h/Tag ist als Basis schon da (`20261123_unter_18`, `js/mitarbeiter.js`); 18. Geburtstag als Meldung.
  ⏳ 30.11.: U18-Anteil im Kasten „Unter 18“ mit Warnung über 25 % (nur Anzeige, keine Meldung). 18. Geburtstag als Meldung offen.
- [x] **C6 Inaktivität und automatische Abmeldung** (Patryks Vorschlag, Jenni hat zugestimmt): gelb ab 4 Wochen ohne Einsatz, Meldung an Person und Personalteam. Nach 2 Monaten automatisch inaktiv, Meldung an Personalteam und Conni. 1 Woche vorher Vorwarnung ans Personalteam. Wer zurückkehren will, startet den Bewerbungsprozess neu. `send-reminders` läuft täglich und passt als Ort; "letzter Einsatz" pro Person fehlt als Wert (`mitLastActivity` in `js/mitarbeiter.js:42` ist ein Anfang).
  ⏳ 02.12.: Kasten „Lange kein Einsatz“ ist jetzt die Beobachtungsliste: ab 4 Wochen gelb mit Abmeldedatum, in der letzten Woche „Abmeldung am …“ (Vorwarnung), danach „Abmeldung fällig“ (`mitIdleWatch`). Automatik gebaut, AUS (Patryk 02.12.): Haken „Automatisch abmelden“ in Admin → Einstellungen → Personal schaltet sie ein, sonst nichts nötig. Eigene Edge Function `auto-deregister` (live deployt, Cron `auto-deregister-daily` 8:05 UTC, Migration `20261226_auto_abmeldung_cron`; ohne Haken antwortet sie „disabled“, nachts nie), Regeln in `20261224_auto_abmeldung`. Stand live 02.12.: 6 fällig, 1 Vorwarnung, 12 gelb. Offen: Mail an Conni (Adresse fehlt). Nebenbei: Syntaxfehler in send-reminders (Kommentar schluckte `);`, seit 30.11.) behoben.
- [x] **C7 Nachtregel:** Zähler Nachtabbauten pro Person und Kalenderjahr gegen Soll (Hand 6, Senior Hand 8, AL 10; U18 ausgenommen; anteilig im Eintrittsjahr). Nacht = mehr als 2 h zwischen 22 und 6 Uhr (Patryk 30.11.: die bestehende Regel).
  ⏳ 30.11.: Personenseite „Nachtabbauten JJJJ (22–6 Uhr, mehr als 2 h, wie die Rangliste): x von Soll“ (Hand 6, AL 10, anteilig, U18 ohne). Seit 02.12. Soll nach Stufe (Senior Hand 8, Schüler:in keins), ohne Stufe nach App-Rolle.
- [ ] **C8 Hochphasen:** Zeiträume im Kalender (2027: 11.01.–05.02., 15.–21.02., 01.–19.03., 24.05.–30.06., 06.09.–22.10., 29.11.–19.12.), Zähler "Einsätze in dieser Hochphase" (Ziel mind. 2).
  ⏳ 30.11.: Hochphasen 2027 als Liste, Personenseite zeigt Einsatztage in laufender/nächster Phase (Ziel 2).
- [ ] **C9 Fortschrittsbalken** (Person selbst + Personalteam): Verdienst Monat/Jahr (Minijob-Grenze 633 €/Monat, 7.596 €/Jahr, Warnung ab 80 %, Hinweis bei Midijobber deutlich darunter), Probezeit (Tage von max. 30, Einsätze von mind. 3), Nachtabbauten, Hochphase, "Weg zur nächsten Stufe" nur nach Freischaltung.
  ⏳ 30.11.: Personenseite: Probezeit (Tag x von 30, Einsätze von 3), Jahresverdienst gegen 12 × Monatsgrenze (Warnung ab 80 %). Einstellung Minijob-Grenze ab 01.01.2027 auf 633 € setzen (heute 603).
- [ ] **C10 Erinnerungen und Meldungen** (Briefing Abschnitt 4, Tabelle): Probezeit Tag 23 (ALs der letzten Einsätze fragen), Probezeit erreicht, 6 Monate dabei, 4 Wochen kein Einsatz, Pausiert-Rückkehr, Hochphase in 4 Wochen / ohne Einsatz, Nachtsoll hinterher, Verdienstgrenze 80 %, Senior-Hand-Kandidat (25 Einsätze oder 12 Monate, kein Automatismus), Bewährungszeit endet, 3 gleiche Bewertungen in 6 Monaten, Befristung, U18-Quote, 18. Geburtstag, Unterlagen unvollständig, Zeiten fehlen im Protokoll (AL, max. 3 Tage), Zenjob-Zeiten innerhalb 72 h, Monatsabschluss bis 20., Feedbackrunde ALs alle 2–3 Monate. Empfänger Personalteam = Jenni, Kacper, Daniel. Neue Edge Function oder `send-reminders` erweitern.
- [ ] **C11 Tracking pro Person (nur intern):** Einsätze gesamt/pro Monat, Nächte, Einsätze je Hochphase, letzter Einsatz, Zusagequote, Reaktionszeit, kurzfristige Absagen, No-Shows, Verspätungen, Pausen, Bewertungen. Profilübersicht und Sortierliste.
  ⏳ 30.11.: Personenseite „Verlauf (intern)“: Einsatztage gesamt/Monat, letzter Einsatz, Anwesenheit, interne Bewertungen. Zusagequote/Reaktionszeit offen.
- [x] **C12 Monatsabschluss für Conni** bis zum 20.: Stunden je Person und Satz, ohne Externe und Festangestellten-Beträge, PDF, später automatisch per Mail. Vorhanden: PDF/CSV in `js/dashboard.js` (prüfen, ob Externe und Feste korrekt ausgenommen sind).
  ✅ 30.11. geprüft: Externe ohne Konto sind raus, Fest/Praktikum ohne Betrag (B7). Automatischer Mailversand offen.
- [ ] **C13 Onboarding (später):** Checkliste je Person, Häkchen "gelesen und verstanden" mit Zeitstempel, Upload Arbeitserlaubnis.

## D. Priorität 3 (Januar bis Frühjahr)

- [ ] **D1 Pyramide als Vorauswahl** beim Einsatz anlegen: 1 AL, 1 Senior Hand (ab 6 Personen 2, ab 12 Personen 3), Rest Hands; bei 1–2 Personen kein AL.
  ⏳ 30.11.: Planen zeigt unter der MA-Zahl „Vorschlag: 1 AL, 2 Senior Hands, 3 Hands“ (nur Hinweis, keine Platzrollen).
- [ ] **D2 Reihenfolge im Vorschlag** (`plCandidates`, `js/planer.js:329`): festangestellte ALs zuerst (freie Stunden sichtbar) → Senior Hands → Hands → Externe; berücksichtigen: Nachtsoll, Verdienstgrenze, wer zuletzt wenig gearbeitet hat, U18 nie nachts.
- [ ] **D3 Volle Personalbuchung:** offene Schichten, "Ich kann", Zusage/Absage, automatische Erinnerung bei fehlender Antwort, Ad-hoc-Push bei kurzfristigem Bedarf.
- [ ] **D4 Später/offen:** Abzeichen und Ranking, Firmenkleidung bestellen, Fahrtzeit-Pauschale für weite Einsätze.
- [ ] **D5 Stundenzettel-Übergang:** Export je Person und Monat als PDF, Prüfung auf fehlende Zeiten/Pausen vor Versand, Versand an Conni direkt aus der App, Bestätigung "Angaben vollständig". Test des Wochenplans mit Testgruppe, in der Zeit keine Pushes an Aushilfen außerhalb der Gruppe.

## E. Betrieb, IT, Datenschutz (Briefing Abschnitt 8, Jennis Mail)

- [ ] **E1 Eigene Domain / Umzug vom GitHub-Pages-Hosting** (Jenni: eigener Server und Domain existieren; Patryk hatte `luebbertapp.de` vorgeschlagen). Code ist umzugsfreundlich (keine feste github.io-Adresse, relative `start_url`). Aber: alte PWA-Installs, Push-Abos und lokale Gerätedaten (Stundenlohn, Abteilungen, Theme) gehen verloren; Weiterleitung auf der alten Adresse nötig. Erst nach Okay von Herrn Armbrust und Inge.
- [ ] **E2 Eigene Mailadresse statt Gmail.** `supabase/functions/_shared/gmail.ts` (nodemailer, `smtp.gmail.com`, Secrets `GMAIL_USER`/`GMAIL_APP_PASSWORD`). Auf SMTP der neuen Domain umstellen, SPF/DKIM durch Inge. `gmailConfigured` umbenennen.
- [ ] **E3 Datenschutzhinweis in der App** (was erfasst wird und wofür): nicht gefunden. Löschfristen festlegen (Abrechnung 10 Jahre, Bewertungen/Tracking/Bewerberdaten kürzer), Rollen/Rechte-Übersicht, 2-Schritt-Anmeldung für Admin und Projektleitung (Briefing).
- [ ] **E4 Mail an Inge (IT)** und **Info an Jenni zur Zusatzanstellung:** liegen bei Patryk, kein Code.

## F. Nicht-Code
- Eigenes Meeting mit Daniel (App zeigen, schmackhaft machen). Mittwoch-Termin mit Jenni. Jenni spricht mit Sonja über die Zusatzanstellung.
- Karenzzeit 24 h für Änderungen: Patryk empfiehlt weglassen ("Änderungen wirken sofort, der Verlauf zeigt alles"), noch nicht bestätigt.
- Offene Frage im Briefing: Testmails an Jenni, welchen Inhalt?

## Abgleich 30.11. abends
- Migrationen: live und testing haben jetzt alle Dateien aus `supabase/migrations/`. testing fehlte `20261130_gast_ohne_interne_dokumente` (eingespielt). testing hat zusätzlich `20261128_plan_symbols` und `20261129_job_floorplans` ohne Datei im Repo und ohne Tabellen.
- Branches: alle Claude-Branches sind in `redesign` bzw. `main`. Ausnahme `ccr-2736de75` (Admin ohne Passwort, 23.11.): steckt in `redesign`/testing, aber nicht in der Live-App (main-Wurzel); DB-Teil ist live, alter Passwort-Weg geht weiter. Live-App nur auf ausdrückliche Bitte.

## Annahmen und Grenzen dieser Liste
- Alle "nicht gebaut" Aussagen kommen aus grep/Lesen; vor dem Bauen kurz im Code gegenprüfen.
- Unklar, welche Migrationen auf testing und live eingespielt sind (Stand `20261215_material_bilder_alle_lesen`).
- `js/protokoll.js` und `js/dashboard.js` wurden nur punktuell gelesen.
