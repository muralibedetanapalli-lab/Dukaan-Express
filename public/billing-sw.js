/*
 * Offline support for counter billing (registered by /shop/billing with scope "/shop/billing").
 * - The billing page itself: network first, falling back to the last copy when there's no internet.
 * - App code and fonts (/_next/static, content-hashed): cache first.
 * Bills made offline are kept by the page in local storage and synced when the internet is back.
 */
const CACHE = "dx-billing-v1";
const PAGE = "/shop/billing";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key.startsWith("dx-billing-") && key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

// The page asks us to keep the files it already loaded (they were fetched before this worker existed).
self.addEventListener("message", (event) => {
  if (event.data?.type !== "cache" || !Array.isArray(event.data.urls)) return;
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      Promise.all(
        event.data.urls
          .filter((u) => typeof u === "string" && u.startsWith(self.location.origin))
          .map((u) => {
            const path = new URL(u).pathname;
            const key = path === PAGE ? PAGE : u;
            return fetch(u, { credentials: "include" })
              .then((r) => (r.ok && !r.redirected ? cache.put(key, r) : undefined))
              .catch(() => undefined);
          }),
      ),
    ),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      }),
    );
    return;
  }

  if (req.mode === "navigate" && url.pathname === PAGE) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        try {
          const res = await Promise.race([fetch(req), new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 6000))]);
          // A redirect means signed out: don't keep that as the billing page.
          if (res.ok && !res.redirected) cache.put(PAGE, res.clone());
          return res;
        } catch {
          const hit = await cache.match(PAGE);
          if (hit) return hit;
          throw new Error("offline and no saved billing page");
        }
      })(),
    );
  }
});
