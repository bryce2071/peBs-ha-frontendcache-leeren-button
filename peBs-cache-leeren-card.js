/*
 * peBs Cache leeren – Dashboard-Karte für Home Assistant
 * Version 1.1.0
 *
 * Holt alle Dateien der Zusatzkarten (Dashboard-Ressourcen, Karten aus
 * Integrationen, eigene Seiten) frisch vom Server, ersetzt damit die alten
 * Kopien im Zwischenspeicher dieses Geräts und lädt die Seite neu.
 * Ersetzt: Einstellungen → Companion App → Problemlösungen → Frontend-Cache zurücksetzen.
 *
 * Neu in 1.1.0: erkennt nach einem Neustart von Home Assistant, beim Zurückkehren
 * in die App und alle 5 Minuten, dass es neue Kartenversionen gibt, und bietet
 * „Neu laden“ an (pro Gerät abschaltbar).
 */
const VERSION = "1.1.0";
const TAG = "pebs-cache-leeren-card";

const ERGEBNIS_KEY = "pebs-cache-leeren:ergebnis"; // sessionStorage: Meldung nach dem Neuladen
const SPERRE_KEY = "pebs-cache-leeren:letzter-start"; // sessionStorage: Schutz vor Schleifen
const ZULETZT_KEY = "pebs-cache-leeren:zuletzt"; // localStorage: letzter Lauf auf diesem Gerät
const HINWEIS_KEY = "pebs-cache-leeren:hinweis"; // localStorage: "aus" = keine Hinweise auf diesem Gerät
const GEMELDET_KEY = "pebs-cache-leeren:gemeldet"; // sessionStorage: schon gemeldete neue Versionen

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
  return e;
}

/* ---------- Neue Kartenversionen erkennen ---------- */
const ZUSTAND = { neu: [], letztePruefung: 0, prueftGerade: false };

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
  try {
    const neu = await sucheNeueVersionen(hass);
    ZUSTAND.neu = neu;
    window.dispatchEvent(new CustomEvent("pebs-cache-leeren-pruefung", { detail: { neu } }));
    if (neu.length && !manuell && hinweisAn()) meldeNeueVersionen(neu);
    return neu;
  } catch (e) {
    return null;
  } finally {
    ZUSTAND.prueftGerade = false;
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
          erklaerung: "Erklärung (zugeklappt) anzeigen",
        })[s.name],
    };
  }

  constructor() {
    super();
    this._beiPruefung = (ev) => this._zeigeNeuigkeiten(ev.detail && ev.detail.neu, false);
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
    if (this._hass && !this._root) this._baue();
    if (this._root && !this._laeuft && ZUSTAND.neu.length) this._zeigeNeuigkeiten(ZUSTAND.neu, false);
    this._pruefeAutoStart();
  }

  disconnectedCallback() {
    window.removeEventListener("pebs-cache-leeren-pruefung", this._beiPruefung);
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
    this._knopf.disabled = true;
    this._karte.classList.add("laeuft");
    this._knopfText.textContent = "Wird geleert …";
    this._status("Suche Kartendateien …", "");
    this._balken.hidden = false;

    let e;
    try {
      e = await leereCache(
        this._hass,
        (fertig, gesamt) => {
          this._status(`Hole Dateien frisch vom Server … ${fertig} / ${gesamt}`, "");
          this._fuellung.style.width = `${gesamt ? Math.round((fertig / gesamt) * 100) : 0}%`;
        },
        ZUSTAND.neu
      );
    } catch (err) {
      this._laeuft = false;
      this._knopf.disabled = false;
      this._karte.classList.remove("laeuft");
      this._knopfText.textContent = "Jetzt leeren";
      this._balken.hidden = true;
      this._status(`Fehler: ${err && err.message ? err.message : err}`, "fehler");
      return;
    }

    try {
      localStorage.setItem(ZULETZT_KEY, JSON.stringify(e));
      sessionStorage.setItem(ERGEBNIS_KEY, JSON.stringify(e));
    } catch (err) {
      /* weiter */
    }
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
    }, 400);
  }

  async _jetztPruefen() {
    if (this._prueftKnopf.disabled) return;
    this._prueftKnopf.disabled = true;
    this._prueftKnopf.classList.add("dreht");
    this._status("Prüfe auf neue Kartenversionen …", "");
    const neu = await pruefe(true);
    this._prueftKnopf.disabled = false;
    this._prueftKnopf.classList.remove("dreht");
    if (neu === null) this._status("Prüfen gerade nicht möglich – bitte gleich noch einmal.", "fehler");
    else this._zeigeNeuigkeiten(neu, true);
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
    if (!e) {
      this._status("Auf diesem Gerät noch nicht benutzt.", "");
      return;
    }
    const d = new Date(e.zeit);
    const wann = d.toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    const dauer = e.dauer >= 1000 ? ` (${(e.dauer / 1000).toLocaleString("de-DE", { maximumFractionDigits: 1 })} s)` : "";
    this._status(`Zuletzt ${wann}: ${ergebnisText(e)}${dauer}`, "");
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
        .zahnrad {
          margin-left: auto; background: none; border: none; padding: 6px; border-radius: 50%;
          color: var(--secondary-text-color); cursor: pointer; line-height: 0;
        }
        .zahnrad.offen { color: var(--primary-color); }
        button.knopf {
          width: 100%; display: flex; align-items: center; justify-content: center; gap: 10px;
          padding: 14px 16px; border: none; border-radius: 12px; cursor: pointer;
          font: inherit; font-size: 1.05rem; font-weight: 600;
          background: var(--primary-color); color: var(--text-primary-color, #fff);
          -webkit-tap-highlight-color: transparent; transition: filter 0.15s, transform 0.1s;
        }
        button.knopf:active { transform: scale(0.98); }
        button.knopf:disabled { cursor: default; filter: saturate(0.6) brightness(0.95); }
        .laeuft button.knopf ha-icon, .dreht ha-icon { animation: dreh 0.9s linear infinite; }
        @keyframes dreh { to { transform: rotate(360deg); } }
        .balken { height: 4px; border-radius: 2px; background: var(--divider-color); margin-top: 10px; overflow: hidden; }
        .fuellung { height: 100%; width: 0; background: var(--primary-color); transition: width 0.2s; }
        .status {
          margin-top: 10px; font-size: 0.92rem; color: var(--secondary-text-color);
          user-select: text; -webkit-user-select: text; overflow-wrap: anywhere;
        }
        .status.ok { color: var(--success-color, #43a047); font-weight: 600; }
        .status.fehler { color: var(--error-color, #db4437); font-weight: 600; }
        .status.hinweis { color: var(--warning-color, #ffa600); font-weight: 600; }
        .abbrechen, .pruefen {
          margin-top: 8px; background: none; border: 1px solid var(--divider-color); border-radius: 10px;
          padding: 6px 14px; color: var(--primary-text-color); font: inherit; cursor: pointer;
          display: inline-flex; align-items: center; gap: 6px;
        }
        .pruefen ha-icon { --mdc-icon-size: 18px; }
        .einstellungen {
          margin-top: 12px; padding: 10px 12px; border: 1px solid var(--divider-color); border-radius: 12px;
          font-size: 0.92rem; color: var(--primary-text-color);
        }
        .einstellungen label { display: flex; gap: 10px; align-items: flex-start; cursor: pointer; }
        .einstellungen input { margin-top: 2px; width: 18px; height: 18px; accent-color: var(--primary-color); flex: none; }
        details.info { margin-top: 14px; border-top: 1px solid var(--divider-color); padding-top: 10px; }
        details.info summary { cursor: pointer; color: var(--secondary-text-color); font-size: 0.92rem; list-style: none; }
        details.info summary::-webkit-details-marker { display: none; }
        details.info summary::after { content: " ▸"; }
        details.info[open] summary::after { content: " ▾"; }
        .text { font-size: 0.9rem; line-height: 1.45; color: var(--primary-text-color); user-select: text; -webkit-user-select: text; }
        .text ul { margin: 8px 0 0; padding-left: 20px; }
        .text li { margin-bottom: 4px; }
        .version { margin-top: 8px; font-size: 0.8rem; color: var(--secondary-text-color); }
        [hidden] { display: none !important; }
      </style>
      <ha-card>
        <div class="kopf">
          <ha-icon class="symbol" icon="mdi:cached"></ha-icon>
          <div>
            <div class="name">${name}</div>
            <div class="unter">Karten auf diesem Gerät frisch laden</div>
          </div>
          <button class="zahnrad" type="button" aria-label="Einstellungen" title="Einstellungen">
            <ha-icon icon="mdi:cog"></ha-icon>
          </button>
        </div>
        <button class="knopf" type="button" aria-label="Cache jetzt leeren">
          <ha-icon icon="mdi:refresh"></ha-icon><span class="knopf-text">Jetzt leeren</span>
        </button>
        <div class="balken" hidden><div class="fuellung"></div></div>
        <div class="status" aria-live="polite"></div>
        <button class="abbrechen" type="button" hidden>Abbrechen</button>
        <div class="einstellungen" hidden>
          <label>
            <input type="checkbox" class="hinweis-schalter">
            <span>Bei neuen Kartenversionen „Neu laden“ anbieten (gilt nur für dieses Gerät)</span>
          </label>
          <button class="pruefen" type="button"><ha-icon icon="mdi:refresh"></ha-icon><span>Jetzt prüfen</span></button>
        </div>
        <details class="info" ${c.erklaerung === false ? "hidden" : ""}>
          <summary>ℹ️ Was macht dieser Knopf?</summary>
          <div class="text">
            <ul>
              <li>Holt alle Dateien deiner Zusatzkarten (Marketplace-Karten, peBs-Karten, Karten aus Integrationen) frisch vom Server, ersetzt damit die alten Kopien im Zwischenspeicher dieses Geräts und lädt die Seite neu.</li>
              <li>Ersetzt den Weg über Einstellungen → Companion App → Problemlösungen → Frontend-Cache zurücksetzen.</li>
              <li>Anmeldung und Einstellungen dieses Geräts bleiben erhalten. Es wirkt nur auf dem Gerät, auf dem du tippst.</li>
              <li>Danach zeigt eine kurze Meldung, wie viele Dateien veraltet waren.</li>
              <li><b>Neu in 1.1.0:</b> Nach einem Neustart von Home Assistant, beim Zurückkehren in die App und alle 5 Minuten schaut die Karte nach, ob es neue Versionen deiner Karten gibt. Dann erscheint unten die Meldung „Neue Kartenversion …“ mit <b>Neu laden</b> – ein Tipp lädt alles frisch. Das läuft auf jeder Dashboard-Seite, auch wenn diese Karte dort nicht zu sehen ist.</li>
              <li>Zahnrad oben rechts: diese Meldungen für dieses Gerät abschalten oder sofort prüfen.</li>
              <li>„Keine Datei war veraltet“, aber eine Karte sieht trotzdem alt aus? Dann liegt es nicht am Cache – meist fehlt nach einem Update noch der Neustart von Home Assistant.</li>
              <li>Eintrag „Cache leeren“ in der Seitenleiste: startet nach kurzem „Startet gleich …“ von selbst (mit Abbrechen-Knopf) und springt danach zurück zur vorherigen Seite. Öffnet die App direkt auf dieser Seite, startet er nicht von selbst – dann einfach tippen.</li>
              <li>Hilft es einmal nicht: Der App-Knopf unter Problemlösungen leert zusätzlich alles andere (danach müssen manche Geräte-Einstellungen neu gesetzt werden).</li>
            </ul>
            <div class="version">peBs Cache leeren · Version ${VERSION}</div>
          </div>
        </details>
      </ha-card>`;
    const $ = (s) => this._root.querySelector(s);
    this._karte = $("ha-card");
    this._knopf = $("button.knopf");
    this._knopfText = $(".knopf-text");
    this._statusEl = $(".status");
    this._balken = $(".balken");
    this._fuellung = $(".fuellung");
    this._abbrechen = $("button.abbrechen");
    this._einstellungen = $(".einstellungen");
    this._zahnrad = $("button.zahnrad");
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
    this._zahnrad.addEventListener("click", () => {
      this._einstellungen.hidden = !this._einstellungen.hidden;
      this._zahnrad.classList.toggle("offen", !this._einstellungen.hidden);
    });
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
