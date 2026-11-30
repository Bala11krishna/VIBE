var CACHE_NAME = "vibe-pwa-v3";
var APP_FILES = [
  "./",
  "./index.html",
  "./manifest.json",
  "./logo.png"
];

self.addEventListener("install", function(event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function(cache) {
      return cache.addAll(APP_FILES);
    })
  );
  self.skipWaiting();
});

self.addEventListener("activate", function(event) {
  event.waitUntil(
    caches.keys().then(function(keys) {
      return Promise.all(
        keys.map(function(key) {
          if (key !== CACHE_NAME) return caches.delete(key);
        })
      );
    })
  );
  self.clients.claim();
});

self.addEventListener("fetch", function(event) {
  const url = new URL(event.request.url);

  // Share Target ద్వారా వచ్చే ఆడియో/వీడియో ఫైల్స్ అందుకోవడానికి
  if (event.request.method === "POST" && url.pathname.endsWith("index.html")) {
    event.respondWith((async () => {
      const formData = await event.request.formData();
      const file = formData.get("media");

      setTimeout(async () => {
        const allClients = await self.clients.matchAll({ type: "window" });
        for (const client of allClients) {
          client.postMessage({ type: "SHARED_MEDIA", file: file });
        }
      }, 1000);

      return Response.redirect("./index.html", 303);
    })());
    return;
  }

  // సాధారణ GET రిక్వెస్ట్‌ల కోసం
  if (event.request.method !== "GET") return;
  event.respondWith(
    fetch(event.request).catch(function() {
      return caches.match(event.request);
    })
  );
});
