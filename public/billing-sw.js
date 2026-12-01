/*
 * Offline support for counter billing. Registered by the billing page with scope "/shop" (the Partner app starts at /shop).
 * - Shop pages: always from the network while there is internet. Without internet, the billing page opens from its saved
 *   copy, and any other shop page (e.g. the app's start page /shop) is sent to billing, so the app opens straight
 *   into offline billing instead of the "You're offline" screen.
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

  if (req.mode === "navigate" && (url.pathname === "/shop" || url.pathname.startsWith("/shop/"))) {
    const billing = url.pathname === PAGE;
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        try {
          const res = await fetch(req);
          // Keep the latest billing page (a redirect means signed out: don't keep that).
          if (billing && res.ok && !res.redirected) cache.put(PAGE, res.clone());
          return res;
        } catch (err) {
          // No internet: open billing from the saved copy.
          const saved = await cache.match(PAGE);
          if (!saved) throw err;
          return billing ? saved : Response.redirect(PAGE, 302);
        }
      })(),
    );
  }
});
