// BiStrot - service worker minimo: tiene in cache l'interfaccia, i dati arrivano sempre freschi.
const CACHE = "bistrot-v30";
const SHELL = ["./", "index.html", "style.css?v=30", "app.js?v=30", "icon.svg", "manifest.webmanifest"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return; // API, Wowhead, font: sempre dalla rete
  e.respondWith(
    // sempre la versione più recente dal server (la cache serve solo offline)
    fetch(e.request, { cache: "no-cache" }).then((r) => {
      const copy = r.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request))
  );
});
