// ═══════════════════════════════════════════════════════════════════════
// public/push-handler.js
//
// Loaded into the Workbox-generated service worker via VitePWA's
// `workbox.importScripts` option. Adds push + notificationclick handlers
// without overriding any of Workbox's own caching/precaching logic.
//
// Payload format (sent by send-push edge function):
//   { title: "...", body: "...", url: "/app/orders/abc", ts: 1700000000000 }
// ═══════════════════════════════════════════════════════════════════════

self.addEventListener("push", (event) => {
  if (!event.data) return;

  let data = {};
  try {
    data = event.data.json();
  } catch {
    data = { title: "CafeBoost", body: event.data.text() };
  }

  const title = data.title || "CafeBoost";
  const url = data.url || "/";
  const options = {
    body: data.body || "",
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    // Tag groups duplicate notifications. Use `url` so two pushes about the
    // same order replace each other instead of stacking.
    tag: data.tag || url,
    // Stash url on the notification so notificationclick can read it.
    data: { url },
    // Vibration pattern on supporting devices (Android Chrome, etc.).
    vibrate: [80, 40, 80],
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const urlToOpen = event.notification.data?.url || "/";

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((windowClients) => {
        // If a window/tab is already open at the target URL, focus it
        // instead of opening a new one.
        for (const client of windowClients) {
          if (client.url.endsWith(urlToOpen) && "focus" in client) {
            return client.focus();
          }
        }
        // Otherwise open a fresh window. URL is hash-based for our PWA.
        if (self.clients.openWindow) {
          return self.clients.openWindow("/#" + urlToOpen);
        }
      })
  );
});
