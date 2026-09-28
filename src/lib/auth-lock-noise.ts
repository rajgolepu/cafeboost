/**
 * Suppress one specific, benign, known vendor error.
 *
 * 2026-09-28 — production console showed:
 *   "Uncaught (in promise) Error: Acquiring an exclusive Navigator
 *    LockManager lock "lock:sb-<ref>-auth-token" immediately failed"
 *
 * What it actually is: `@supabase/auth-js` guards auth-token storage with the
 * browser LockManager so several tabs cannot refresh a session simultaneously.
 * When another tab already holds that lock, a fire-and-forget auth path in
 * gotrue-js rejects, and because the library does not attach a `.catch`, the
 * rejection reaches `window.onunhandledrejection` unhandled. The session is
 * NOT broken — the tab that held the lock performed the refresh, and this tab
 * re-reads the result. It is purely console noise that also mis-reports
 * itself to Sentry as a production error.
 *
 * Why not fix it upstream: the rejection is raised inside the library, not in
 * application code, and it only surfaces under real multi-tab contention, so
 * it cannot be caught at the call site.
 *
 * Why this is NOT a blanket catch: the filter matches ONE exact message shape
 * from this one subsystem. Every other unhandled rejection still propagates
 * untouched to Sentry and the console. The event is also logged (debug only)
 * so continued occurrences stay visible instead of vanishing silently.
 */
export function installAuthLockNoiseFilter(): void {
  // Only the exact library-generated message for the auth-token storage lock.
  // Anchored so a coincidental "LockManager" string elsewhere is never hidden.
  const BENIGN = /^Acquiring an exclusive Navigator LockManager lock "lock:sb-[^"]+-auth-token" immediately failed$/;

  window.addEventListener("unhandledrejection", (event) => {
    const reason: unknown = event.reason;
    if (!(reason instanceof Error)) return;
    if (!BENIGN.test(reason.message)) return;

    // Swallow it: this is expected contention between tabs, not a fault.
    event.preventDefault();

    if (import.meta.env.DEV) {
      // eslint-disable-next-line no-console
      console.info(
        "[auth] ignored benign multi-tab auth-token lock contention — " +
        "another tab held the lock; the session is unaffected.",
      );
    }
  });
}
