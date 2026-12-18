"""Nachgebaute HA-Seite (Version 2): Ressourcenliste per WS, Integrations-Module per import() in der Startseite."""
import http.server, socketserver, sys, time, email.utils, pathlib, json
from urllib.parse import urlparse, parse_qs

PORT = int(sys.argv[1])
SW = sys.argv[2] == "sw"
KARTE = pathlib.Path(__file__).resolve().parent.parent / "peBs-cache-leeren-card.js"
STATE = {"v": 1, "ext": 1, "res": 1, "mtime": time.time()}

SEITE = """<!doctype html><html><head><meta charset="utf-8">
<script>
  import("/extra.js?v=%EXT%");
</script>
</head><body>
<home-assistant></home-assistant>
<div id="view"></div>
<script>
  window.TOASTS = [];
  customElements.define("home-assistant", class extends HTMLElement {
    connectedCallback() { this.addEventListener("hass-notification", (ev) => window.TOASTS.push(ev.detail)); }
  });
  if (%SW%) navigator.serviceWorker.register("/sw.js");
  const hass = {
    callWS: async (m) => m.type === "lovelace/resources" ? (await fetch("/resources.json", { cache: "no-store" })).json() : null,
    connection: new EventTarget(),
    panels: { p: { config: { _panel_custom: { module_url: "/panel.js" } } } },
  };
  document.querySelector("home-assistant").hass = hass;
  window.HASS = hass;
  const load = (src) => new Promise((res) => { const s = document.createElement("script"); s.type = "module"; s.src = src; s.crossOrigin = "use-credentials"; s.onload = res; s.onerror = res; document.head.appendChild(s); });
  window.navigate = (path, replace) => {
    history[replace ? "replaceState" : "pushState"](null, "", path);
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace } }));
    render();
  };
  function render() {
    const v = document.getElementById("view"); v.innerHTML = "";
    if (location.pathname.startsWith("/cache-leeren")) {
      if (location.pathname === "/cache-leeren") { navigate("/cache-leeren/start", true); return; }
      const c = document.createElement("pebs-cache-leeren-card");
      c.setConfig({ auto_start: true }); v.appendChild(c); c.hass = hass;
    } else { v.textContent = "Seite " + location.pathname; }
  }
  // wie HA: alle Dashboard-Ressourcen beim ersten Dashboard laden
  hass.callWS({ type: "lovelace/resources" })
    .then((liste) => Promise.all(liste.map((r) => load(new URL(r.url, location.origin).href))))
    .then(() => { window.READY = true; render(); });
</script></body></html>"""

SWJS = """self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (!u.pathname.endsWith(".js") || u.pathname === "/sw.js") return;
  e.respondWith((async () => {
    const cache = await caches.open("file");
    const alt = await cache.match(e.request);
    const netz = fetch(e.request).then((r) => { if (r.ok) cache.put(e.request, r.clone()); return r; });
    e.waitUntil(netz.catch(() => {}));
    return alt || netz;
  })());
});"""


class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        teile = urlparse(self.path)
        p = teile.path
        v = STATE["v"]
        if p == "/set":
            for k, werte in parse_qs(teile.query).items():
                STATE[k] = int(werte[0])
            STATE["mtime"] = time.time() + STATE["v"]
            return self.send(200, "ok", "text/plain", False)
        if p == "/resources.json":
            liste = [
                {"url": f"/mod.js?v={STATE['res']}", "type": "module"},
                {"url": "/local/peBs-cache-leeren-card/peBs-cache-leeren-card.js?v=1.1.0", "type": "module"},
                {"url": "/zweite.js", "type": "module"},
                {"url": "https://cdn.example.com/fremd.js", "type": "module"},
            ]
            return self.send(200, json.dumps(liste), "application/json", False)
        if p == "/sw.js":
            return self.send(200, SWJS, "text/javascript", False)
        if p == "/local/peBs-cache-leeren-card/peBs-cache-leeren-card.js":
            return self.send(200, KARTE.read_text(), "text/javascript", True)
        dateien = {
            "/mod.js": f'import "./dep.js";\nwindow.MOD = {v};\n',
            "/dep.js": f"window.DEP = {v};\n",
            "/extra.js": f"window.EXTRA = {v};\n",
            "/panel.js": f"window.PANEL = {v};\n",
            "/zweite.js": f"window.ZWEITE = {v};\n",
        }
        if p in dateien:
            return self.send(200, dateien[p], "text/javascript", True)
        if p.endswith(".js"):
            return self.send(404, "nf", "text/plain", False)
        html = SEITE.replace("%SW%", "true" if SW else "false").replace("%EXT%", str(STATE["ext"]))
        return self.send(200, html, "text/html", False)

    def send(self, code, body, ctype, cache):
        b = body.encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype + "; charset=utf-8")
        self.send_header("Content-Length", str(len(b)))
        if cache:
            self.send_header("Cache-Control", "public, max-age=2678400")
            self.send_header("Last-Modified", email.utils.formatdate(STATE["mtime"], usegmt=True))
        else:
            self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(b)


class S(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True


S(("127.0.0.1", PORT), H).serve_forever()
