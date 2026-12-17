/* Service worker : fonctionnement hors ligne + affichage des notifications.
   L'app garde toujours sa dernière version qui marche : si le site en ligne
   répond par une erreur (page introuvable, panne), la copie du téléphone est utilisée. */
const CACHE = "mes-soins-v12";
const CDN_CACHE = "mes-soins-cdn-v1"; // module de lecture de texte (scan)
const SHELL = ["./", "index.html", "styles.css", "i18n.js", "app.js", "calendrier.html", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== CDN_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url);

  // Module de scan (cdn.jsdelivr.net) : gardé sur le téléphone après la première utilisation
  if (url.hostname === "cdn.jsdelivr.net") {
    e.respondWith(
      caches.open(CDN_CACHE).then((c) =>
        c.match(e.request).then((hit) => hit || fetch(e.request).then((res) => {
          if (res.ok) c.put(e.request, res.clone());
          return res;
        }))
      )
    );
    return;
  }
  if (url.origin !== self.location.origin) return;

  // Réseau d'abord (mises à jour), mais seulement si la réponse est bonne
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
          return res;
        }
        return fromCache(e.request).then((r) => r || res);
      })
      .catch(() => fromCache(e.request).then((r) => r || caches.match("index.html")))
  );
});

function fromCache(request) {
  return caches.match(request, { ignoreSearch: true }).then((r) => {
    if (r) return r;
    if (request.mode === "navigate") return caches.match("index.html");
    return undefined;
  });
}

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) if ("focus" in c) return c.focus();
      return self.clients.openWindow("./");
    })
  );
});
