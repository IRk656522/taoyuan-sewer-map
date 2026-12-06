// 只快取網站外殼；資料一律走網路（失敗才用快取）
const CACHE = "sewer-v1";
const SHELL = ["./", "index.html", "style.css", "app.js", "lib.js", "icon.svg", "manifest.webmanifest"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL))));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))));
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || e.request.headers.has("range")) return;
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok && e.request.method === "GET") { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request)));
});
