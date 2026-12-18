import { createRequire } from "module";
const require = createRequire(process.env.PLAYWRIGHT_BASIS || import.meta.url); // z. B. PLAYWRIGHT_BASIS=/pfad/zu/node_modules/
const { chromium } = require("playwright");

const lauf = async (port, mitSW) => {
  const B = `http://127.0.0.1:${port}`;
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PFAD || undefined, headless: true });
  const page = await (await browser.newContext()).newPage();
  const fehler = [];
  page.on("pageerror", (e) => fehler.push(e.message));
  const setze = (q) => fetch(`${B}/set?${q}`);
  const bereit = () => page.waitForFunction(() => window.READY && window.MOD && window.DEP && window.EXTRA, null, { timeout: 15000 });
  const versionen = () => page.evaluate(() => `MOD=${window.MOD} DEP=${window.DEP} EXTRA=${window.EXTRA}`);
  const karte = (sel) => page.evaluate((s) => document.querySelector("pebs-cache-leeren-card")?.shadowRoot.querySelector(s), sel);
  const status = () => page.evaluate(() => document.querySelector("pebs-cache-leeren-card")?.shadowRoot.querySelector(".status").textContent);
  const klick = (sel) => page.evaluate((s) => document.querySelector("pebs-cache-leeren-card").shadowRoot.querySelector(s).click(), sel);
  const meldungen = () => page.evaluate(() => window.TOASTS.map((t) => t.message + (t.action ? ` [Knopf: ${t.action.text}]` : "")).join(" | ") || "–");
  const pfad = () => new URL(page.url()).pathname;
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

  // --- bisherige Abläufe ---
  await setze("v=2");
  await page.reload();
  await bereit();
  console.log("1. Server v2, normales Neuladen:  ", await versionen(), "(veraltet = Problem)");
  await page.evaluate(() => navigate("/cache-leeren", false));
  await page.waitForTimeout(300);
  console.log("2. Seitenleiste getippt, Status:  ", await status());
  await page.waitForURL("**/lovelace/0", { timeout: 20000 });
  await bereit();
  await page.waitForFunction(() => window.TOASTS.length > 0, null, { timeout: 6000 }).catch(() => {});
  console.log("3. Zurück auf", pfad(), "→", await versionen(), "| Meldung:", await meldungen());
  await page.goto(B + "/cache-leeren/start");
  await bereit();
  await page.waitForTimeout(2500);
  console.log("4. App startet auf Cache-Seite:   ", pfad(), "| Status:", await status());

  // --- neu: Erkennung ---
  console.log("5. Prüfung ohne Änderung:         ", JSON.stringify(await page.evaluate(() => window.pebsCacheLeeren.pruefe())), "(leer = keine Fehlmeldung)");

  // Integrations-Update + HA-Neustart (Startseite enthält neue import("…?v=2"))
  await page.goto(B + "/lovelace/0");
  await bereit();
  await setze("ext=2&v=5");
  await page.evaluate(() => window.HASS.connection.dispatchEvent(new Event("ready")));
  const t0 = Date.now();
  await page.waitForFunction(() => window.TOASTS.some((t) => t.action), null, { timeout: 15000 }).catch(() => {});
  console.log(`6. Neustart erkannt nach ${((Date.now() - t0) / 1000).toFixed(1)} s:`, await meldungen());
  await Promise.all([
    page.waitForNavigation({ timeout: 25000 }),
    page.evaluate(() => { window.TOASTS.find((t) => t.action).action.action(); }),
  ]);
  await bereit();
  await page.waitForFunction(() => window.TOASTS.length > 0, null, { timeout: 6000 }).catch(() => {});
  console.log("7. Nach „Neu laden“:              ", await versionen(), "| Meldung:", await meldungen());
  console.log("   Prüfung danach:                ", JSON.stringify(await page.evaluate(() => window.pebsCacheLeeren.pruefe())));

  // Marketplace-Update ohne Neustart (Ressourcen-URL ändert sich), erkannt beim Zurückkehren in die App
  await setze("res=2&v=6");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForFunction(() => window.TOASTS.some((t) => t.action), null, { timeout: 10000 }).catch(() => {});
  console.log("8. Marketplace-Update erkannt:    ", await meldungen());
  await Promise.all([
    page.waitForNavigation({ timeout: 25000 }),
    page.evaluate(() => { window.TOASTS.find((t) => t.action).action.action(); }),
  ]);
  await bereit();
  console.log("9. Nach „Neu laden“:              ", await versionen(), "| geladen:", await page.evaluate(() => [...document.querySelectorAll("script[src]")].map((s) => new URL(s.src).pathname + new URL(s.src).search).filter((u) => u.startsWith("/mod")).join(",")));

  if (!mitSW) {
    // Abschalten pro Gerät über das Zahnrad, dann darf keine Meldung kommen; „Jetzt prüfen“ geht trotzdem
    await page.goto(B + "/cache-leeren/start");
    await bereit();
    await page.waitForTimeout(500);
    await klick("button.zahnrad");
    const vorher = await page.evaluate(() => document.querySelector("pebs-cache-leeren-card").shadowRoot.querySelector(".hinweis-schalter").checked);
    await klick(".hinweis-schalter");
    console.log("10. Zahnrad → Schalter:           ", `vorher an=${vorher}`, "| gespeichert:", await page.evaluate(() => localStorage.getItem("pebs-cache-leeren:hinweis")), "| Status:", await status());
    await setze("ext=3&v=7");
    await page.evaluate(() => window.HASS.connection.dispatchEvent(new Event("ready")));
    await page.waitForTimeout(12000);
    console.log("11. Abgeschaltet, Neustart:       ", "Meldungen mit Knopf:", await page.evaluate(() => window.TOASTS.filter((t) => t.action).length));
    await klick("button.pruefen");
    await page.waitForFunction(() => /Neue Kartenversion|aktuell/.test(document.querySelector("pebs-cache-leeren-card").shadowRoot.querySelector(".status").textContent), null, { timeout: 10000 });
    console.log("12. „Jetzt prüfen“:               ", await status());
    await klick(".hinweis-schalter");
    console.log("13. Wieder eingeschaltet:         ", await page.evaluate(() => localStorage.getItem("pebs-cache-leeren:hinweis")) === null ? "ja" : "nein");
  }
  console.log("   Seitenfehler:                  ", fehler.length ? fehler.join(" | ") : "keine");
  await browser.close();
};

await lauf(8781, false);
await lauf(8782, true);
