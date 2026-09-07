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

// The app shell sends PUSH_VAPID_KEY once it loads (the SW can't read
// Vite env vars); stored here for the rotation handler below.
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "PUSH_VAPID_KEY" && event.data.key) {
    self.__CAFEBOOST_VAPID_KEY__ = event.data.key;
  }
});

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

// ═══════════════════════════════════════════════════════════════════════
// Subscription rotation — the silent push killer.
//
// Push services periodically rotate subscriptions (FCM on Android/Chrome is
// the most aggressive) or drop them entirely (browser data cleanup, push
// service TTL). When that happens this event fires IN THE SERVICE WORKER,
// often with no page open. Without handling, the endpoint in our DB is dead:
// every future push 404s and send-push prunes the row — the user never
// learns why alerts stopped until they re-toggle manually.
//
// Strategy (cross-browser, per W3C push spec):
//   1. If the event carries a `newSubscription`, re-upsert it via the page.
//   2. Otherwise attempt an immediate resubscribe HERE (Chromium allows
//      pushManager.subscribe from the SW without a user gesture since
//      permission was already granted; Safari/Firefox may reject — that's
//      fine, step 3 covers it).
//   3. Broadcast PUSH_RESYNC to every open window — the app shell's
//      keep-alive listener re-upserts the subscription with an authenticated
//      Supabase session (the SW itself has no session and can't write RLS
//      rows).
// ═══════════════════════════════════════════════════════════════════════
self.addEventListener("pushsubscriptionchange", (event) => {
  const VAPID_KEY_URL_B64 = self.__CAFEBOOST_VAPID_KEY__ || "";

  const resubscribe = async () => {
    // Ask any open client (with a session) to persist the new subscription.
    const notifyClients = (subscription) =>
      self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
        for (const client of clients) {
          client.postMessage({
            type: "PUSH_RESYNC",
            endpoint: subscription ? subscription.endpoint : null,
          });
        }
      });

    if (event.newSubscription) {
      await notifyClients(event.newSubscription);
      return;
    }

    // No new subscription handed to us — try to subscribe fresh. This needs
    // the VAPID key injected into the SW (see vite.config.ts injectManifest
    // replacement); if it's absent, fall through to just notifying clients,
    // which triggers a full resubscribe from the page.
    try {
      if (VAPID_KEY_URL_B64 && self.registration.pushManager) {
        const padding = "=".repeat((4 - (VAPID_KEY_URL_B64.length % 4)) % 4);
        const b64 = (VAPID_KEY_URL_B64 + padding).replace(/-/g, "+").replace(/_/g, "/");
        const raw = atob(b64);
        const key = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) key[i] = raw.charCodeAt(i);
        const sub = await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: key,
        });
        await notifyClients(sub);
        return;
      }
    } catch (err) {
      // Expected on browsers that require a user gesture here.
    }
    await notifyClients(null);
  };

  event.waitUntil(resubscribe());
});
