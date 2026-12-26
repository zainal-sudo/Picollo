/* Service worker minimal PWA Stok Opname.
   Passthrough: tidak meng-cache API maupun dokumen. Tujuannya hanya memenuhi
   syarat installability Chrome (butuh SW dengan fetch handler) dan menyamakan
   scope. Data opname tidak boleh tampil basi dari cache, dan request POST
   (simpan dokumen) tidak disentuh sama sekali. */
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  event.respondWith(fetch(event.request));
});
