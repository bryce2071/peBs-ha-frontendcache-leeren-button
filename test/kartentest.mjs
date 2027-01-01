import { createRequire } from "module";
const require = createRequire(process.env.PLAYWRIGHT_BASIS || import.meta.url); // z. B. PLAYWRIGHT_BASIS=/pfad/zu/node_modules/
const { chromium } = require("playwright");

const STAND = /^Zuletzt aktualisiert: \d{2}\.\d{2}\.\d{4}, \d{2}:\d{2} Uhr$/;

const lauf = async (port, mitSW) => {
  const B = `http://127.0.0.1:${port}`;
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PFAD || undefined, headless: true });
  const page = await (await browser.newContext()).newPage();
  const fehler = [];
  const pruefungen = [];
  const pruefe = (name, ok) => pruefungen.push(`${ok ? "✓" : "✗"} ${name}`);
  page.on("pageerror", (e) => fehler.push(e.message));
  const setze = (q) => fetch(`${B}/set?${q}`);
  const bereit = () => page.waitForFunction(() => window.READY && window.MOD && window.DEP && window.EXTRA, null, { timeout: 15000 });
  const versionen = () => page.evaluate(() => `MOD=${window.MOD} DEP=${window.DEP} EXTRA=${window.EXTRA}`);
  const text = (sel) => page.evaluate((s) => document.querySelector("pebs-cache-leeren-card")?.shadowRoot.querySelector(s)?.textContent.trim(), sel);
  const status = () => text(".status");
  const klick = (sel) => page.evaluate((s) => document.querySelector("pebs-cache-leeren-card").shadowRoot.querySelector(s).click(), sel);
  const meldungen = () => page.evaluate(() => window.TOASTS.map((t) => t.message + (t.action ? ` [Knopf: ${t.action.text}]` : "")).join(" | ") || "–");
  const pfad = () => new URL(page.url()).pathname;
  // Zustände eines Knopfs mitschreiben (übersteht das Neuladen, weil im sessionStorage)
  const beobachte = (sel, name, attr) =>
    page.evaluate(
      ([s, n, a]) => {
        const k = document.querySelector("pebs-cache-leeren-card").shadowRoot.querySelector(s);
        const log = [];
        const merke = () => {
          const w = a === "class" ? [...k.classList].filter((x) => x.startsWith("pebs-ak-")).join(" ") : k.getAttribute(a) || "";
          if (log[log.length - 1] !== w) {
            log.push(w);
            sessionStorage.setItem(n, JSON.stringify(log));
          }
        };
        new MutationObserver(merke).observe(k, { attributes: true, attributeFilter: [a] });
      },
      [sel, name, attr]
    );
  const gelesen = (name) => page.evaluate((n) => JSON.parse(sessionStorage.getItem(n) || "[]"), name);
  console.log(`\n=== ${mitSW ? "[mit Service Worker / HTTPS-Fall]" : "[ohne Service Worker / http im Heimnetz]"} ===`);

  await page.goto(B + "/lovelace/0");
  await bereit();
  if (mitSW) {
    await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 10000 }).catch(() => {});
    await page.reload();
    await bereit();
    console.log("SW steuert Seite:", await page.evaluate(() => !!navigator.serviceWorker.controller));
  }
  await page.evaluate(async () => { await fetch("/panel.js"); });

  // --- Cache leeren über den Seitenleisten-Eintrag ---
  await setze("v=2");
  await page.reload();
  await bereit();
  console.log("1. Server v2, normales Neuladen:  ", await versionen(), "(veraltet = Problem)");
  await page.evaluate(() => navigate("/cache-leeren", false));
  await page.waitForTimeout(300);
  console.log("2. Seitenleiste getippt, Status:  ", await status());
  await beobachte("button.knopf", "knopfLeeren", "class");
  await page.waitForURL("**/lovelace/0", { timeout: 20000 });
  await bereit();
  await page.waitForFunction(() => window.TOASTS.length > 0, null, { timeout: 6000 }).catch(() => {});
  const zustaendeLeeren = await gelesen("knopfLeeren");
  console.log("3. Zurück auf", pfad(), "→", await versionen(), "| Meldung:", await meldungen());
  console.log("   Knopf „Jetzt leeren“ zeigte:   ", zustaendeLeeren.join(" → "));
  pruefe("⟳ dreht beim Leeren, danach ✓", zustaendeLeeren[0] === "pebs-ak-laeuft" && zustaendeLeeren.includes("pebs-ak-ok"));

  // --- App startet direkt auf der Cache-Seite: kein Auto-Start, Zeile „Zuletzt aktualisiert“ ---
  await page.goto(B + "/cache-leeren/start");
  await bereit();
  await page.waitForTimeout(2500);
  const standLeeren1 = await text(".stand-leeren");
  console.log("4. App startet auf Cache-Seite:   ", pfad(), "| Status:", await status());
  console.log("   Unter „Jetzt leeren“:          ", standLeeren1);
  pruefe("kein Auto-Start beim direkten Öffnen", pfad() === "/cache-leeren/start");
  pruefe("„Zuletzt aktualisiert“ im festen Format", STAND.test(standLeeren1 || ""));

  // --- Prüfung im Hintergrund: ⟳ an „Jetzt prüfen“ dreht, Zeit kommt danach ---
  console.log("   Unter „Jetzt prüfen“ vorher:   ", await text(".stand-pruefen"));
  await beobachte("button.pruefen", "pruefenHintergrund", "data-pebs-ak");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForTimeout(4500);
  const hintergrund = await gelesen("pruefenHintergrund");
  const standPruefen1 = await text(".stand-pruefen");
  console.log("5. Prüfung im Hintergrund:        ", `data-pebs-ak: ${hintergrund.map((w) => w || "(leer)").join(" → ")}`, "|", standPruefen1);
  pruefe("⟳ dreht bei Prüfung im Hintergrund", hintergrund.includes("laeuft") && hintergrund[hintergrund.length - 1] === "");
  pruefe("Zeit der Prüfung steht danach da", STAND.test(standPruefen1 || ""));
  console.log("   Prüfung ohne Änderung:         ", JSON.stringify(await page.evaluate(() => window.pebsCacheLeeren.pruefe())), "(leer = keine Fehlmeldung)");
  pruefe("keine Meldung ohne Änderung", (await page.evaluate(() => window.TOASTS.filter((t) => t.action).length)) === 0);

  // --- Knopf „Jetzt leeren“ von Hand ---
  await setze("v=3");
  await Promise.all([page.waitForNavigation({ timeout: 20000 }), klick("button.knopf")]);
  await bereit();
  await page.waitForFunction(() => window.TOASTS.length > 0, null, { timeout: 6000 }).catch(() => {});
  await page.waitForTimeout(300);
  const standLeeren2 = await text(".stand-leeren");
  console.log("6. Knopf getippt:                 ", pfad(), "→", await versionen(), "| Meldung:", await meldungen());
  console.log("   Status / Zeile:                ", await status(), "|", standLeeren2);
  pruefe("nach dem Leeren die neue Zeit", STAND.test(standLeeren2 || "") && (await versionen()) === "MOD=3 DEP=3 EXTRA=3");

  // --- Abbrechen während „Startet gleich …“ ---
  await page.goto(B + "/lovelace/0");
  await bereit();
  await setze("v=4");
  await page.evaluate(() => navigate("/cache-leeren", false));
  await page.waitForTimeout(300);
  await klick("button.abbrechen");
  await page.waitForTimeout(2500);
  console.log("7. Abbrechen:                     ", pfad(), "→", await versionen(), "(bleibt, kein Lauf)");
  pruefe("Abbrechen verhindert den Lauf", pfad() === "/cache-leeren/start" && (await versionen()) === "MOD=3 DEP=3 EXTRA=3");

  // --- Integrations-Update + HA-Neustart ---
  await page.goto(B + "/lovelace/0");
  await bereit();
  await setze("ext=2&v=5");
  await page.evaluate(() => window.HASS.connection.dispatchEvent(new Event("ready")));
  const t0 = Date.now();
  await page.waitForFunction(() => window.TOASTS.some((t) => t.action), null, { timeout: 15000 }).catch(() => {});
  console.log(`8. Neustart erkannt nach ${((Date.now() - t0) / 1000).toFixed(1)} s:`, await meldungen());
  await Promise.all([
    page.waitForNavigation({ timeout: 25000 }),
    page.evaluate(() => { window.TOASTS.find((t) => t.action).action.action(); }),
  ]);
  await bereit();
  await page.waitForFunction(() => window.TOASTS.length > 0, null, { timeout: 6000 }).catch(() => {});
  console.log("9. Nach „Neu laden“:              ", await versionen(), "| Meldung:", await meldungen());
  pruefe("Neustart erkannt und neu geladen", (await versionen()) === "MOD=5 DEP=5 EXTRA=5");

  // --- Marketplace-Update ohne Neustart ---
  await setze("res=2&v=6");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForFunction(() => window.TOASTS.some((t) => t.action), null, { timeout: 10000 }).catch(() => {});
  console.log("10. Marketplace-Update erkannt:   ", await meldungen());
  await Promise.all([
    page.waitForNavigation({ timeout: 25000 }),
    page.evaluate(() => { window.TOASTS.find((t) => t.action).action.action(); }),
  ]);
  await bereit();
  console.log("11. Nach „Neu laden“:             ", await versionen());
  pruefe("Marketplace-Update erkannt und neu geladen", (await versionen()) === "MOD=6 DEP=6 EXTRA=6");

  if (!mitSW) {
    // --- Zahnrad: „Jetzt prüfen“ mit ⟳ und ✓, Abschalten pro Gerät ---
    await page.goto(B + "/cache-leeren/start");
    await bereit();
    await page.waitForTimeout(500);
    // --- Fragezeichen und Zahnrad: öffnen, schließen über Symbol und über die Zeilen oben/unten ---
    const versteckt = (sel) => page.evaluate((s) => document.querySelector("pebs-cache-leeren-card").shadowRoot.querySelector(s).hidden, sel);
    const reihenfolge = await page.evaluate(() => [...document.querySelector("pebs-cache-leeren-card").shadowRoot.querySelectorAll(".ecke button")].map((b) => b.classList[1]).join(","));
    pruefe("Fragezeichen steht links neben dem Zahnrad", reihenfolge === "fragezeichen,zahnrad");
    pruefe("Erklärungen und Einstellungen anfangs zu", (await versteckt(".bereich.hilfe")) && (await versteckt(".bereich.einstellungen")));
    await klick("button.fragezeichen");
    pruefe("Fragezeichen öffnet die Erklärungen mit Versionsnummer", !(await versteckt(".bereich.hilfe")) && /^Version \d+\.\d+\.\d+$/.test(await text(".bereich.hilfe .zu i")));
    await klick(".bereich.hilfe .zu:last-of-type");
    pruefe("Zeile unten schließt die Erklärungen", await versteckt(".bereich.hilfe"));
    await klick("button.fragezeichen");
    await klick("button.fragezeichen");
    pruefe("Zweiter Tipp aufs Fragezeichen schließt", await versteckt(".bereich.hilfe"));
    await klick("button.zahnrad");
    await klick(".bereich.einstellungen .zu");
    pruefe("Zeile oben schließt die Einstellungen", await versteckt(".bereich.einstellungen"));
    await klick("button.zahnrad");
    await beobachte("button.pruefen", "pruefenKnopf", "class");
    await setze("ext=3&v=7");
    await klick("button.pruefen");
    await page.waitForTimeout(3800);
    const zustaendePruefen = await gelesen("pruefenKnopf");
    console.log("12. „Jetzt prüfen“:               ", zustaendePruefen.join(" → "), "|", await status(), "|", await text(".stand-pruefen"));
    pruefe("„Jetzt prüfen“: ⟳, dann ✓, dann wieder normal", zustaendePruefen.join(",") === "pebs-ak-laeuft,pebs-ak-ok,");
    await klick(".hinweis-schalter");
    console.log("13. Schalter aus:                 ", await page.evaluate(() => localStorage.getItem("pebs-cache-leeren:hinweis")), "|", await status());
    await setze("ext=4&v=8");
    await page.evaluate(() => window.HASS.connection.dispatchEvent(new Event("ready")));
    await page.waitForTimeout(12000);
    const knopfMeldungen = await page.evaluate(() => window.TOASTS.filter((t) => t.action).length);
    console.log("14. Abgeschaltet, Neustart:       ", "Meldungen mit Knopf:", knopfMeldungen);
    pruefe("abgeschaltet: keine Meldung", knopfMeldungen === 0);
    await klick(".hinweis-schalter");
    console.log("15. Wieder eingeschaltet:         ", (await page.evaluate(() => localStorage.getItem("pebs-cache-leeren:hinweis"))) === null ? "ja" : "nein");
  }
  console.log("   Prüfungen:");
  pruefungen.forEach((p) => console.log("     " + p));
  console.log("   Seitenfehler:                  ", fehler.length ? fehler.join(" | ") : "keine");
  await browser.close();
  return pruefungen.every((p) => p.startsWith("✓")) && !fehler.length;
};

const a = await lauf(8781, false);
const b = await lauf(8782, true);
console.log(`\nGESAMT: ${a && b ? "alles bestanden" : "FEHLER"}`);
process.exit(a && b ? 0 : 1);
