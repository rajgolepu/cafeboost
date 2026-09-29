/**
 * Guards the Zen fix at the CONFIGURATION level.
 *
 * The reported error
 *   "Acquiring an exclusive Navigator LockManager lock
 *    'lock:sb-<ref>-auth-token' immediately failed"
 * comes from `_autoRefreshTokenTick`, the ONLY one of auth-js's `_acquireLock`
 * call sites that hardcodes acquireTimeout=0 (GoTrueClient.ts:4977). At 0 the
 * lock manager takes the `ifAvailable:true` branch and THROWS rather than wait.
 *
 * The chosen fix is deliberately NOT `autoRefreshToken: false` (which would
 * delete the library's refresh lifecycle and, per auth-js's own `__loadSession`
 * comment, can hand a near-expiry JWT to realtime-js). Instead the supported
 * `auth.lock` option is overridden with a bounded-retry shim, so the lifecycle
 * is preserved and only the contention behaviour changes.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const CLIENT_SRC = readFileSync('src/integrations/supabase/client.ts', 'utf8');
const AUTH_JS = readFileSync(
  'node_modules/@supabase/auth-js/dist/main/GoTrueClient.js', 'utf8',
);

describe('Zen lock fix is configured as a lock shim, not a lifecycle change', () => {
  it('keeps autoRefreshToken enabled (library lifecycle intact)', () => {
    expect(CLIENT_SRC).toMatch(/autoRefreshToken:\s*true/);
    expect(CLIENT_SRC).not.toMatch(/autoRefreshToken:\s*false/);
  });

  it('injects the resilient lock through the supported auth.lock option', () => {
    expect(CLIENT_SRC).toMatch(/lock:\s*resilientAuthLock/);
  });

  it('_autoRefreshTokenTick really is the only 0-timeout lock acquisition upstream', () => {
    // If supabase-js ever fixes this upstream, this fails and the shim can be
    // retired in favour of leaving the library default in place.
    const zero = [...AUTH_JS.matchAll(/_acquireLock\(\s*0\s*,/g)];
    expect(zero.length, 'expected exactly one hardcoded 0 call site').toBe(1);
  });

  it('auth-js honours settings.lock over its built-in navigatorLock', () => {
    // Proves the shim is actually reached rather than silently ignored.
    // Minified form: `this.lock = settings.lock || lockNoOp` then
    // `if (settings.lock) { ... } else if (...navigator.locks) { ...navigatorLock }`
    expect(AUTH_JS).toMatch(/settings\.lock\s*\|\|\s*lockNoOp/);
    expect(AUTH_JS).toMatch(/settings\.lock\)\s*\{/);
    expect(AUTH_JS).toContain('navigatorLock');
  });
});
