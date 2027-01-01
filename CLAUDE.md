# Hinweise für Claude

## Inhaltsverzeichnis: Thema → Stelle

Alles steckt in `peBs-cache-leeren-card.js`. Zuerst hier nachsehen, dann mit `grep -n "<Suchwort>" peBs-cache-leeren-card.js`
springen. Kommt ein neues Thema dazu, hier eine Zeile ergänzen.

| Thema | Suchwort |
| --- | --- |
| Einstellwerte (Zeiten, Grenzen, Grundgerüst-Pfade) | `AUTO_VERZOEGERUNG_MS`, `PRUEF_TAKT_MS`, `PRUEF_NACH_NEUSTART_MS`, `KERN_PFADE` |
| Gespeicherte Werte (Session/Gerät) | `ERGEBNIS_KEY`, `SPERRE_KEY`, `ZULETZT_KEY`, `HINWEIS_KEY`, `GEMELDET_KEY`, `GEPRUEFT_KEY` |
| Gemeinsame Bausteine Aktualisieren-Knopf und „Zuletzt aktualisiert“ | `PebsAktualisieren`, `pebsStand`, `data-pebs-ak` |
| ⟳ bei Läufen im Hintergrund | `meldeLauf`, `_zeigeLauf` |
| Zeilen „Zuletzt aktualisiert“ unter den Knöpfen | `_aktualisiereStaende`, `stand-leeren`, `stand-pruefen` |
| Dateien finden (Ressourcen, Module, Panels, Geladenes) | `sammleDateien`, `findeImporte`, `normalisiere` |
| Cache leeren, alt/neu vergleichen, Service Worker | `leereCache` |
| Meldung nach dem Neuladen | `Nach dem Neuladen: Ergebnis` |
| Erkennung neuer Kartenversionen | `sucheNeueVersionen`, `geladeneSchluessel`, `schluessel` |
| Wann geprüft wird (Neustart, App zurück, Takt) | `starteUeberwachung`, `pruefe` |
| Meldung „Neue Kartenversion“ und „Neu laden“ | `meldeNeueVersionen`, `ladeNeu`, `zeigeMeldung` |
| Rücksprung zur vorherigen Seite | `NAV`, `location.replace` |
| Auto-Start, Countdown, Abbrechen, Schleifenschutz | `_pruefeAutoStart`, `_zeigeCountdown`, `_brichAb` |
| Knopf „Jetzt leeren“ | `_starte` |
| Zahnrad, Schalter pro Gerät, „Jetzt prüfen“ | `_jetztPruefen`, `hinweis-schalter`, `zahnrad` |
| Fragezeichen und Zahnrad oben rechts, Bereiche grün/blau, Zeilen zum Schließen | `fragezeichen`, `klappe`, `.bereich`, `button.zu` |
| Statuszeile „Ergebnis: …“, Hinweise | `_status`, `_zeigeZuletzt`, `_zeigeNeuigkeiten` |
| Aussehen, Erklärungen hinter dem Fragezeichen | `_baue`, `bereich hilfe` |
| Bearbeiten-Dialog, Kartenauswahl | `getConfigForm`, `customCards` |

## Funktionen (Stand 1.3.0)

- **Cache leeren (Knopf „Jetzt leeren“):** holt alle eigenen Dateien frisch vom Server und lädt dann neu. Der Knopf
  arbeitet mit dem gemeinsamen Baustein `PebsAktualisieren` (⟳ dreht sich mit Lichtstreifen und „Wird geleert …“,
  danach kurz ✓ „Geleert“ in Grün oder rot „Nicht geleert“ mit Grund); darunter steht `pebsStand` =
  „Zuletzt aktualisiert: TT.MM.JJJJ, HH:MM Uhr“ für das Ende des letzten Laufs auf diesem Gerät. Gefunden werden
  sie über die Dashboard-Ressourcen (WS `lovelace/resources`), die Module der Integrationen (`import("…")` in der
  Startseite), Panels (`hass.panels`), alles schon Geladene (Resource Timing) und deren relative Importe – höchstens 400
  Dateien, 4 gleichzeitig, 20 s je Datei. Vorher liest die Karte die alten Kopien; die Meldung danach lautet
  „✓ Cache geleert – x von y Dateien waren veraltet: Namen …“ (dazu „· n nicht erreichbar“, wenn eine Datei fehlt).
  Anmeldung und Geräte-Einstellungen bleiben erhalten.
- **Seitenleisten-Eintrag** (`auto_start: true`): beim Antippen „Startet gleich …“ (1,5 s, Knopf „Abbrechen“), dann leeren
  und mit `location.replace` zurück zur vorherigen Seite (unbekannt: `/`). Startet nicht, wenn die App direkt auf der Seite
  öffnet, nicht in Vorschau oder Bearbeiten (`?edit=1`) und nicht zweimal innerhalb von 15 s. Ein Tipp auf „Jetzt leeren“
  während des Countdowns startet sofort, mit Rücksprung.
- **Erkennung neuer Kartenversionen** (auf jeder Dashboard-Seite, auch ohne sichtbare Karte): nach dem Wiederverbinden
  (HA-Neustart) nach 10 s, 60 s und 180 s, beim Zurückkehren in die App nach 3 s, alle 5 Min. solange sichtbar und 45 s
  nach dem Laden; automatische Prüfungen höchstens alle 20 s. Dann bleibt unten „🔄 Neue Kartenversion: …“ mit Knopf
  „Neu laden“ stehen (schließbar). „Neu laden“ leert den Cache samt der neuen Adressen und lädt neu, danach
  „✓ Neu geladen – neue Version: …“. Dieselbe Neuerung wird je Sitzung nur einmal gemeldet.
- **Zahnrad** oben rechts: Schalter „Bei neuen Kartenversionen „Neu laden“ anbieten“ (gilt nur für dieses Gerät) und Knopf
  „Jetzt prüfen“ mit `PebsAktualisieren` („Wird geprüft …“, ✓ „Geprüft“ oder rot mit Grund) und darunter `pebsStand` der
  letzten gelungenen Prüfung (auch der automatischen). Zeigt „✓ Alles aktuell“ oder die neue Version – auch bei
  abgeschaltetem Schalter. Läuft eine automatische Prüfung, dreht sich das ⟳ an „Jetzt prüfen“; läuft „Neu laden“ aus der
  Meldung, dreht es sich an „Jetzt leeren“.
- **Statuszeile:** „Ergebnis: x von y Dateien waren veraltet …“ für den letzten Lauf auf diesem Gerät, sonst Fortschritt
  und Hinweise; markier- und kopierbar.
- **Fragezeichen** oben rechts, links neben dem Zahnrad (ab 1.3.0): öffnet die Erklärungen direkt unter der Kopfzeile,
  mit „Neu in 1.1.0“ … „Neu in 1.3.0“; die Versionsnummer steht in der Kopfzeile des Bereichs. Die frühere Zeile
  „ℹ️ Was macht dieser Knopf?“ unten in der Karte gibt es nicht mehr.
- **Optionen** (auch im Bearbeiten-Dialog): `name` (Titel), `auto_start`, `erklaerung` (Fragezeichen mit den Erklärungen anzeigen).
- In der Kartenauswahl „peBs Cache leeren“ (`custom:pebs-cache-leeren-card`); in der Browser-Konsole prüft
  `window.pebsCacheLeeren.pruefe()` von Hand.

## Versionsnummern und Releases

- Jede Änderung an `peBs-cache-leeren-card.js` bekommt eine neue Versionsnummer `x.y.z`: Fehlerbehebung → z, neue Funktion → y, große Umstellung → x.
- Die Nummer steht hier:
  - `peBs-cache-leeren-card.js` (`VERSION` und Kopfkommentar „Version x.y.z“)
- Nach dem Push auf `main` legt die Action „Release“ (`.github/workflows/release.yml`) Tag und GitHub-Release mit dieser Nummer an (ohne „v“, z. B. `1.1.0`). Die Commit-Texte seit dem letzten Release werden zu den Release-Notes, die Home Assistant im Update-Dialog zeigt – deshalb als Betreff „x.y.z: Was ist neu“ und darunter kurz auf Deutsch, was sich ändert.
- Ohne neue Nummer gibt es kein Release, und der Marketplace in Home Assistant bietet kein Update an; die Action schlägt dann fehl. Tags und Releases nicht von Hand anlegen oder verschieben. Änderungen nur an README, CLAUDE.md oder `test/` brauchen keine neue Nummer.
- In Home Assistant installieren: warten, bis GitHub das Release in der Liste zeigt (`gh api repos/bryce2071/peBs-ha-frontendcache-leeren-button/releases --jq '.[0].tag_name'` ergibt `x.y.z`; das dauert manchmal einige Minuten, vorher sieht es der Marketplace nicht), dann im Marketplace `update_information` und `download` für dieses Repo, danach die App bzw. den Browser neu laden. Kein Neustart von Home Assistant nötig (nur eine Dashboard-Karte).
- Neue Funktionen in den Erklärungen hinter dem Fragezeichen mit „Neu in x.y.z“ beschreiben und hier unter „Funktionen“ und „Versionen“ nachtragen.

## Datenschutz

- Das Repo ist öffentlich: keine echten Namen, Adressen oder sonstigen persönlichen Angaben in Code, Tests, Kommentaren oder Commits. Die Karte selbst verarbeitet keine persönlichen Daten, nur Dateiadressen.

## So ist sie in Home Assistant eingerichtet (seit 18.12.2026)

- Installiert über den Marketplace (Repo-ID 1502399476). Die Ressource setzt der Marketplace selbst:
  `/local/community/peBs-ha-frontendcache-leeren-button/peBs-cache-leeren-card.js?v=1502399476-<Version>`.
- Dashboard `cache-leeren` – Titel „Cache leeren“, Symbol `mdi:cached`, in der Seitenleiste, für alle Benutzer sichtbar –
  mit einer Ansicht `start` (`sections`, `max_columns: 1`) und der Karte mit `auto_start: true`.
- Die frühere Handinstallation (`/local/peBs-cache-leeren-card/…`, Ressource und Datei) wurde am 18.12.2026 entfernt.

## Aufbau der Karte

- Die Datei hat zwei Teile: einen globalen Teil, der auf jeder Dashboard-Seite läuft (Rücksprung-Merker, Meldung nach dem Neuladen, Erkennung neuer Kartenversionen), und die Karte selbst. Der globale Teil darf nur einmal laufen (`window.__pebsCacheLeerenUeberwachung`).
- Cache leeren: jede eigene Datei mit `fetch(url, { cache: "reload" })` frisch holen – das ersetzt die Kopie im Zwischenspeicher des Browsers bzw. der App-Ansicht – und danach neu laden. Pfade des HA-Grundgerüsts (`/frontend_latest/`, `/static/` …) bleiben außen vor. Mit Service Worker (HTTPS) zusätzlich dessen Speicher leeren, außer dem Precache.
- Auto-Start (`auto_start: true`, Seitenleisten-Eintrag „Cache leeren“) nur nach Antippen, nicht wenn die App direkt auf der Seite startet (Navigation-Timing), dazu eine 15-Sekunden-Sperre – sonst droht eine Endlosschleife. Danach `location.replace` auf die vorherige Seite.
- Erkennung: Dashboard-Ressourcen (WS `lovelace/resources`), `import("…")` in der frisch geholten Startseite und Panels werden mit dem verglichen, was die Seite geladen hat. Ohne Änderung keine Meldung – das muss so bleiben. Ein Panel zählt nur, wenn eine ältere Fassung davon schon geladen war.
- Die Karte zeichnet nicht neu (nur die Statuszeile ändert sich), deshalb ohne `PebsPosition`.

## Aktualisieren-Knopf und „Zuletzt aktualisiert“ (feste Regel für alle peBs-Karten, 27.12.2026, ab 1.2.0)

- Jeder Knopf, der Daten neu holt, nutzt den gemeinsamen Baustein `PebsAktualisieren` (Attribut `data-pebs-ak`, unverändert
  aus den anderen Karten – hier am 27.12.2026 aus peBs-ha-einkaeufe übernommen): Solange es läuft, dreht sich das ⟳;
  danach kurz ✓ (grün) oder rot mit dem Grund. Läuft etwas von selbst, setzt die Karte `data-pebs-ak="laeuft"`.
- Beim Knopf steht immer `pebsStand(zeit)`: „Zuletzt aktualisiert: TT.MM.JJJJ, HH:MM Uhr“ – mit Datum, nicht „Stand“,
  „heute“ oder „vor 5 Min.“. Nach dem Aktualisieren muss dort die neue Zeit stehen.
- `pebsStand` steht direkt hinter `PebsAktualisieren` und ist in allen peBs-Karten gleich. Ändert sich der Baustein in den
  anderen Karten, hier denselben Block (zwischen „Animierter Aktualisieren-Knopf“ und „Ende …“) unverändert ersetzen.
- Hier: „Jetzt leeren“ (`data-aktion="leeren"`, Texte „Wird geleert …|Geleert|Nicht geleert“) – `zeit` = Ende des letzten
  Laufs auf diesem Gerät (`ZULETZT_KEY`); „Jetzt prüfen“ (`data-aktion="pruefen"`, „Wird geprüft …|Geprüft|Nicht geprüft“) –
  `zeit` = letzte gelungene Prüfung (`GEPRUEFT_KEY`). Läufe im Hintergrund melden sich über das Ereignis
  `pebs-cache-leeren-laeuft` (`meldeLauf`); die Karte setzt dann `data-pebs-ak="laeuft"` (`_zeigeLauf`). Nach einem
  erfolgreichen Leeren bleibt das ✓ 0,7 s stehen, dann wird neu geladen.

## Fragezeichen und Zahnrad (Regel für alle peBs-Karten vom 30.12.2026, hier ab 1.3.0)

- In der Kopfzeile stehen rechts außen `button.fragezeichen` (`mdi:help-circle-outline`) und rechts daneben
  `button.zahnrad` (`mdi:cog-outline`) in `.ecke`. Nur das Symbol öffnet; der Bereich geht direkt unter der Kopfzeile auf.
- Erklärungen: `.bereich.hilfe`, 2 px grüner Rand (`--success-color`), Grund 9 % Grün. Einstellungen:
  `.bereich.einstellungen`, 2 px blauer Rand (`#1976d2`), Grund 7 % Grau. Oben und unten je eine Zeile `button.zu` in der
  Rahmenfarbe mit weißer Schrift (26 px hoch, ganze Zeile antippbar); in der oberen steht rechts „Version x.y.z“.
- Die Karte zeichnet nicht neu und hat nur einen Erklärungs- und einen Einstellungsblock, deshalb eine eigene kleine
  Fassung (`klappe` in `_baue`) statt des großen Bausteins `PebsLeiste` – Farben und Maße sind von dort übernommen
  (Vorlage: peBs-ha-update-ueberwachung). Ändert sich das Muster dort, hier die Werte in `.bereich` und `.zu` nachziehen.
- Es gibt keine `details`-Elemente in der Karte, deshalb ohne `PebsKlappen`.
- `erklaerung: false` blendet nur das Fragezeichen aus.

## Hintergrund

- Home Assistant liefert `/local/…` und die statischen Pfade der Integrationen (`StaticPathConfig(…, cache_headers=True)`) mit `Cache-Control: public, max-age=2678400` (31 Tage) aus. Normales Neuladen und sogar ein App-Neustart behalten dann die alte Datei – in Chromium nachgestellt.
- Die Android-Companion-App hat keinen Benachrichtigungsbefehl zum Cache-Leeren (Doku geprüft am 18.12.2026). Dort gibt es nur Einstellungen → Companion App → Problemlösungen → Frontend-Cache zurücksetzen; das löscht auch die Website-Daten des Geräts.
- Die peBs-Integrationen binden ihre Karten schon mit `?v={VERSION}` ein (`frontend.add_extra_js_url`); nach einem Update reicht also Neuladen. Der App-Knopf diente meist nur zum Neuladen, weil die Android-App kein Herunterziehen zum Neuladen kennt.
- `fetch(url, { cache: "reload" })` ersetzt die Kopie im HTTP-Cache und nimmt die alte aus dem Speicher-Cache der Seite; nach `location.reload()` lädt Chromium die neue Fassung (getestet, auch mit Service Worker).

## Offen

- Nichts offen (Stand 1.1.2027).

## Testen

Vor jedem Release die Abläufe in Chromium prüfen (`test/`): eine nachgebaute HA-Seite mit 31-Tage-Cache, einmal ohne und einmal mit Service Worker.

```bash
python3 test/mockserver.py 8781 nosw & python3 test/mockserver.py 8782 sw &
PLAYWRIGHT_BASIS=/pfad/zu/node_modules/ CHROME_PFAD=/usr/bin/google-chrome node test/kartentest.mjs
```

Geprüft werden: Auto-Start mit Rücksprung, direktes Öffnen ohne Auto-Start, Knopf, Abbrechen, Erkennung nach Neustart und nach Marketplace-Update, „Neu laden“, keine Meldung ohne Änderung, Abschalten pro Gerät, ⟳ und ✓ an beiden Knöpfen, ⟳ bei Prüfung im Hintergrund, das Format von „Zuletzt aktualisiert“ sowie Fragezeichen und Zahnrad (Reihenfolge, Öffnen, Schließen über Symbol und Zeilen). Am Ende muss „GESAMT: alles bestanden“ stehen (sonst Exit-Code 1).

## Versionen

- 1.0.0 und 1.0.1 (18.12.2026, nur von Hand in `www/` installiert): Cache leeren per Knopf, Seitenleisten-Eintrag mit Auto-Start und Rücksprung, Meldung „x von y veraltet“.
- 1.1.0 (18.12.2026, erstes Release): Erkennung neuer Kartenversionen mit „Neu laden“, Zahnrad mit Schalter pro Gerät und „Jetzt prüfen“.
- 1.2.0 (27.12.2026): „Jetzt leeren“ und „Jetzt prüfen“ mit den gemeinsamen Bausteinen `PebsAktualisieren` und `pebsStand` (Regel vom 27.12.2026), ⟳ auch bei Läufen im Hintergrund, Statuszeile „Ergebnis: …“.
- 1.3.0 (1.1.2027): Erklärungen hinter dem Fragezeichen oben rechts, links neben dem Zahnrad (grün umrandet, Version in der Kopfzeile); Einstellungen blau umrandet; beide mit Zeilen zum Schließen oben und unten. Die Zeile „Was macht dieser Knopf?“ entfällt.

## Veröffentlichung: Lizenz, Haftungsausschluss, keine echten Daten

Das Repo ist öffentlich. Seit 6.12.2026 gilt (so für alle peBs-Repos festgelegt):

- Lizenz MIT (Datei `LICENSE`). Die README endet mit dem Abschnitt „Haftungsausschluss“ (privates Hobbyprojekt,
  kostenlos und ohne Gewähr, Nutzung auf eigene Gefahr, darunter eine englische Zeile) – beim Überarbeiten der
  README stehen lassen.
- Tests, Beispiele und Kommentare nur mit erfundenen Namen und Orten (z. B. „Musterstadt“): keine echten Namen,
  Adressen, Koordinaten, Kennzeichen, Vertrags- oder Versichertennummern, Zugangsdaten oder Messwerte.
