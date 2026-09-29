/**
 * resilientAuthLock — a narrow correction to @supabase/auth-js's Web Lock
 * handling, injected through the supported `auth.lock` option.
 *
 * THE DEFECT (reproduced in Zen on live production, 2026-09-29)
 * ---------------------------------------------------------
 * `_acquireLock(0, ...)` is the ONLY one of auth-js's 14 lock call sites that
 * hardcodes a zero acquire timeout (GoTrueClient.ts:4977,
 * `_autoRefreshTokenTick`). In `navigatorLock`, a zero timeout selects
 * `{ mode: 'exclusive', ifAvailable: true }`, so instead of waiting it THROWS
 * the moment the lock is busy (locks.ts:162-169):
 *
 *   "Acquiring an exclusive Navigator LockManager lock
 *    'lock:sb-<ref>-auth-token' immediately failed"
 *
 * `_startAutoRefresh` also fires an immediate `setTimeout(0)` tick
 * (GoTrueClient.ts:4849-4851) that races the lock `initialize()` is still
 * releasing, so this fires on a COLD LOAD — no second tab, no session and no
 * user action needed. Measured on production: 3 occurrences from an anonymous
 * public page load.
 *
 * WHY NOT `autoRefreshToken: false`
 * --------------------------------
 * That removes the symptom by deleting the library's refresh lifecycle. auth-js
 * documents the trade-off itself, in `__loadSession`:
 *
 *   "When the autoRefreshToken option is off (or when the tab is in the
 *    background), very eager users of getSession() -- like realtime-js --
 *    might send a valid JWT which will expire by the time it reaches the
 *    server."
 *
 * i.e. it can hand a near-expiry token to Realtime. This approach keeps the
 * lifecycle — and with it the `TOKEN_REFRESHED` -> `realtime.setAuth()` bridge,
 * OTP, identity switching and session persistence — and changes only the
 * CONTENTION BEHAVIOUR on the zero-timeout path.
 *
 * WHY NOT simply call navigatorLock(name, <smallTimeout>, fn)
 * -----------------------------------------------------------
 * Because auth-js's own non-zero path STEALS a held lock when its timer fires
 * (locks.ts:208-214: "OUR timeout fired — the lock is genuinely orphaned. Steal
 * it."). A holder mid-refresh can legitimately hold the lock for the length of
 * a Supabase round trip. Stealing from it would corrupt the session — exactly
 * the class of bug this codebase has been fighting. So the wait below is
 * implemented with our own AbortSignal and NEVER steals.
 *
 * Behaviour:
 *  - acquireTimeout > 0  -> passed straight to auth-js, so upstream's
 *    steal-on-orphan recovery is preserved untouched (13 of 14 call sites).
 *  - acquireTimeout === 0 -> queue for the lock with our own bounded budget.
 *    Upstream throws BEFORE invoking fn() when the lock is unavailable
 *    (locks.ts:142-155 vs 162-169), so waiting can never run fn() twice.
 *  - Budget exhausted -> rethrow, so a genuinely wedged lock is still surfaced
 *    rather than silently swallowed.
 *  - No navigator.locks -> fall back to upstream behaviour.
 */
import { navigatorLock } from "@supabase/auth-js";
import type { LockFunc } from "@supabase/auth-js";

/**
 * How long the zero-timeout path will wait for a lock that is about to be
 * released. This is a BACKGROUND refresh, not a user-blocking operation, so
 * waiting is free; the previous ~62ms budget was measured against a loopback
 * backend and was far too short for a real network round trip, which is why the
 * fix appeared to work locally but not on production.
 *
 * Sized to clear a slow mobile Supabase round trip while staying well under
 * the 5000ms auth-js already allows on every other call site.
 */
const ZERO_TIMEOUT_WAIT_MS = 1500;

export const resilientAuthLock: LockFunc = async <R>(
  name: string,
  acquireTimeout: number,
  fn: () => Promise<R>,
): Promise<R> => {
  // Every other call site already passes a real timeout. Pass those through so
  // upstream's orphan-steal recovery keeps working.
  if (acquireTimeout > 0) return navigatorLock<R>(name, acquireTimeout, fn);

  const locks = (globalThis as { navigator?: { locks?: LockManager } }).navigator?.locks;
  if (!locks) return navigatorLock<R>(name, 0, fn);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ZERO_TIMEOUT_WAIT_MS);
  try {
    return await locks.request(
      name,
      { mode: "exclusive", signal: controller.signal },
      async (lock) => {
        // No `ifAvailable`, so a null lock is only reachable on a spec
        // violation; upstream treats that as "just run it", and so do we.
        if (!lock) return fn();
        return fn();
      },
    );
  } catch (e) {
    if (isAbortError(e)) {
      // Budget exhausted. Surface the same class of error upstream would have
      // raised, so a genuinely wedged lock is still observable.
      throw Object.assign(
        new Error(
          `Acquiring an exclusive Navigator LockManager lock "${name}" timed out after ${ZERO_TIMEOUT_WAIT_MS}ms`,
        ),
        { isAcquireTimeout: true },
      );
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
};

function isAbortError(e: unknown): boolean {
  return !!e && typeof e === "object" && (e as { name?: string }).name === "AbortError";
}
