const CACHE_NAME = "krikbuzz-static-v1";
const SCORECARD_PATH = "/api/matches/demo/scorecard";

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(["/", "/manifest.webmanifest", "/favicon.svg"]))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(key => key.startsWith("krikbuzz-static-") && key !== CACHE_NAME)
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (url.pathname === SCORECARD_PATH) {
    event.respondWith(networkFirst(request, "krikbuzz-scorecard-v1"));
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request, CACHE_NAME, "/"));
    return;
  }

  if (/\.(?:js|css|svg|webmanifest|woff2?)$/i.test(url.pathname)) {
    event.respondWith(cacheFirst(request, CACHE_NAME));
  }
});

self.addEventListener("push", event => {
  const data = (() => {
    try {
      return event.data ? event.data.json() : {};
    } catch {
      return { body: event.data?.text() || "A wicket fell in the live match." };
    }
  })();

  const notificationId = `${data.matchId || "demo"}-${data.seq || "wicket"}`;
  event.waitUntil(self.registration.showNotification(data.title || "Krikbuzz Live", {
    body: data.body || "A wicket fell in the live match.",
    icon: "/favicon.svg",
    badge: "/favicon.svg",
    tag: notificationId,
    renotify: false,
    data: { url: "/" }
  }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true })
      .then(windows => {
        const existing = windows.find(client => new URL(client.url).origin === self.location.origin);
        if (existing) return existing.focus();
        return self.clients.openWindow(event.notification.data?.url || "/");
      })
  );
});

async function networkFirst(request, cacheName, fallbackUrl) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    if (fallbackUrl) {
      const fallback = await cache.match(fallbackUrl);
      if (fallback) return fallback;
    }
    return Response.error();
  }
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}
