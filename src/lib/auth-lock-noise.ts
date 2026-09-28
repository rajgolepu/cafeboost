/**
 * Suppress one specific, known VENDOR defect.
 *
 * 2026-09-28 — production console showed:
 *   "Uncaught (in promise) Error: Acquiring an exclusive Navigator
 *    LockManager lock "lock:sb-<ref>-auth-token" immediately failed"
 *
 * ── Root cause, verified against the installed library (2026-09-29) ──
 * `@supabase/auth-js` guards auth-token storage with the browser LockManager
 * so two tabs cannot refresh the same session at once. In `lib/locks.js` the
 * message above is thrown from exactly one place: the `acquireTimeout === 0`
 * branch, which requests the lock with `ifAvailable: true` and throws the
 * instant another tab already holds it.
 *
 * The important detail: `GoTrueClient._autoRefreshTokenTick` calls
 * `_acquireLock(0, …)` with a HARDCODED 0. Every other lock call site (13 of
 * them: getSession, refreshSession, signOut, setSession, _getUser, …) passes
 * `this.lockAcquireTimeout`. So the `lockAcquireTimeout` option configured in
 * `integrations/supabase/client.ts` does NOT reach the auto-refresh path and
 * cannot prevent this error. (An earlier commit's note claimed the library
 * defaulted to 0; it does not — 2.105.0 and current 2.117.2 both default to
 * 5000. The default was never the problem.)
 *
 * It is also not fixed by upgrading: as of @supabase/auth-js 2.117.2 the
 * hardcoded 0 is still there, carrying Supabase's own
 * `TODO(v3): remove legacy lock path` comment. The throw is raised inside a
 * `setInterval` callback that returns the promise, so there is no `.catch` at
 * any call site in this codebase — the only ways to stop it are to disable
 * auto-refresh (forbidden: it would let long-lived sessions expire) or to
 * filter the event.
 *
 * The session is NOT broken: the tab holding the lock performed the refresh,
 * and this tab re-reads the result from storage via the cross-tab broadcast.
 * So this is console noise that also mis-reports itself to Sentry as a
 * production fault.
 *
 * Why this is NOT a blanket catch: the filter matches ONE exact anchored
 * message from this one subsystem. Every other unhandled rejection still
 * propagates untouched to Sentry and the console, which the negative cases in
 * auth-lock-noise.test.ts assert explicitly.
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
