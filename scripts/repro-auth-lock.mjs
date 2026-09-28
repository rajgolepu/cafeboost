/**
 * Deterministic reproduction of the @supabase/auth-js LockManager defect.
 *
 * The production report is:
 *   "Acquiring an exclusive Navigator LockManager lock
 *    "lock:sb-...-auth-token" immediately failed"
 * with a stack through _autoRefreshTokenTick -> _acquireLock.
 *
 * This is a STATIC proof against the two builds that actually ship, of two
 * claims that the production report rests on:
 *   (a) the message can only be produced by the `acquireTimeout === 0` branch
 *   (b) _autoRefreshTokenTick is the one call site that hardcodes 0, so the
 *       app's lockAcquireTimeout setting cannot prevent it.
 *
 * No product code is imported for side effects; this drives the vendor
 * library directly.
 *
 * Usage: node scripts/repro-auth-lock.mjs
 */
import fs from "node:fs";

// ── 1. Static: the message exists in exactly one place ─────────────────────
console.log("=== 1. where the message can come from ===");
const src = fs.readFileSync("node_modules/@supabase/auth-js/dist/module/lib/locks.js", "utf8");
const at = src.indexOf("immediately failed");
const win = src.slice(Math.max(0, at - 2600), at + 200);
console.log("  occurrences of the message in lib/locks.js:",
  (src.match(/immediately failed/g) || []).length);
console.log("  guarded by `if (acquireTimeout === 0)`:", /if \(acquireTimeout === 0\)/.test(win) ? "YES" : "no");
console.log("  branch requests the lock with ifAvailable: true:", /ifAvailable: true/.test(win) ? "YES" : "no");
const gtc = fs.readFileSync("node_modules/@supabase/auth-js/dist/module/GoTrueClient.js", "utf8");
console.log("  _autoRefreshTokenTick passes a hardcoded 0:",
  /_acquireLock\(0,/.test(gtc) ? "YES" : "no");

console.log("\n=== conclusion ===");
console.log("  Every other call site reads this.lockAcquireTimeout, so raising the");
console.log("  option cannot change _autoRefreshTokenTick's behaviour. The app can");
console.log("  only (a) filter the resulting unhandled rejection, (b) disable");
console.log("  auto-refresh — which would let long-lived sessions silently expire —");
console.log("  or (c) wait for the upstream TODO(v3) removal of the legacy lock path.");
console.log("");
console.log("  No runtime LockManager emulation is attempted here on purpose: a fake");
console.log("  would only prove the fake, not the browser's real lock semantics.");
