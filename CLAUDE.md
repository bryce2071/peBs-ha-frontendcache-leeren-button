# Hinweise für Claude

## Versionsnummern und Releases

- Jede Änderung an `peBs-cache-leeren-card.js` bekommt eine neue Versionsnummer `x.y.z`: Fehlerbehebung → z, neue Funktion → y, große Umstellung → x.
- Die Nummer steht hier:
  - `peBs-cache-leeren-card.js` (`VERSION` und Kopfkommentar „Version x.y.z“)
- Nach dem Push auf `main` legt die Action „Release“ (`.github/workflows/release.yml`) Tag und GitHub-Release mit dieser Nummer an (ohne „v“, z. B. `1.1.0`). Die Commit-Texte seit dem letzten Release werden zu den Release-Notes, die Home Assistant im Update-Dialog zeigt – deshalb als Betreff „x.y.z: Was ist neu“ und darunter kurz auf Deutsch, was sich ändert.
- Ohne neue Nummer gibt es kein Release, und der Marketplace in Home Assistant bietet kein Update an; die Action schlägt dann fehl. Tags und Releases nicht von Hand anlegen oder verschieben.
- In Home Assistant installieren: warten, bis GitHub das Release in der Liste zeigt (`gh api repos/bryce2071/peBs-ha-frontendcache-leeren-button/releases --jq '.[0].tag_name'` ergibt `x.y.z`; das dauert manchmal einige Minuten, vorher sieht es der Marketplace nicht), dann im Marketplace `update_information` und `download` für dieses Repo, danach die App bzw. den Browser neu laden.
- Neue Funktionen in der zugeklappten Erklärung der Karte mit „Neu in x.y.z“ beschreiben.

## Aufbau der Karte

- Die Datei hat zwei Teile: einen globalen Teil, der auf jeder Dashboard-Seite läuft (Rücksprung-Merker, Meldung nach dem Neuladen, Erkennung neuer Kartenversionen), und die Karte selbst. Der globale Teil darf nur einmal laufen (`window.__pebsCacheLeerenUeberwachung`).
- Cache leeren: jede eigene Datei mit `fetch(url, { cache: "reload" })` frisch holen – das ersetzt die Kopie im Zwischenspeicher des Browsers bzw. der App-Ansicht – und danach neu laden. Pfade des HA-Grundgerüsts (`/frontend_latest/`, `/static/` …) bleiben außen vor. Mit Service Worker (HTTPS) zusätzlich dessen Speicher leeren, außer dem Precache.
- Auto-Start (`auto_start: true`, Seitenleisten-Eintrag „Cache leeren“) nur nach Antippen, nicht wenn die App direkt auf der Seite startet (Navigation-Timing), dazu eine 15-Sekunden-Sperre – sonst droht eine Endlosschleife. Danach `location.replace` auf die vorherige Seite.
- Erkennung: Dashboard-Ressourcen (WS `lovelace/resources`), `import("…")` in der frisch geholten Startseite und Panels werden mit dem verglichen, was die Seite geladen hat. Ohne Änderung keine Meldung – das muss so bleiben.
- Die Karte zeichnet nicht neu (nur die Statuszeile ändert sich), deshalb ohne `PebsPosition`.

## Testen

Vor jedem Release die Abläufe in Chromium prüfen (`test/`): eine nachgebaute HA-Seite mit 31-Tage-Cache, einmal ohne und einmal mit Service Worker.

```bash
python3 test/mockserver.py 8781 nosw & python3 test/mockserver.py 8782 sw &
PLAYWRIGHT_BASIS=/pfad/zu/node_modules/ CHROME_PFAD=/usr/bin/google-chrome node test/kartentest.mjs
```

Geprüft werden: Auto-Start mit Rücksprung, direktes Öffnen ohne Auto-Start, Knopf, Abbrechen, Erkennung nach Neustart und nach Marketplace-Update, „Neu laden“, keine Meldung ohne Änderung, Abschalten pro Gerät. Am Ende muss „Seitenfehler: keine“ stehen.
