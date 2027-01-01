# peBs Cache leeren

Ein Tipp statt fünf: Die Karte holt alle Dateien deiner Zusatzkarten (Marketplace-Karten, peBs-Karten, Karten aus
Integrationen) frisch vom Server, ersetzt damit die alten Kopien im Zwischenspeicher des Geräts und lädt die Seite
neu – statt **Einstellungen → Companion App → Problemlösungen → Frontend-Cache zurücksetzen**. Anmeldung und
Geräte-Einstellungen bleiben dabei erhalten. Danach zeigt eine kurze Meldung, wie viele Dateien veraltet waren.

Außerdem meldet sich die Karte selbst, wenn es **neue Kartenversionen** gibt – nach einem Neustart von Home
Assistant, beim Zurückkehren in die App und alle 5 Minuten. Unten erscheint dann „🔄 Neue Kartenversion: …“ mit dem
Knopf **Neu laden**.

*English: One-tap replacement for “Reset frontend cache” in the Companion app: re-fetches all custom card files,
replaces the cached copies and reloads. Also detects new card versions after a Home Assistant restart and offers a
reload. German user interface.*

## Installation

1. **Einstellungen → Marketplace → Über Link hinzufügen** und
   `https://github.com/bryce2071/peBs-ha-frontendcache-leeren-button` eintragen (Typ *Dashboard*), dann
   **peBs Cache leeren** herunterladen. Die Ressource trägt der Marketplace selbst ein.
2. Browser bzw. App einmal neu laden. Danach steht die Karte in der Kartenauswahl.

## Eintrag „Cache leeren“ in der Seitenleiste

Am bequemsten als eigenes Dashboard – dann genügt ein Tipp in der Seitenleiste:

1. **Einstellungen → Dashboards → Dashboard hinzufügen** → „Neues Dashboard von Grund auf“, Titel „Cache leeren“,
   Symbol `mdi:cached`, in der Seitenleiste anzeigen.
2. Das Dashboard öffnen, bearbeiten und in der Rohkonfiguration eintragen:

```yaml
views:
  - title: Cache leeren
    path: start
    icon: mdi:cached
    type: sections
    max_columns: 1
    sections:
      - type: grid
        cards:
          - type: custom:pebs-cache-leeren-card
            auto_start: true
```

Mit `auto_start` startet die Karte beim Antippen des Eintrags nach kurzem „Startet gleich …“ von selbst (mit
Abbrechen-Knopf) und springt danach zurück zu der Seite, auf der du warst – frisch geladen. Öffnet die App direkt auf
dieser Seite, startet sie nicht von selbst (Schutz vor einer Endlosschleife) – dann einfach tippen.

## Beispiele

Als Knopf in einem beliebigen Dashboard:

```yaml
type: custom:pebs-cache-leeren-card
```

Ohne Erklärung, mit eigenem Titel:

```yaml
type: custom:pebs-cache-leeren-card
name: Karten frisch laden
erklaerung: false
```

## Optionen

| Option | Standard | Bedeutung |
|---|---|---|
| `name` | `Cache leeren` | Titel der Karte |
| `auto_start` | `false` | Beim Öffnen der Seite sofort starten und danach zur vorherigen Seite zurückspringen (für den Seitenleisten-Eintrag) |
| `erklaerung` | `true` | Fragezeichen mit den Erklärungen oben rechts anzeigen |

Alle Optionen gibt es auch im Bearbeiten-Dialog.

## Neue Kartenversionen erkennen

Läuft auf jeder Dashboard-Seite, auch wenn die Karte dort nicht zu sehen ist:

- **nach einem Neustart von Home Assistant:** 10 Sekunden nach dem Wiederverbinden, dann noch einmal nach 1 und
  3 Minuten, weil Integrationen nachladen
- **beim Zurückkehren in die App**
- **alle 5 Minuten**, solange die Seite offen ist

Verglichen wird, was die Seite geladen hat, mit dem, was Home Assistant jetzt anbietet: Dashboard-Ressourcen (der
Marketplace ändert bei einem Update die Adresse, z. B. `…?v=<id>-1.2.0`), die Module, die Integrationen in die
Startseite eintragen (`import("…?v=1.2.0")`), und eigene Seiten (Panels). Hat sich nichts geändert, kommt keine
Meldung.

**Zahnrad** oben rechts in der Karte: die Meldungen für dieses Gerät abschalten (z. B. auf einem Wandtablet) oder
sofort prüfen. Der Bereich geht direkt unter der Kopfzeile auf, blau umrandet, und hat oben und unten eine Zeile zum
Schließen.

## Knöpfe und „Zuletzt aktualisiert“

„Jetzt leeren“ und „Jetzt prüfen“ arbeiten wie die Aktualisieren-Knöpfe aller peBs-Karten: Das ⟳ dreht sich, solange
sie arbeiten – auch bei einer Prüfung im Hintergrund –, danach steht kurz ✓ in Grün oder Rot mit dem Grund. Unter
jedem Knopf steht „Zuletzt aktualisiert: TT.MM.JJJJ, HH:MM Uhr“: beim Leeren der letzte Lauf auf diesem Gerät, beim
Prüfen die letzte Prüfung. Die Zeile darunter zeigt das Ergebnis des letzten Laufs.

## So funktioniert das Leeren

Home Assistant gibt Kartendateien mit 31 Tagen Zwischenspeicher-Dauer aus (`/local/…` und die Pfade der
Integrationen), und in der Android-App lässt sich nicht durch Herunterziehen neu laden. Die Karte holt deshalb jede
eigene Datei mit `fetch(…, { cache: "reload" })` frisch vom Server – das ersetzt die gespeicherte Kopie – und lädt
dann neu. Gefunden werden die Dateien über die Dashboard-Ressourcen, die Module der Integrationen, eigene Seiten
(Panels), alle schon geladenen Dateien und die Dateien, die diese selbst nachladen. Läuft Home Assistant über HTTPS
mit Service Worker, leert die Karte zusätzlich dessen Speicher (außer dem festen Grundgerüst). Vorher liest sie die
alten Kopien und vergleicht sie mit den frischen.

## Erklärung in der Karte

Hinter dem **Fragezeichen** oben rechts, links neben dem Zahnrad, erklärt die Karte selbst, was sie tut – neue
Funktionen sind dort mit „Neu in …“ markiert. Der Bereich ist grün umrandet, zeigt oben die Versionsnummer und
schließt mit einem Tipp auf das Fragezeichen oder auf die Zeile ganz oben bzw. ganz unten (ab 1.3.0).

## Markieren und kopieren

Statuszeile und Erklärung lassen sich markieren und kopieren – am Handy lange antippen, am Rechner mit der Maus
ziehen oder doppelt klicken.

## Hinweise

- Wirkt nur auf dem Gerät, auf dem du tippst.
- „Keine Datei war veraltet“, aber eine Karte sieht trotzdem alt aus? Dann liegt es nicht am Cache – meist fehlt nach
  einem Update noch der Neustart von Home Assistant.
- Hilft es einmal nicht: Der App-Knopf unter Problemlösungen leert zusätzlich alles andere (danach müssen manche
  Geräte-Einstellungen neu gesetzt werden).
- Wer die Datei vorher von Hand eingebunden hatte (`/local/peBs-cache-leeren-card/peBs-cache-leeren-card.js`),
  entfernt diese Ressource (**Einstellungen → Dashboards → ⋮ → Ressourcen**), sonst lädt der Browser die ältere
  Fassung.

## Lizenz

MIT

## Haftungsausschluss

Privates Hobbyprojekt – kostenlos und ohne Gewähr. Die Nutzung erfolgt auf eigene Gefahr; prüfe Ergebnisse und
Einstellungen selbst, bevor du dich darauf verlässt.

*Private hobby project, provided free of charge and without any warranty – use at your own risk.*
