// JewelOS browser alerts only: shows a notification and opens its page. It never caches or answers page requests,
// so a new release is never held back by it.
self.addEventListener("install", () => { void self.skipWaiting(); });
self.addEventListener("activate", (event) => { event.waitUntil(self.clients.claim()); });

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { /* shown with the general text below */ }
  // An alert about a sale that is going on stays on the screen until somebody presses it.
  const urgent = typeof data.link === "string" && data.link.startsWith("/sales-recording/live");
  event.waitUntil(self.registration.showNotification(data.title || "JewelOS", {
    requireInteraction: urgent, ...(urgent ? { vibrate: [300, 150, 300, 150, 300] } : {}),
    body: data.message || "You have a new notification.",
    icon: "/icon-192.png", badge: "/icon-192.png", tag: (urgent ? data.link : data.id) || undefined, renotify: urgent, data: { link: data.link },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const link = event.notification.data && event.notification.data.link;
  // Only pages of this site.
  const target = new URL(typeof link === "string" && /^\/(?!\/)[^\\]*$/.test(link) ? link : "/notifications", self.location.origin).href;
  event.waitUntil((async () => {
    const pages = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const page of pages) {
      try { const shown = await page.navigate(target); await (shown || page).focus(); return; } catch { /* try the next one, or a new window */ }
    }
    await self.clients.openWindow(target);
  })());
});
