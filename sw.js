// بيخلي الموقع يتثبت كتطبيق ويفتح حتى لو النت ضعيف.
// دايماً بنجيب أحدث نسخة من النت الأول، والمحفوظة بس لو النت قاطع.
const CACHE = "mashaweer-1";
const FILES = ["./", "index.html", "style.css", "config.js", "backend.js", "app.js", "manifest.json", "icon.svg", "icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  // طلبات قاعدة البيانات مش بتتحفظ أبداً
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: "no-cache" })
      .then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
