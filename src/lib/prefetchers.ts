/**
 * Route prefetchers — warm the JS chunk cache on hover/focus/touch
 * so clicks feel instant. Call these from CustomerLayout bottom nav.
 *
 * Each prefetch triggers the dynamic import() so Vite downloads the chunk
 * in the background. By the time the user clicks, the chunk is cached.
 */
export type PrefetchKey = "home" | "menu" | "bookings" | "rewards" | "orders" | "profile";

// Centralized map — Vite knows these are dynamic imports and creates chunks
export const prefetchers: Record<PrefetchKey, () => void> = {
  home: () => { void import("@/pages/app/Home"); },
  menu: () => { void import("@/pages/app/Menu"); },
  bookings: () => { void import("@/pages/app/Bookings"); },
  rewards: () => { void import("@/pages/app/Rewards"); },
  orders: () => { void import("@/pages/app/Orders"); },
  profile: () => { void import("@/pages/app/Profile"); },
};

/**
 * Idle-preload all customer chunks after the main bundle is interactive.
 * This way the very first click is instant — no chunk download on first tap.
 *
 * Skipped on slow/expensive connections (2g, data-saver): the QR-table
 * audience is often on a weak link, and six parallel chunk downloads would
 * compete with the live order they're placing.
 */
export function preloadAllCustomerChunks(): void {
  if (typeof window === "undefined") return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const conn = (navigator as Navigator & {
    connection?: { effectiveType?: string; saveData?: boolean };
  }).connection;
  if (conn?.saveData || conn?.effectiveType === "2g" || conn?.effectiveType === "slow-2g") return;
  const idle = (cb: () => void) => {
    if ("requestIdleCallback" in window) {
      (window as Window & { requestIdleCallback: (cb: () => void) => void }).requestIdleCallback(cb, { timeout: 2000 });
    } else {
      setTimeout(cb, 1200);
    }
  };
  idle(() => {
    Object.values(prefetchers).forEach((fn) => fn());
  });
}

/**
 * Idle-preload the operator console chunks (owner / staff / admin / KDS).
 *
 * WHY: every operator page is a lazy route AND carries the whole page+
 * shell in its chunk, so the FIRST visit to each section used to swap the
 * entire mounted shell for a full-page skeleton while the chunk downloaded
 * — the "whole UI reloads" glitch. With the chunks warm, the shell never
 * disappears and only data ever takes time.
 *
 * Called once from SidebarShell mount (all operator surfaces share it).
 * Same connection guards as the customer preloader.
 */
export function preloadOperatorChunks(): void {
  if (typeof window === "undefined") return;
  const conn = (navigator as Navigator & {
    connection?: { effectiveType?: string; saveData?: boolean };
  }).connection;
  if (conn?.saveData || conn?.effectiveType === "2g" || conn?.effectiveType === "slow-2g") return;
  const idle = (cb: () => void) => {
    if ("requestIdleCallback" in window) {
      (window as Window & { requestIdleCallback: (cb: () => void) => void }).requestIdleCallback(cb, { timeout: 4000 });
    } else {
      setTimeout(cb, 1500);
    }
  };
  idle(() => {
    void import("@/pages/Dashboard");
    void import("@/pages/owner/Orders");
    void import("@/pages/owner/Bookings");
    void import("@/pages/owner/Customers");
    void import("@/pages/owner/Loyalty");
    void import("@/pages/owner/Menu");
    void import("@/pages/owner/QR");
    void import("@/pages/owner/Tables");
    void import("@/pages/owner/Staff");
    void import("@/pages/owner/Settings");
    void import("@/pages/owner/Payments");
    void import("@/pages/owner/Billing");
    void import("@/pages/KDS");
    void import("@/pages/staff/Dashboard");
    void import("@/pages/staff/History");
    void import("@/pages/staff/Me");
    void import("@/pages/staff/Shift");
    void import("@/pages/admin/Dashboard");
    void import("@/pages/admin/Cafes");
    void import("@/pages/admin/Users");
    void import("@/pages/admin/Subscriptions");
    void import("@/pages/admin/Plans");
    void import("@/pages/admin/Billing");
    void import("@/pages/admin/Settings");
    void import("@/pages/admin/Privacy");
  });
}
