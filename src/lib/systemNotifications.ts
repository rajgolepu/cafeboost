/**
 * Native browser notification helpers.
 *
 * The web-push service worker shows notifications when the page is CLOSED
 * (New Order / booking alerts to owners, order-ready alerts to customers).
 * These helpers cover the complementary case: the page is OPEN and a
 * realtime event arrives. Showing a real system notification (with the
 * app icon, grouped by topic, clickable) instead of a stack of toasts
 * keeps alerts consistent whether the tab is open or not.
 *
 * Permission model: if the user granted Notification permission (the same
 * one push subscriptions use), we show system notifications. If they
 * haven't, we show nothing — the persistent record still lives in the
 * notifications table + bell, and un-permissioned toast spam was the old
 * behaviour users hated.
 */

export type SystemNotificationOptions = {
  title: string;
  body?: string;
  /** In-app route to open when clicked. */
  url?: string;
  /** Group key so repeats replace instead of stacking (default: url). */
  tag?: string;
};

/** Fire a native notification if permission was granted. Returns success. */
export function showSystemNotification(opts: SystemNotificationOptions): boolean {
  if (typeof window === "undefined" || !("Notification" in window)) return false;
  if (Notification.permission !== "granted") return false;

  try {
    const n = new Notification(opts.title, {
      body: opts.body ?? "",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      tag: opts.tag ?? opts.url ?? "cafeboost",
      data: { url: opts.url ?? "/" },
    });
    n.onclick = () => {
      n.close();
      window.focus();
      if (opts.url) window.location.hash = `#${opts.url}`;
    };
    return true;
  } catch {
    // Some platforms (older iOS PWA) throw on the Notification ctor
    return false;
  }
}

/** Can this browser ask for notification permission right now? */
export function canRequestNotificationPermission(): boolean {
  return (
    typeof window !== "undefined" &&
    "Notification" in window &&
    Notification.permission === "default"
  );
}

/** Ask for permission (call ONLY from a user gesture — e.g. a button). */
export async function requestNotificationPermission(): Promise<NotificationPermission | null> {
  if (!canRequestNotificationPermission()) return null;
  try {
    return await Notification.requestPermission();
  } catch {
    return null;
  }
}
