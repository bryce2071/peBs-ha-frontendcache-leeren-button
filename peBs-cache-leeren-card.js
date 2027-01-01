/*
 * peBs Cache leeren – Dashboard-Karte für Home Assistant
 * Version 1.3.0
 *
 * Holt alle Dateien der Zusatzkarten (Dashboard-Ressourcen, Karten aus
 * Integrationen, eigene Seiten) frisch vom Server, ersetzt damit die alten
 * Kopien im Zwischenspeicher dieses Geräts und lädt die Seite neu.
 * Ersetzt: Einstellungen → Companion App → Problemlösungen → Frontend-Cache zurücksetzen.
 *
 * Neu in 1.1.0: erkennt nach einem Neustart von Home Assistant, beim Zurückkehren
 * in die App und alle 5 Minuten, dass es neue Kartenversionen gibt, und bietet
 * „Neu laden“ an (pro Gerät abschaltbar).
 *
 * Neu in 1.2.0: „Jetzt leeren“ und „Jetzt prüfen“ nutzen den gemeinsamen Baustein PebsAktualisieren
 * (⟳ dreht sich, danach ✓ oder rot mit Grund) und zeigen pebsStand („Zuletzt aktualisiert: TT.MM.JJJJ, HH:MM Uhr“).
 *
 * Neu in 1.3.0: Die Erklärung steht hinter einem Fragezeichen oben rechts, links neben dem Zahnrad (grün umrandet),
 * die Einstellungen hinter dem Zahnrad sind blau umrandet – beide oben und unten mit einer Zeile zum Schließen.
 */
const VERSION = "1.3.0";
const TAG = "pebs-cache-leeren-card";

const ERGEBNIS_KEY = "pebs-cache-leeren:ergebnis"; // sessionStorage: Meldung nach dem Neuladen
const SPERRE_KEY = "pebs-cache-leeren:letzter-start"; // sessionStorage: Schutz vor Schleifen
const ZULETZT_KEY = "pebs-cache-leeren:zuletzt"; // localStorage: letzter Lauf auf diesem Gerät
const HINWEIS_KEY = "pebs-cache-leeren:hinweis"; // localStorage: "aus" = keine Hinweise auf diesem Gerät
const GEMELDET_KEY = "pebs-cache-leeren:gemeldet"; // sessionStorage: schon gemeldete neue Versionen
const GEPRUEFT_KEY = "pebs-cache-leeren:geprueft"; // localStorage: letzte gelungene Prüfung auf diesem Gerät

const AUTO_VERZOEGERUNG_MS = 1500;
const MAX_DATEIEN = 400;
const GLEICHZEITIG = 4;
const ZEITLIMIT_MS = 20000;
const PRUEF_TAKT_MS = 5 * 60 * 1000;
const PRUEF_NACH_NEUSTART_MS = [10000, 60000, 180000]; // Integrationen laden nach einem Neustart nach
const PRUEF_MINDESTABSTAND_MS = 20000;

// Pfade des HA-Grundgerüsts: haben Versionsnamen im Dateinamen oder sind keine Dateien
const KERN_PFADE = [
  "/frontend_latest/",
  "/frontend_es5/",
  "/static/",
  "/api/",
  "/auth/",
  "/service_worker.js",
  "/sw-modern.js",
  "/sw-legacy.js",
  "/manifest.json",
];
const DATEI_ENDUNG = /\.(m?js|css)$/i;
const IMPORT_AUFRUF = /import\(\s*["'`]([^"'`]+)["'`]\s*\)/g;

console.info(
  `%c peBs Cache leeren %c ${VERSION} `,
  "color:#fff;background:#03a9f4;font-weight:700;border-radius:3px 0 0 3px",
  "color:#03a9f4;background:#fff;border:1px solid #03a9f4;border-radius:0 3px 3px 0"
);

try {
  performance.setResourceTimingBufferSize(1500);
} catch (e) {
  /* nicht kritisch */
}

/* ---------- Navigation merken (für den Rücksprung nach dem Auto-Start) ---------- */
const NAV = { aktuell: location.href, vorher: null };
window.addEventListener("location-changed", (ev) => {
  const jetzt = location.href;
  if (jetzt === NAV.aktuell) return;
  if (!(ev && ev.detail && ev.detail.replace)) NAV.vorher = NAV.aktuell;
  NAV.aktuell = jetzt;
});
window.addEventListener("popstate", () => {
  const jetzt = location.href;
  if (jetzt === NAV.aktuell) return;
  NAV.vorher = NAV.aktuell;
  NAV.aktuell = jetzt;
});

/* ---------- Hilfsfunktionen ---------- */
const ersterAbschnitt = (pfad) => (pfad || "").split("/")[1] || "";
const istKern = (pfad) => KERN_PFADE.some((k) => pfad.startsWith(k));

const alsUrl = (u, basis) => {
  if (!u || typeof u !== "string") return null;
  try {
    return new URL(u, basis || location.origin);
  } catch (e) {
    return null;
  }
};

// Volle Adresse einer eigenen Datei (nur dieser Server, nur JS/CSS, nicht das HA-Grundgerüst)
const normalisiere = (u, basis) => {
  const url = alsUrl(u, basis);
  if (!url || url.origin !== location.origin) return null;
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (istKern(url.pathname) || !DATEI_ENDUNG.test(url.pathname)) return null;
  url.hash = "";
  return url.href;
};

// Vergleichsschlüssel für Versionen: Pfad + Abfrage (z. B. /pebs_x/karte.js?v=1.2.0)
const schluessel = (u, basis) => {
  const url = alsUrl(u, basis);
  if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) return null;
  if (istKern(url.pathname) || !DATEI_ENDUNG.test(url.pathname)) return null;
  return url.pathname + url.search;
};

const IMPORT_MUSTER = [
  /\bimport\s*\(\s*(["'])([^"'\n]+?)\1\s*\)/g,
  /\b(?:import|export)\s*(?:[\w$*{}\s,]+?\s*from\s*)?(["'])([^"'\n]+?)\1/g,
];
const findeImporte = (text, basis) => {
  const gefunden = new Set();
  for (const muster of IMPORT_MUSTER) {
    muster.lastIndex = 0;
    let m;
    while ((m = muster.exec(text))) {
      const angabe = m[2];
      if (!/^(\.{1,2}\/|\/)/.test(angabe)) continue; // nur Pfade, keine Paketnamen
      const n = normalisiere(angabe, basis);
      if (n) gefunden.add(n);
    }
  }
  return gefunden;
};

const holeMitZeitlimit = async (url, optionen) => {
  const strg = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = strg ? setTimeout(() => strg.abort(), ZEITLIMIT_MS) : null;
  try {
    return await fetch(url, { credentials: "same-origin", ...optionen, signal: strg ? strg.signal : undefined });
  } finally {
    if (timer) clearTimeout(timer);
  }
};

const dateiName = (url) => {
  try {
    return decodeURIComponent(new URL(url, location.origin).pathname.split("/").pop() || url);
  } catch (e) {
    return url;
  }
};

const mehrzahl = (n, eins, viele) => (n === 1 ? eins : viele);
const namenListe = (namen, max = 3) => {
  const eindeutig = [...new Set(namen || [])];
  return `${eindeutig.slice(0, max).join(", ")}${eindeutig.length > max ? " …" : ""}`;
};

const ergebnisText = (e, mitNamen = true) => {
  if (!e) return "";
  if (e.art === "update") return `neue Version: ${namenListe(e.namen, 3)}`;
  let text;
  if (e.verglichen > 0) {
    text =
      e.veraltet === 0
        ? `keine von ${e.verglichen} Dateien war veraltet`
        : `${e.veraltet} von ${e.verglichen} ${mehrzahl(e.verglichen, "Datei", "Dateien")} ${mehrzahl(e.veraltet, "war", "waren")} veraltet`;
  } else {
    text = `${e.erneuert} ${mehrzahl(e.erneuert, "Datei", "Dateien")} frisch geladen`;
  }
  if (mitNamen && e.namen && e.namen.length) text += `: ${namenListe(e.namen, 3)}`;
  if (e.fehler) text += ` · ${e.fehler} nicht erreichbar`;
  return text;
};

const hinweisAn = () => {
  try {
    return localStorage.getItem(HINWEIS_KEY) !== "aus";
  } catch (e) {
    return true;
  }
};

const holeHass = () => {
  const ha = document.querySelector("home-assistant");
  return ha && ha.hass ? ha.hass : null;
};

const zeigeMeldung = (nachricht, optionen = {}) => {
  const senden = (versuch = 0) => {
    const ha = document.querySelector("home-assistant");
    if (ha) {
      ha.dispatchEvent(
        new CustomEvent("hass-notification", {
          detail: { message: nachricht, duration: 7000, ...optionen },
          bubbles: true,
          composed: true,
        })
      );
    } else if (versuch < 20) {
      setTimeout(() => senden(versuch + 1), 500);
    }
  };
  senden();
};

/* ---------- Nach dem Neuladen: Ergebnis als kurze Meldung zeigen ---------- */
(() => {
  let e = null;
  try {
    e = JSON.parse(sessionStorage.getItem(ERGEBNIS_KEY) || "null");
    sessionStorage.removeItem(ERGEBNIS_KEY);
  } catch (err) {
    e = null;
  }
  if (e && Date.now() - e.zeit < 120000) {
    const text = e.art === "update" ? `✓ Neu geladen – ${ergebnisText(e)}` : `✓ Cache geleert – ${ergebnisText(e)}`;
    setTimeout(() => zeigeMeldung(text), 1200);
  }
})();

/* ---------- Cache leeren ---------- */
async function sammleDateien(hass) {
  const gefunden = new Set();
  const neu = (u) => {
    const n = normalisiere(u);
    if (n) gefunden.add(n);
  };
  // 1) Dashboard-Ressourcen (Marketplace-Karten, eigene Karten)
  try {
    const liste = await hass.callWS({ type: "lovelace/resources" });
    (liste || []).forEach((r) => neu(r && r.url));
  } catch (e) {
    /* weiter mit den anderen Quellen */
  }
  // 2) Script- und Stylesheet-Elemente der Seite
  document.querySelectorAll("script[src]").forEach((s) => neu(s.getAttribute("src")));
  document
    .querySelectorAll('link[rel="stylesheet"][href], link[rel="modulepreload"][href]')
    .forEach((l) => neu(l.getAttribute("href")));
  // 3) Module, die Integrationen selbst einbinden (stehen als import("…") in der Startseite)
  document.querySelectorAll("script:not([src])").forEach((s) => {
    for (const m of (s.textContent || "").matchAll(IMPORT_AUFRUF)) neu(m[1]);
  });
  // 4) Eigene Seiten (Panels) von Integrationen
  try {
    Object.values(hass.panels || {}).forEach((p) => {
      const c = p && p.config && p.config._panel_custom;
      if (c) {
        neu(c.module_url);
        neu(c.js_url);
      }
    });
  } catch (e) {
    /* nicht kritisch */
  }
  // 5) Alles, was der Browser auf dieser Seite schon geladen hat
  try {
    performance.getEntriesByType("resource").forEach((r) => neu(r.name));
  } catch (e) {
    /* nicht kritisch */
  }
  return gefunden;
}

async function leereCache(hass, fortschritt, zusatz = []) {
  const start = performance.now();
  const swAktiv = !!(navigator.serviceWorker && navigator.serviceWorker.controller) && "caches" in window;
  let swCaches = [];
  if (swAktiv) {
    try {
      swCaches = (await caches.keys()).filter((k) => !/precache/i.test(k));
    } catch (e) {
      swCaches = [];
    }
  }

  const haupt = await sammleDateien(hass);
  (zusatz || []).forEach((u) => {
    const n = normalisiere(u);
    if (n) haupt.add(n);
  });
  const warteschlange = [...haupt];
  const gesehen = new Set(warteschlange);
  const e = { art: "leeren", zeit: Date.now(), erneuert: 0, verglichen: 0, veraltet: 0, fehler: 0, namen: [], dauer: 0 };
  let fertig = 0;
  fortschritt(0, gesehen.size);

  const bearbeite = async (url) => {
    // a) Alte Kopie lesen – nur für den Vergleich
    let alt = null;
    try {
      if (swAktiv) {
        const r = await caches.match(url);
        if (r) alt = await r.text();
      } else {
        const r = await holeMitZeitlimit(url, { cache: "force-cache" });
        if (r.ok) alt = await r.text();
      }
    } catch (err) {
      alt = null;
    }
    // b) Alte Kopie im Service-Worker-Speicher entfernen (nur bei HTTPS)
    for (const name of swCaches) {
      try {
        await (await caches.open(name)).delete(url);
      } catch (err) {
        /* weiter */
      }
    }
    // c) Frisch vom Server holen – ersetzt die Kopie im Zwischenspeicher
    let frisch = null;
    let ok = false;
    try {
      const r = await holeMitZeitlimit(url, { cache: "reload" });
      ok = r.ok;
      if (ok) frisch = await r.text();
    } catch (err) {
      ok = false;
    }
    if (!ok) {
      if (haupt.has(url)) e.fehler++;
    } else {
      e.erneuert++;
      if (alt !== null) {
        e.verglichen++;
        if (alt !== frisch) {
          e.veraltet++;
          e.namen.push(dateiName(url));
        }
      }
      // d) Dateien, die diese Datei selbst nachlädt, ebenfalls auffrischen
      if (frisch && /\.m?js$/i.test(new URL(url).pathname)) {
        for (const abh of findeImporte(frisch, url)) {
          if (!gesehen.has(abh) && gesehen.size < MAX_DATEIEN) {
            gesehen.add(abh);
            warteschlange.push(abh);
          }
        }
      }
    }
    fertig++;
    fortschritt(fertig, gesehen.size);
  };

  let index = 0;
  const arbeiter = async () => {
    while (index < warteschlange.length) {
      const url = warteschlange[index++];
      await bearbeite(url);
    }
  };
  await Promise.all(Array.from({ length: GLEICHZEITIG }, arbeiter));

  // Service-Worker-Zwischenspeicher (nur bei HTTPS) zum Schluss ganz leeren
  if ("caches" in window) {
    try {
      const namen = (await caches.keys()).filter((k) => !/precache/i.test(k));
      await Promise.all(namen.map((k) => caches.delete(k)));
    } catch (err) {
      /* nicht kritisch */
    }
  }
  e.dauer = Math.round(performance.now() - start);
  e.zeit = Date.now(); // Ende des Laufs = „Zuletzt aktualisiert“
  return e;
}

/* ---------- Neue Kartenversionen erkennen ---------- */
const ZUSTAND = {
  neu: [],
  letztePruefung: 0,
  prueftGerade: false,
  leertGerade: false,
  geprueftZeit: (() => {
    try {
      return Number(localStorage.getItem(GEPRUEFT_KEY)) || 0;
    } catch (e) {
      return 0;
    }
  })(),
};

// Läuft im Hintergrund etwas (automatische Prüfung, „Neu laden“ aus der Meldung)? Die Karten lassen dann ihr ⟳ drehen.
const meldeLauf = (art, laeuft, manuell = false) =>
  window.dispatchEvent(new CustomEvent("pebs-cache-leeren-laeuft", { detail: { art, laeuft, manuell } }));

// Was diese Seite tatsächlich geladen hat
const geladeneSchluessel = () => {
  const set = new Set();
  const neu = (u) => {
    const k = schluessel(u);
    if (k) set.add(k);
  };
  document.querySelectorAll("script[src]").forEach((s) => neu(s.src));
  document.querySelectorAll("link[href]").forEach((l) => neu(l.href));
  document.querySelectorAll("script:not([src])").forEach((s) => {
    for (const m of (s.textContent || "").matchAll(IMPORT_AUFRUF)) neu(m[1]);
  });
  try {
    performance.getEntriesByType("resource").forEach((r) => neu(r.name));
  } catch (e) {
    /* nicht kritisch */
  }
  return set;
};

async function sucheNeueVersionen(hass) {
  const geladen = geladeneSchluessel();
  const geladenePfade = new Set([...geladen].map((k) => k.split("?")[0]));
  const neu = new Map(); // Schlüssel → volle Adresse
  const merke = (u) => {
    const k = schluessel(u);
    const url = alsUrl(u);
    if (k && url && !geladen.has(k)) neu.set(k, url.href);
  };
  // a) Dashboard-Ressourcen – Marketplace aktualisiert die Adresse (…?v=<id>-<version>)
  try {
    const liste = await hass.callWS({ type: "lovelace/resources" });
    for (const r of liste || []) {
      if (!r || !r.url) continue;
      if (r.type && !["module", "js", "css"].includes(r.type)) continue;
      merke(r.url);
    }
  } catch (e) {
    /* weiter */
  }
  // b) Karten aus Integrationen – stehen als import("…") in der Startseite, die nach einem Neustart neu ist
  try {
    const antwort = await holeMitZeitlimit(`${location.origin}/?pebs_pruefung=${Date.now()}`, { cache: "no-store" });
    if (antwort.ok) {
      const html = await antwort.text();
      for (const m of html.matchAll(IMPORT_AUFRUF)) merke(m[1]);
    }
  } catch (e) {
    /* weiter */
  }
  // c) Eigene Seiten (Panels) – nur, wenn eine ältere Fassung schon geladen war
  try {
    Object.values(hass.panels || {}).forEach((p) => {
      const c = p && p.config && p.config._panel_custom;
      const u = c && (c.module_url || c.js_url);
      const k = u && schluessel(u);
      if (k && !geladen.has(k) && geladenePfade.has(k.split("?")[0])) neu.set(k, alsUrl(u).href);
    });
  } catch (e) {
    /* weiter */
  }
  return [...neu.values()];
}

async function ladeNeu(zusatz) {
  zeigeMeldung("Lade neue Kartenversionen …", { duration: 20000 });
  ZUSTAND.leertGerade = true;
  meldeLauf("leeren", true);
  const hass = holeHass();
  let e = null;
  try {
    if (hass) e = await leereCache(hass, () => {}, zusatz);
  } catch (err) {
    e = null;
  }
  try {
    sessionStorage.setItem(ERGEBNIS_KEY, JSON.stringify({ art: "update", zeit: Date.now(), namen: (zusatz || []).map(dateiName) }));
    if (e) localStorage.setItem(ZULETZT_KEY, JSON.stringify(e));
  } catch (err) {
    /* weiter */
  }
  location.reload();
}

function meldeNeueVersionen(neu) {
  const signatur = neu.map((u) => schluessel(u)).sort().join("|");
  try {
    if (sessionStorage.getItem(GEMELDET_KEY) === signatur) return;
    sessionStorage.setItem(GEMELDET_KEY, signatur);
  } catch (e) {
    /* weiter */
  }
  zeigeMeldung(`🔄 Neue Kartenversion: ${namenListe(neu.map(dateiName), 2)}`, {
    duration: -1,
    dismissable: true,
    action: { text: "Neu laden", action: () => ladeNeu(neu) },
  });
}

async function pruefe(manuell = false) {
  if (!manuell && !hinweisAn()) return null;
  if (ZUSTAND.prueftGerade) return null;
  if (!manuell && Date.now() - ZUSTAND.letztePruefung < PRUEF_MINDESTABSTAND_MS) return null;
  const hass = holeHass();
  if (!hass) return null;
  ZUSTAND.prueftGerade = true;
  if (!manuell) ZUSTAND.letztePruefung = Date.now(); // Sperre nur für automatische Prüfungen
  meldeLauf("pruefen", true, manuell);
  try {
    const neu = await sucheNeueVersionen(hass);
    ZUSTAND.neu = neu;
    ZUSTAND.geprueftZeit = Date.now();
    try {
      localStorage.setItem(GEPRUEFT_KEY, String(ZUSTAND.geprueftZeit));
    } catch (e) {
      /* weiter */
    }
    window.dispatchEvent(new CustomEvent("pebs-cache-leeren-pruefung", { detail: { neu, zeit: ZUSTAND.geprueftZeit } }));
    if (neu.length && !manuell && hinweisAn()) meldeNeueVersionen(neu);
    return neu;
  } catch (e) {
    return null;
  } finally {
    ZUSTAND.prueftGerade = false;
    meldeLauf("pruefen", false, manuell);
  }
}

function starteUeberwachung(versuch = 0) {
  const hass = holeHass();
  if (!hass || !hass.connection) {
    if (versuch < 90) setTimeout(() => starteUeberwachung(versuch + 1), 2000);
    return;
  }
  // Wiederverbindung = Home Assistant wurde neu gestartet (oder die App kommt zurück)
  try {
    hass.connection.addEventListener("ready", () => {
      PRUEF_NACH_NEUSTART_MS.forEach((ms) => setTimeout(() => pruefe(), ms));
    });
  } catch (e) {
    /* nicht kritisch */
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") setTimeout(() => pruefe(), 3000);
  });
  setInterval(() => {
    if (document.visibilityState === "visible") pruefe();
  }, PRUEF_TAKT_MS);
  setTimeout(() => pruefe(), 45000);
}

if (!window.__pebsCacheLeerenUeberwachung) {
  window.__pebsCacheLeerenUeberwachung = VERSION;
  window.pebsCacheLeeren = { version: VERSION, pruefe: () => pruefe(true) };
  starteUeberwachung();
}

/* ---------- Gemeinsame peBs-Bausteine (unverändert aus peBs-ha-einkaeufe übernommen) ---------- */
  // ------------------------------------------------------------------ Animierter Aktualisieren-Knopf (gleich in allen peBs-Karten)
  // Knöpfe, die Daten neu holen, tragen data-pebs-ak. Gedrückt dreht sich das ⟳, ein Lichtstreifen läuft über den Knopf und
  // dort steht „Wird aktualisiert …“; danach steht kurz „Aktualisiert“ mit ✓ (grün) oder „Nicht aktualisiert“ (rot, Grund
  // darunter). Läuft eine Aktualisierung im Hintergrund (Zeitplan, anderes Gerät), setzt die Karte data-pebs-ak="laeuft" –
  // dann dreht sich der Knopf ebenso (ohne ✓ am Ende). Der Zustand hängt am Merkmal des Knopfs (Aktion,
  // Kennung, Beschriftung) und übersteht das Neuzeichnen der Karte; die Drehung läuft dabei ohne Sprung weiter. Eigene
  // Texte: data-pebs-ak-text="Wird eingelesen …|Eingelesen|Nicht eingelesen" am Knopf oder optionen beim Drücken.
  // Einbinden: PebsAktualisieren.anbinden(shadowRoot) – auch für Fenster mit eigener Wurzel; mehrfaches Anbinden schadet nicht.
  // Drücken: PebsAktualisieren.anbinden(wurzel).aktualisieren(knopf, arbeit, optionen). arbeit() meldet: false = nicht
  // aktualisiert, Text = nicht aktualisiert mit Grund, Fehler werfen = nicht aktualisiert mit Fehlertext, null = abgebrochen
  // (keine Anzeige), alles andere = aktualisiert. optionen: { laeuft, ok, fehler } ersetzt die Texte; warten (ms, Standard
  // 15 s): so lange weiterdrehen, wie die Karte den Knopf danach noch als laufend zeigt.
  class PebsAktualisieren {
    static anbinden(wurzel) {
      if (!wurzel) return null;
      let a = PebsAktualisieren.gebunden.get(wurzel);
      if (!a) {
        a = new PebsAktualisieren(wurzel);
        PebsAktualisieren.gebunden.set(wurzel, a);
      }
      return a;
    }

    constructor(wurzel) {
      this.wurzel = wurzel;
      this.staende = new Map(); // Merkmal → { phase, beginn, texte, grund }
      this.extern = new Map(); // Merkmal → Beginn einer Aktualisierung, die die Karte als laufend zeigt
      this.geaendert = new Set();
      try {
        const blatt = new CSSStyleSheet();
        blatt.replaceSync(PebsAktualisieren.STIL);
        wurzel.adoptedStyleSheets = [...wurzel.adoptedStyleSheets, blatt];
      } catch (e) {
        /* ohne eigenen Stil: nur Symbol und Text wechseln */
      }
      this.beobachter = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => this.anwenden());
      this.anwenden();
    }

    static merkmal(knopf) {
      if (knopf._pebsAk) return knopf._pebsAk.merkmal;
      const attr = (el) => [...el.attributes]
        .filter((a) => /^(data-|id$|name$|value$|type$)/.test(a.name) && !a.name.startsWith("data-pebs-"))
        .map((a) => `${a.name}=${a.value}`).join(",");
      const teile = [`${knopf.tagName}[${attr(knopf)}]`];
      for (let el = knopf.parentElement; el; el = el.parentElement) {
        const d = el.dataset || {};
        if (d.id || d.key || d.uid) {
          teile.push(`${el.tagName}[${d.id || ""},${d.key || ""},${d.uid || ""}]`);
          break;
        }
      }
      teile.push((knopf.textContent || "").trim());
      return teile.join("|");
    }

    static texte(knopf, s) {
      const [laeuft, ok, fehler] = String(knopf.getAttribute("data-pebs-ak-text") || "").split("|");
      const eigen = Object.fromEntries(Object.entries({ laeuft, ok, fehler }).filter(([, t]) => t));
      return { ...PebsAktualisieren.TEXTE, ...eigen, ...(s ? s.texte : {}) };
    }

    // Zeigt die Karte den Knopf (nach dem Neuzeichnen) als laufend?
    laeuftExtern(merkmal) {
      if (typeof this.wurzel.querySelectorAll !== "function") return false;
      return [...this.wurzel.querySelectorAll('[data-pebs-ak="laeuft"]')].some((k) => PebsAktualisieren.merkmal(k) === merkmal);
    }

    // arbeit ausführen und den Stand am Knopf zeigen
    async aktualisieren(knopf, arbeit, optionen = {}) {
      if (!knopf || !knopf.isConnected) return arbeit();
      if (!knopf.hasAttribute("data-pebs-ak")) knopf.setAttribute("data-pebs-ak", "");
      const merkmal = PebsAktualisieren.merkmal(knopf);
      const alt = this.staende.get(merkmal);
      if (alt && alt.phase === "laeuft") return undefined; // läuft schon
      clearTimeout(alt?.uhr);
      const { warten = 15000, ...texte } = optionen || {};
      const s = { merkmal, phase: "laeuft", beginn: this.extern.get(merkmal) ?? Date.now(), grund: "", texte };
      this.staende.set(merkmal, s);
      this.anwenden();
      const start = Date.now();
      let ergebnis;
      let grund = "";
      try {
        ergebnis = await arbeit();
      } catch (e) {
        ergebnis = false;
        grund = String(e?.message || e || "");
      }
      if (ergebnis === null && !grund) {
        if (this.staende.get(merkmal) === s) this.loesen(merkmal);
        return null;
      }
      if (typeof ergebnis === "string") grund = ergebnis;
      const ok = ergebnis !== false && typeof ergebnis !== "string" && !grund;
      const rest = 1000 - (Date.now() - start); // mindestens eine Umdrehung – man sieht, dass der Druck ankam
      if (rest > 0) await new Promise((fertig) => setTimeout(fertig, rest));
      // Zeigt die Karte noch „läuft“ (Arbeit im Hintergrund), weiterdrehen, bis sie fertig meldet
      const bis = Date.now() + warten;
      while (ok && this.staende.get(merkmal) === s && Date.now() < bis && this.laeuftExtern(merkmal)) {
        await new Promise((fertig) => setTimeout(fertig, 250));
      }
      if (this.staende.get(merkmal) !== s) return ergebnis;
      this.extern.delete(merkmal); // das ✓ kommt von hier, nicht noch einmal vom Ende im Hintergrund
      s.phase = ok ? "ok" : "fehler";
      s.grund = ok ? "" : grund;
      this.anwenden();
      s.uhr = setTimeout(() => {
        if (this.staende.get(merkmal) === s) this.loesen(merkmal);
      }, ok ? 2200 : 6000);
      return ergebnis;
    }

    loesen(merkmal) {
      clearTimeout(this.staende.get(merkmal)?.uhr);
      this.staende.delete(merkmal);
      this.anwenden();
    }

    anwenden() {
      if (!this.wurzel || typeof this.wurzel.querySelectorAll !== "function") return;
      this.beobachter?.disconnect();
      try {
        const jetzt = Date.now();
        const knoepfe = [...this.wurzel.querySelectorAll("[data-pebs-ak]")];
        const gesehen = new Map(); // Merkmal → läuft laut Karte
        for (const k of knoepfe) {
          const m = PebsAktualisieren.merkmal(k);
          gesehen.set(m, gesehen.get(m) || k.getAttribute("data-pebs-ak") === "laeuft");
        }
        // Lauf im Hintergrund zu Ende (oder Knopf nicht mehr zu sehen): einfach wieder normal – das ✓ gibt es nur nach dem Drücken
        for (const m of this.extern.keys()) {
          if (!gesehen.get(m)) this.extern.delete(m);
        }
        for (const [m, laeuft] of gesehen) {
          if (laeuft && !this.extern.has(m)) this.extern.set(m, this.staende.get(m)?.beginn ?? jetzt);
        }
        for (const k of this.geaendert) {
          if (!k.isConnected) {
            k._pebsAkGrund?.remove();
            this.geaendert.delete(k);
          }
        }
        for (const k of knoepfe) {
          const m = PebsAktualisieren.merkmal(k);
          const s = this.staende.get(m);
          const phase = s ? s.phase : this.extern.has(m) ? "laeuft" : "";
          this.zeigen(k, phase, s, s?.beginn ?? this.extern.get(m) ?? jetzt);
        }
      } finally {
        this.beobachter?.observe(this.wurzel, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-pebs-ak"] });
      }
    }

    zeigen(k, phase, s, beginn) {
      if (!phase) {
        if (k._pebsAk) this.zuruecksetzen(k);
        return;
      }
      const grund = phase === "fehler" && s ? s.grund : "";
      if (!k._pebsAk) {
        k._pebsAk = {
          merkmal: PebsAktualisieren.merkmal(k), html: k.innerHTML, phase: "", grund: "",
          titel: k.getAttribute("title"), aria: k.getAttribute("aria-label"),
        };
        this.geaendert.add(k);
      }
      if (k._pebsAk.phase === phase && k._pebsAk.grund === grund) return;
      if (phase === "laeuft" && k._pebsAk.phase !== "laeuft") {
        k.style.setProperty("--pebs-ak-phase", `-${(Date.now() - beginn) % 1000}ms`); // Drehung ohne Sprung fortsetzen
      }
      k._pebsAk.phase = phase;
      k._pebsAk.grund = grund;
      const texte = PebsAktualisieren.texte(k, s);
      const vorlage = document.createElement("template");
      vorlage.innerHTML = k._pebsAk.html;
      const inhalt = vorlage.content;
      const symbol = { laeuft: "mdi:refresh", ok: "mdi:check", fehler: "mdi:alert-circle-outline" }[phase];
      let ikon = inhalt.querySelector("ha-icon");
      if (!ikon) {
        ikon = document.createElement("ha-icon");
        const anderes = inhalt.querySelector("ha-svg-icon, svg");
        if (anderes) anderes.replaceWith(ikon);
        else inhalt.prepend(ikon);
      }
      ikon.setAttribute("icon", symbol);
      ikon.classList.add("pebs-ak-ikon");
      // Beschriftung: der erste Text außerhalb des Symbols bekommt den neuen Text (Leerzeichen davor und danach bleiben),
      // weitere Texte werden leer
      let beschriftet = false;
      const gang = document.createTreeWalker(inhalt, NodeFilter.SHOW_TEXT);
      for (let t = gang.nextNode(); t; t = gang.nextNode()) {
        if (ikon.contains(t) || !t.nodeValue.trim()) continue;
        const [, vor, , nach] = t.nodeValue.match(/^(\s*)([\s\S]*?)(\s*)$/);
        t.nodeValue = beschriftet ? "" : vor + texte[phase] + nach;
        beschriftet = true;
      }
      k.replaceChildren(inhalt);
      k.classList.remove("pebs-ak-laeuft", "pebs-ak-ok", "pebs-ak-fehler");
      k.classList.add(`pebs-ak-${phase}`);
      k.classList.toggle("pebs-ak-rund", !beschriftet);
      if (phase === "laeuft") k.setAttribute("aria-busy", "true");
      else k.removeAttribute("aria-busy");
      const titel = grund ? `${texte[phase]}: ${grund}` : texte[phase];
      k.setAttribute("title", titel);
      if (!beschriftet) k.setAttribute("aria-label", titel);
      k._pebsAkGrund?.remove();
      k._pebsAkGrund = null;
      if (grund && beschriftet) {
        const g = document.createElement("span");
        g.className = "pebs-ak-grund";
        g.setAttribute("role", "alert");
        g.textContent = grund;
        if (k.parentElement) k.parentElement.appendChild(g); // unter die Knopfreihe, nicht zwischen die Knöpfe
        else k.insertAdjacentElement("afterend", g);
        k._pebsAkGrund = g;
      }
    }

    zuruecksetzen(k) {
      const a = k._pebsAk;
      k._pebsAkGrund?.remove();
      k.innerHTML = a.html;
      k.classList.remove("pebs-ak-laeuft", "pebs-ak-ok", "pebs-ak-fehler", "pebs-ak-rund");
      k.removeAttribute("aria-busy");
      k.style.removeProperty("--pebs-ak-phase");
      if (a.titel === null) k.removeAttribute("title");
      else k.setAttribute("title", a.titel);
      if (a.aria === null) k.removeAttribute("aria-label");
      else k.setAttribute("aria-label", a.aria);
      delete k._pebsAk;
      delete k._pebsAkGrund;
      this.geaendert.delete(k);
    }
  }
  PebsAktualisieren.gebunden = new WeakMap();
  PebsAktualisieren.TEXTE = { laeuft: "Wird aktualisiert …", ok: "Aktualisiert", fehler: "Nicht aktualisiert" };
  PebsAktualisieren.STIL = `
    [data-pebs-ak] { transition:transform .12s ease, background-color .25s ease, border-color .25s ease, color .25s ease; }
    [data-pebs-ak]:active { transform:scale(.94); }
    [data-pebs-ak] ha-icon { display:inline-flex; transition:transform .45s ease; }
    @media (hover: hover) {
      [data-pebs-ak]:not(.pebs-ak-laeuft, .pebs-ak-ok, .pebs-ak-fehler, :disabled):hover ha-icon { transform:rotate(180deg); }
    }
    .pebs-ak-laeuft, .pebs-ak-ok, .pebs-ak-fehler { position:relative; overflow:hidden; opacity:1 !important; }
    .pebs-ak-laeuft { pointer-events:none; cursor:progress; }
    .pebs-ak-laeuft .pebs-ak-ikon { animation:pebs-ak-drehen 1s linear infinite; animation-delay:var(--pebs-ak-phase, 0ms); }
    .pebs-ak-laeuft:not(.pebs-ak-rund)::after {
      content:""; position:absolute; inset:0; border-radius:inherit; pointer-events:none;
      background:linear-gradient(105deg, transparent 30%, rgba(255,255,255,.5) 50%, transparent 70%) no-repeat;
      background:linear-gradient(105deg, transparent 30%, color-mix(in srgb, currentColor 40%, transparent) 50%, transparent 70%) no-repeat;
      background-size:250% 100%; animation:pebs-ak-streifen 1.4s ease-in-out infinite;
    }
    .pebs-ak-laeuft.pebs-ak-rund { color:var(--primary-color, #03a9f4) !important; animation:pebs-ak-puls 1.2s ease-out infinite; }
    .pebs-ak-ok { background:var(--success-color, #43a047) !important; border-color:var(--success-color, #43a047) !important; color:#fff !important; }
    .pebs-ak-fehler { background:var(--error-color, #db4437) !important; border-color:var(--error-color, #db4437) !important; color:#fff !important;
      animation:pebs-ak-wackeln .45s ease-in-out; }
    .pebs-ak-ok .pebs-ak-ikon { animation:pebs-ak-hupf .5s cubic-bezier(.3, 1.6, .5, 1) both; }
    .pebs-ak-grund { display:block; flex-basis:100%; margin-top:4px; color:var(--error-color, #db4437); font-size:.8rem; line-height:1.3; }
    @keyframes pebs-ak-drehen { to { transform:rotate(360deg); } }
    @keyframes pebs-ak-streifen { from { background-position:130% 0; } to { background-position:-30% 0; } }
    @keyframes pebs-ak-puls {
      from { box-shadow:0 0 0 0 rgba(3, 169, 244, .45); box-shadow:0 0 0 0 color-mix(in srgb, var(--primary-color, #03a9f4) 45%, transparent); }
      to { box-shadow:0 0 0 10px rgba(3, 169, 244, 0); box-shadow:0 0 0 10px color-mix(in srgb, var(--primary-color, #03a9f4) 0%, transparent); }
    }
    @keyframes pebs-ak-hupf { from { transform:scale(.2) rotate(-120deg); opacity:0; } to { transform:none; opacity:1; } }
    @keyframes pebs-ak-wackeln { 20%, 60% { transform:translateX(-3px); } 40%, 80% { transform:translateX(3px); } }
    @media (prefers-reduced-motion: reduce) {
      .pebs-ak-laeuft .pebs-ak-ikon { animation-duration:2.5s; }
      .pebs-ak-laeuft::after, .pebs-ak-laeuft.pebs-ak-rund, .pebs-ak-ok .pebs-ak-ikon, .pebs-ak-fehler { animation:none; }
    }
  `;

  // ------------------------------------------------------------------ Zeile „Zuletzt aktualisiert“ (gleich in allen peBs-Karten)
  // Steht neben jedem Aktualisieren-Knopf: immer mit Datum und Uhrzeit, z. B. „Zuletzt aktualisiert: 27.12.2026, 17:13 Uhr“.
  // zeit: ISO-Text, Millisekunden oder leer (dann „noch nie“). Reiner Text ohne HTML.
  const pebsStand = (zeit) => {
    const d = new Date(typeof zeit === "string" ? zeit.trim().replace(/^(\d{4}-\d{2}-\d{2}) (?=\d)/, "$1T") : zeit || NaN);
    if (Number.isNaN(d.getTime())) return "Zuletzt aktualisiert: noch nie";
    const z = (n) => String(n).padStart(2, "0");
    return `Zuletzt aktualisiert: ${z(d.getDate())}.${z(d.getMonth() + 1)}.${d.getFullYear()}, ${z(d.getHours())}:${z(d.getMinutes())} Uhr`;
  };
  // ------------------------------------------------------------------ Ende „Animierter Aktualisieren-Knopf“

/* ---------- Die Karte ---------- */
class PebsCacheLeerenCard extends HTMLElement {
  static getStubConfig() {
    return { name: "Cache leeren", auto_start: false, erklaerung: true };
  }

  static getConfigForm() {
    return {
      schema: [
        { name: "name", selector: { text: {} } },
        { name: "auto_start", selector: { boolean: {} } },
        { name: "erklaerung", selector: { boolean: {} } },
      ],
      computeLabel: (s) =>
        ({
          name: "Titel",
          auto_start: "Beim Öffnen der Seite sofort starten und danach zurückspringen",
          erklaerung: "Fragezeichen mit Erklärungen anzeigen",
        })[s.name],
    };
  }

  constructor() {
    super();
    this._beiPruefung = (ev) => {
      this._aktualisiereStaende();
      this._zeigeNeuigkeiten(ev.detail && ev.detail.neu, false);
    };
    this._beiLauf = (ev) => this._zeigeLauf(ev.detail);
  }

  setConfig(config) {
    this._config = { name: "Cache leeren", auto_start: false, erklaerung: true, ...(config || {}) };
    if (this._root) this._baue();
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._root) this._baue();
    this._pruefeAutoStart();
  }

  getCardSize() {
    return 2;
  }

  getGridOptions() {
    return { columns: 12, rows: "auto", min_columns: 4 };
  }

  connectedCallback() {
    window.addEventListener("pebs-cache-leeren-pruefung", this._beiPruefung);
    window.addEventListener("pebs-cache-leeren-laeuft", this._beiLauf);
    if (this._hass && !this._root) this._baue();
    if (this._root) this._aktualisiereStaende();
    if (this._root && !this._laeuft && ZUSTAND.neu.length) this._zeigeNeuigkeiten(ZUSTAND.neu, false);
    this._pruefeAutoStart();
  }

  disconnectedCallback() {
    window.removeEventListener("pebs-cache-leeren-pruefung", this._beiPruefung);
    window.removeEventListener("pebs-cache-leeren-laeuft", this._beiLauf);
    if (this._countdown) {
      clearTimeout(this._countdown);
      this._countdown = null;
    }
    if (this._abbrechen) this._abbrechen.hidden = true;
    // Beim nächsten Öffnen der Seite wieder prüfen (falls HA die Karte wiederverwendet)
    if (!this._laeuft) this._autoGeprueft = false;
  }

  _istVorschau() {
    if (this.preview === true) return true;
    let n = this;
    for (let i = 0; n && i < 60; i++) {
      const tag = (n.tagName || "").toLowerCase();
      if (tag === "hui-card-preview" || tag === "hui-dialog-edit-card" || tag === "hui-card-picker") return true;
      n = n.parentNode || n.host;
    }
    return false;
  }

  _pruefeAutoStart() {
    if (!this._config || !this._config.auto_start || this._autoGeprueft || !this._hass || !this.isConnected) return;
    this._autoGeprueft = true;
    if (this._istVorschau() || /[?&]edit=1/.test(location.search)) return;
    // Nur starten, wenn die Seite per Antippen geöffnet wurde – nicht, wenn die App direkt auf ihr startet
    let geladenAuf = "";
    try {
      const nav = performance.getEntriesByType("navigation")[0];
      geladenAuf = nav ? new URL(nav.name).pathname : "";
    } catch (err) {
      geladenAuf = "";
    }
    if (!geladenAuf || ersterAbschnitt(geladenAuf) === ersterAbschnitt(location.pathname)) return;
    let zuletzt = 0;
    try {
      zuletzt = Number(sessionStorage.getItem(SPERRE_KEY) || 0);
    } catch (err) {
      zuletzt = 0;
    }
    if (Date.now() - zuletzt < 15000) return;
    this._zeigeCountdown();
  }

  _zeigeCountdown() {
    this._status("Startet gleich …", "");
    this._abbrechen.hidden = false;
    this._countdown = setTimeout(() => {
      this._countdown = null;
      this._abbrechen.hidden = true;
      this._starte(true);
    }, AUTO_VERZOEGERUNG_MS);
  }

  _brichAb() {
    if (this._countdown) clearTimeout(this._countdown);
    this._countdown = null;
    this._abbrechen.hidden = true;
    this._zeigeZuletzt();
  }

  async _starte(auto) {
    if (this._laeuft) return;
    if (this._istVorschau()) {
      this._status("In der Vorschau ohne Funktion.", "");
      return;
    }
    this._laeuft = true;
    try {
      sessionStorage.setItem(SPERRE_KEY, String(Date.now()));
    } catch (err) {
      /* weiter */
    }
    this._status("Suche Kartendateien …", "");
    this._balken.hidden = false;

    // Gemeinsamer Baustein: ⟳ dreht sich, danach ✓ (grün) oder rot mit Grund
    let e = null;
    const ergebnis = await PebsAktualisieren.anbinden(this._root).aktualisieren(this._knopf, async () => {
      e = await leereCache(
        this._hass,
        (fertig, gesamt) => {
          this._status(`Hole Dateien frisch vom Server … ${fertig} / ${gesamt}`, "");
          this._fuellung.style.width = `${gesamt ? Math.round((fertig / gesamt) * 100) : 0}%`;
        },
        ZUSTAND.neu
      );
      return e.fehler && !e.erneuert ? "Keine Datei erreichbar – ist Home Assistant verbunden?" : true;
    });
    if (!e || ergebnis === false || typeof ergebnis === "string") {
      this._laeuft = false;
      this._balken.hidden = true;
      this._status(typeof ergebnis === "string" ? ergebnis : "Cache leeren hat nicht geklappt – bitte noch einmal tippen.", "fehler");
      return;
    }

    try {
      localStorage.setItem(ZULETZT_KEY, JSON.stringify(e));
      sessionStorage.setItem(ERGEBNIS_KEY, JSON.stringify(e));
    } catch (err) {
      /* weiter */
    }
    this._aktualisiereStaende(); // „Zuletzt aktualisiert“ zeigt sofort die neue Zeit
    this._status(`✓ ${ergebnisText(e, false)} – lade neu …`, "ok");

    if (!this.isConnected) {
      // Seite wurde inzwischen verlassen: nicht ungefragt neu laden
      try {
        sessionStorage.removeItem(ERGEBNIS_KEY);
      } catch (err) {
        /* weiter */
      }
      zeigeMeldung(`✓ Cache geleert – wirkt beim nächsten Neuladen (${ergebnisText(e, false)})`);
      this._laeuft = false;
      return;
    }

    setTimeout(() => {
      if (!auto) {
        location.reload();
        return;
      }
      const vorher = NAV.vorher;
      let ziel = null;
      try {
        if (vorher && ersterAbschnitt(new URL(vorher).pathname) !== ersterAbschnitt(location.pathname)) ziel = vorher;
      } catch (err) {
        ziel = null;
      }
      // Zurück zur vorherigen Seite (unbekannt: Startseite) – vollständig neu geladen
      location.replace(ziel || "/");
    }, 700); // das ✓ kurz stehen lassen
  }

  async _jetztPruefen() {
    this._status("Prüfe auf neue Kartenversionen …", "");
    const ergebnis = await PebsAktualisieren.anbinden(this._root).aktualisieren(this._prueftKnopf, async () => {
      // Läuft gerade eine automatische Prüfung, deren Ende abwarten
      for (let i = 0; i < 60 && ZUSTAND.prueftGerade; i++) await new Promise((fertig) => setTimeout(fertig, 250));
      const neu = await pruefe(true);
      if (neu === null) return "Prüfen gerade nicht möglich – bitte gleich noch einmal";
      this._aktualisiereStaende();
      this._zeigeNeuigkeiten(neu, true);
      return true;
    });
    if (typeof ergebnis === "string") this._status(ergebnis, "fehler");
  }

  // Lauf im Hintergrund (automatische Prüfung, „Neu laden“ aus der Meldung): ⟳ am passenden Knopf drehen lassen
  _zeigeLauf(d) {
    if (!d || !this._root) return;
    if (d.art === "pruefen" && !d.manuell && this._prueftKnopf) {
      this._prueftKnopf.setAttribute("data-pebs-ak", d.laeuft ? "laeuft" : "");
    }
    if (d.art === "leeren" && this._knopf && !this._laeuft) {
      this._knopf.setAttribute("data-pebs-ak", d.laeuft ? "laeuft" : "");
    }
  }

  // Zeilen „Zuletzt aktualisiert: …“ unter den Knöpfen (gemeinsamer Baustein pebsStand)
  _aktualisiereStaende() {
    let e = null;
    try {
      e = JSON.parse(localStorage.getItem(ZULETZT_KEY) || "null");
    } catch (err) {
      e = null;
    }
    if (this._standLeeren) this._standLeeren.textContent = pebsStand(e && e.zeit);
    if (this._standPruefen) this._standPruefen.textContent = pebsStand(ZUSTAND.geprueftZeit || null);
  }

  _zeigeNeuigkeiten(neu, auchWennLeer) {
    if (this._laeuft || this._countdown || !this._statusEl) return;
    if (neu && neu.length) {
      this._status(`🔄 Neue Kartenversion: ${namenListe(neu.map(dateiName), 3)} – tippe auf „Jetzt leeren“`, "hinweis");
    } else if (auchWennLeer) {
      this._status("✓ Alles aktuell – keine neuen Kartenversionen.", "ok");
    }
  }

  _status(text, art) {
    if (!this._statusEl) return;
    this._statusEl.textContent = text;
    this._statusEl.className = `status ${art || ""}`;
  }

  _zeigeZuletzt() {
    let e = null;
    try {
      e = JSON.parse(localStorage.getItem(ZULETZT_KEY) || "null");
    } catch (err) {
      e = null;
    }
    this._aktualisiereStaende();
    if (!e) {
      this._status("", "");
      return;
    }
    const dauer = e.dauer >= 1000 ? ` (${(e.dauer / 1000).toLocaleString("de-DE", { maximumFractionDigits: 1 })} s)` : "";
    this._status(`Ergebnis: ${ergebnisText(e)}${dauer}`, "");
  }

  _baue() {
    if (!this._root) this._root = this.attachShadow({ mode: "open" });
    const c = this._config || PebsCacheLeerenCard.getStubConfig();
    const name = String(c.name || "Cache leeren").replace(/[<>&"]/g, "");
    this._root.innerHTML = `
      <style>
        :host { display: block; }
        ha-card { padding: 16px; }
        .kopf { display: flex; align-items: center; gap: 12px; margin-bottom: 14px; }
        .symbol { --mdc-icon-size: 28px; color: var(--primary-color); }
        .name { font-size: 1.15rem; font-weight: 600; color: var(--primary-text-color); }
        .unter { font-size: 0.9rem; color: var(--secondary-text-color); }
        .ecke { margin-left: auto; display: flex; align-items: center; gap: 2px; flex: none; }
        .eck-knopf {
          flex: none; display: flex; align-items: center; justify-content: center; width: 40px; height: 36px; padding: 0;
          background: none; border: 0; border-radius: 8px; color: var(--secondary-text-color); cursor: pointer;
          --mdc-icon-size: 22px; -webkit-tap-highlight-color: transparent;
        }
        .eck-knopf:hover, .eck-knopf:focus-visible { color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 10%, transparent); outline: none; }
        .zahnrad.offen { color: #1976d2; }
        .fragezeichen.offen { color: var(--success-color, #43a047); }
        .bereich {
          --b-grundfl: var(--ha-card-background, var(--card-background-color, #fff));
          --b-farbe: #1976d2; --b-grund: color-mix(in srgb, var(--primary-text-color) 7%, var(--b-grundfl));
          margin: 0 0 14px; border: 2px solid var(--b-farbe); border-radius: 12px; overflow: hidden;
          background: var(--b-grund); color: var(--primary-text-color);
        }
        .bereich.hilfe { --b-farbe: var(--success-color, #43a047); --b-grund: color-mix(in srgb, var(--success-color, #43a047) 9%, var(--b-grundfl)); }
        .zu {
          display: flex; align-items: center; gap: 8px; width: 100%; min-height: 26px; margin: 0; padding: 2px 12px;
          border: 0; border-radius: 0; background: var(--b-farbe); font: inherit; font-size: 13px; font-weight: 600;
          color: #fff; cursor: pointer; text-align: left; -webkit-tap-highlight-color: transparent;
        }
        .zu span { flex: 1; min-width: 0; }
        .zu i { flex: none; font-style: normal; font-weight: 400; font-size: 12px; opacity: .9; }
        .zu b { flex: none; font-size: 13px; padding: 0 6px; }
        .bereich-inhalt { padding: 10px 12px; font-size: 0.92rem; }
        button.knopf {
          width: 100%; display: flex; align-items: center; justify-content: center; gap: 10px;
          padding: 14px 16px; border: none; border-radius: 12px; cursor: pointer;
          font: inherit; font-size: 1.05rem; font-weight: 600;
          background: var(--primary-color); color: var(--text-primary-color, #fff);
          -webkit-tap-highlight-color: transparent;
        }
        .reihe { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
        .reihe-leeren .stand { flex-basis: 100%; }
        .stand { font-size: 0.85rem; color: var(--secondary-text-color); user-select: text; -webkit-user-select: text; }
        .balken { height: 4px; border-radius: 2px; background: var(--divider-color); margin-top: 10px; overflow: hidden; }
        .fuellung { height: 100%; width: 0; background: var(--primary-color); transition: width 0.2s; }
        .status {
          margin-top: 10px; font-size: 0.92rem; color: var(--secondary-text-color);
          user-select: text; -webkit-user-select: text; overflow-wrap: anywhere;
        }
        .status.ok { color: var(--success-color, #43a047); font-weight: 600; }
        .status.fehler { color: var(--error-color, #db4437); font-weight: 600; }
        .status.hinweis { color: var(--warning-color, #ffa600); font-weight: 600; }
        .pruefen-reihe { margin-top: 8px; }
        .pruefen-reihe .pruefen { margin-top: 0; }
        .abbrechen, .pruefen {
          margin-top: 8px; background: none; border: 1px solid var(--divider-color); border-radius: 10px;
          padding: 6px 14px; color: var(--primary-text-color); font: inherit; cursor: pointer;
          display: inline-flex; align-items: center; gap: 6px;
        }
        .pruefen ha-icon { --mdc-icon-size: 18px; }
        .einstellungen label { display: flex; gap: 10px; align-items: flex-start; cursor: pointer; }
        .einstellungen input { margin-top: 2px; width: 18px; height: 18px; accent-color: #1976d2; flex: none; }
        .text { font-size: 0.9rem; line-height: 1.45; color: var(--primary-text-color); user-select: text; -webkit-user-select: text; }
        .text ul { margin: 0; padding-left: 20px; }
        .text li { margin-bottom: 4px; }
        [hidden] { display: none !important; }
      </style>
      <ha-card>
        <div class="kopf">
          <ha-icon class="symbol" icon="mdi:cached"></ha-icon>
          <div>
            <div class="name">${name}</div>
            <div class="unter">Karten auf diesem Gerät frisch laden</div>
          </div>
          <div class="ecke">
            <button class="eck-knopf fragezeichen" type="button" aria-label="Erklärungen" title="Erklärungen" aria-expanded="false" ${c.erklaerung === false ? "hidden" : ""}>
              <ha-icon icon="mdi:help-circle-outline"></ha-icon>
            </button>
            <button class="eck-knopf zahnrad" type="button" aria-label="Einstellungen" title="Einstellungen" aria-expanded="false">
              <ha-icon icon="mdi:cog-outline"></ha-icon>
            </button>
          </div>
        </div>
        <div class="bereich hilfe info" hidden>
          <button class="zu" type="button" data-zu="hilfe"><span>Erklärungen</span><i>Version ${VERSION}</i><b>▴</b></button>
          <div class="bereich-inhalt text">
            <ul>
              <li>Holt alle Dateien deiner Zusatzkarten (Marketplace-Karten, peBs-Karten, Karten aus Integrationen) frisch vom Server, ersetzt damit die alten Kopien im Zwischenspeicher dieses Geräts und lädt die Seite neu.</li>
              <li>Ersetzt den Weg über Einstellungen → Companion App → Problemlösungen → Frontend-Cache zurücksetzen.</li>
              <li>Anmeldung und Einstellungen dieses Geräts bleiben erhalten. Es wirkt nur auf dem Gerät, auf dem du tippst.</li>
              <li>Danach zeigt eine kurze Meldung, wie viele Dateien veraltet waren.</li>
              <li><b>Neu in 1.1.0:</b> Nach einem Neustart von Home Assistant, beim Zurückkehren in die App und alle 5 Minuten schaut die Karte nach, ob es neue Versionen deiner Karten gibt. Dann erscheint unten die Meldung „Neue Kartenversion …“ mit <b>Neu laden</b> – ein Tipp lädt alles frisch. Das läuft auf jeder Dashboard-Seite, auch wenn diese Karte dort nicht zu sehen ist.</li>
              <li>Zahnrad oben rechts: diese Meldungen für dieses Gerät abschalten oder sofort prüfen.</li>
              <li><b>Neu in 1.2.0:</b> „Jetzt leeren“ und „Jetzt prüfen“ arbeiten wie die Aktualisieren-Knöpfe in allen peBs-Karten: Das ⟳ dreht sich, solange sie arbeiten (auch bei Prüfungen im Hintergrund), danach kurz ✓ grün oder rot mit dem Grund. Darunter steht „Zuletzt aktualisiert: TT.MM.JJJJ, HH:MM Uhr“ – beim Leeren der letzte Lauf auf diesem Gerät, beim Prüfen die letzte Prüfung.</li>
              <li>„Keine Datei war veraltet“, aber eine Karte sieht trotzdem alt aus? Dann liegt es nicht am Cache – meist fehlt nach einem Update noch der Neustart von Home Assistant.</li>
              <li>Eintrag „Cache leeren“ in der Seitenleiste: startet nach kurzem „Startet gleich …“ von selbst (mit Abbrechen-Knopf) und springt danach zurück zur vorherigen Seite. Öffnet die App direkt auf dieser Seite, startet er nicht von selbst – dann einfach tippen.</li>
              <li>Hilft es einmal nicht: Der App-Knopf unter Problemlösungen leert zusätzlich alles andere (danach müssen manche Geräte-Einstellungen neu gesetzt werden).</li>
              <li><b>Neu in 1.3.0:</b> Diese Erklärungen stehen hinter dem Fragezeichen oben rechts, links neben dem Zahnrad (grün umrandet). Die Einstellungen hinter dem Zahnrad sind blau umrandet. Beide schließt du mit einem Tipp auf das Symbol oder auf die Zeile ganz oben bzw. ganz unten.</li>
            </ul>
          </div>
          <button class="zu" type="button" data-zu="hilfe"><span>Erklärungen schließen</span><b>▴</b></button>
        </div>
        <div class="bereich einstellungen" hidden>
          <button class="zu" type="button" data-zu="einst"><span>Einstellungen</span><i>Version ${VERSION}</i><b>▴</b></button>
          <div class="bereich-inhalt">
            <label>
            <input type="checkbox" class="hinweis-schalter">
            <span>Bei neuen Kartenversionen „Neu laden“ anbieten (gilt nur für dieses Gerät)</span>
          </label>
          <div class="reihe pruefen-reihe">
            <button class="pruefen" type="button" data-aktion="pruefen" data-pebs-ak="${ZUSTAND.prueftGerade ? "laeuft" : ""}"
              data-pebs-ak-text="Wird geprüft …|Geprüft|Nicht geprüft"><ha-icon icon="mdi:refresh"></ha-icon><span>Jetzt prüfen</span></button>
            <div class="stand stand-pruefen"></div>
          </div>
          </div>
          <button class="zu" type="button" data-zu="einst"><span>Einstellungen schließen</span><b>▴</b></button>
        </div>
        <div class="reihe reihe-leeren">
          <button class="knopf" type="button" data-aktion="leeren" data-pebs-ak="${ZUSTAND.leertGerade ? "laeuft" : ""}"
            data-pebs-ak-text="Wird geleert …|Geleert|Nicht geleert" aria-label="Cache jetzt leeren">
            <ha-icon icon="mdi:refresh"></ha-icon><span class="knopf-text">Jetzt leeren</span>
          </button>
          <div class="stand stand-leeren"></div>
        </div>
        <div class="balken" hidden><div class="fuellung"></div></div>
        <div class="status" aria-live="polite"></div>
        <button class="abbrechen" type="button" hidden>Abbrechen</button>
      </ha-card>`;
    PebsAktualisieren.anbinden(this._root); // animierter Aktualisieren-Knopf
    const $ = (s) => this._root.querySelector(s);
    this._karte = $("ha-card");
    this._knopf = $("button.knopf");
    this._standLeeren = $(".stand-leeren");
    this._standPruefen = $(".stand-pruefen");
    this._statusEl = $(".status");
    this._balken = $(".balken");
    this._fuellung = $(".fuellung");
    this._abbrechen = $("button.abbrechen");
    this._einstellungen = $(".einstellungen");
    this._zahnrad = $("button.zahnrad");
    this._fragezeichen = $("button.fragezeichen");
    this._hilfe = $(".bereich.hilfe");
    this._kopf = $(".kopf");
    this._schalter = $(".hinweis-schalter");
    this._prueftKnopf = $("button.pruefen");

    this._knopf.addEventListener("click", () => {
      // Tipp während „Startet gleich …“: sofort starten, Rücksprung bleibt erhalten
      const auto = !!this._countdown;
      if (this._countdown) {
        clearTimeout(this._countdown);
        this._countdown = null;
        this._abbrechen.hidden = true;
      }
      this._starte(auto);
    });
    this._abbrechen.addEventListener("click", () => this._brichAb());
    // Fragezeichen (Erklärungen, grün) und Zahnrad (Einstellungen, blau): Symbol öffnet und schließt,
    // dazu je eine Zeile oben und unten zum Schließen
    const klappe = (bereich, knopf, offen) => {
      bereich.hidden = !offen;
      knopf.classList.toggle("offen", offen);
      knopf.setAttribute("aria-expanded", String(offen));
    };
    this._zahnrad.addEventListener("click", () => klappe(this._einstellungen, this._zahnrad, this._einstellungen.hidden));
    this._fragezeichen.addEventListener("click", () => klappe(this._hilfe, this._fragezeichen, this._hilfe.hidden));
    this._root.querySelectorAll("button.zu").forEach((z) =>
      z.addEventListener("click", () => {
        if (z.dataset.zu === "hilfe") klappe(this._hilfe, this._fragezeichen, false);
        else klappe(this._einstellungen, this._zahnrad, false);
        this._kopf.scrollIntoView({ block: "nearest" });
      }));
    this._schalter.checked = hinweisAn();
    this._schalter.addEventListener("change", () => {
      try {
        if (this._schalter.checked) localStorage.removeItem(HINWEIS_KEY);
        else localStorage.setItem(HINWEIS_KEY, "aus");
      } catch (err) {
        /* weiter */
      }
      this._status(this._schalter.checked ? "Meldungen bei neuen Kartenversionen: an" : "Meldungen bei neuen Kartenversionen: aus (dieses Gerät)", "");
    });
    this._prueftKnopf.addEventListener("click", () => this._jetztPruefen());
    this._zeigeZuletzt();
    if (ZUSTAND.neu.length) this._zeigeNeuigkeiten(ZUSTAND.neu, false);
  }
}

if (!customElements.get(TAG)) customElements.define(TAG, PebsCacheLeerenCard);

window.customCards = window.customCards || [];
if (!window.customCards.some((k) => k.type === TAG)) {
  window.customCards.push({
    type: TAG,
    name: "peBs Cache leeren",
    description: "Ein Tipp: holt alle Karten-Dateien frisch vom Server und lädt neu – meldet sich selbst, wenn es neue Kartenversionen gibt.",
    preview: true,
  });
}
