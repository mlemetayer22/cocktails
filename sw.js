/* Permet d'ouvrir l'app sans connexion. Réseau d'abord (pour recevoir les mises à jour), cache en secours. */
const CACHE = "cocktails-v3";
const FICHIERS = ["./", "index.html", "app.css", "app.js", "monbar.js", "classiques.json", "manifest.webmanifest", "icone-192.png", "icone-512.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FICHIERS)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.hostname === "api.github.com") return;               // la synchro ne passe jamais par le cache
  const memeSite = url.origin === self.location.origin;
  const polices = /fonts\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (!memeSite && !polices) return;
  e.respondWith(
    fetch(req).then(rep => {
      if (rep && (rep.ok || rep.type === "opaque")) { const copie = rep.clone(); caches.open(CACHE).then(c => c.put(memeSite && url.search ? new Request(url.pathname) : req, copie)); }
      return rep;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match("./")))
  );
});
