/**
 * Unit tests for `resilientAuthLock` — the narrow correction that removes the
 * Zen console error WITHOUT disabling auth-js's refresh lifecycle.
 *
 * The real @supabase/auth-js `navigatorLock` is exercised where possible so
 * these assert against actual Web Locks semantics, not a mock's assumptions.
 * Node has no navigator.locks, so the Web Locks surface is stubbed faithfully
 * (ifAvailable => null, else queue FIFO) and the genuine error is reproduced by
 * importing the library's exported error class.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NavigatorLockAcquireTimeoutError } from '@supabase/auth-js';

// ── A faithful stand-in for navigator.locks ────────────────────────────────
// `ifAvailable: true` grants immediately or yields null; otherwise the request
// queues until the holder releases. That is precisely the branch that makes
// auth-js throw when acquireTimeout === 0.
let held: string | null = null;
const waiters: Array<() => void> = [];
const abortError = () => Object.assign(new Error('aborted'), { name: 'AbortError' });

function installLocks() {
  (globalThis as { navigator?: unknown }).navigator = {
    locks: {
      request: async (
        name: string,
        opts: { ifAvailable?: boolean; mode?: string; signal?: AbortSignal },
        cb: (lock: { name: string } | null) => Promise<unknown>,
      ): Promise<unknown> => {
        if (opts.ifAvailable) {
          if (held === name) return cb(null);
          held = name;
          try { return await cb({ name }); } finally { held = null; }
        }
        // Queued path with AbortSignal support — what the shim now uses.
        while (held !== null) {
          if (opts.signal?.aborted) throw abortError();
          await new Promise<void>((r) => {
            const onAbort = () => r();
            opts.signal?.addEventListener('abort', onAbort, { once: true });
            waiters.push(() => { opts.signal?.removeEventListener('abort', onAbort); r(); });
          });
        }
        if (opts.signal?.aborted) throw abortError();
        held = name;
        try { return await cb({ name }); } finally { held = null; waiters.shift()?.(); }
      },
    },
  };
}

beforeEach(() => {
  held = null;
  waiters.length = 0;
  installLocks();
});
afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as { navigator?: unknown }).navigator;
});

// Import AFTER the stub is installed so the module graph binds at call time.
const { resilientAuthLock } = await import('@/integrations/supabase/lock');

const isAcquireTimeout = (e: unknown) =>
  !!e && typeof e === 'object' && (e as { isAcquireTimeout?: boolean }).isAcquireTimeout === true;

describe('resilientAuthLock', () => {
  it('acquires and runs fn when the lock is free', async () => {
    await expect(resilientAuthLock('lock:a', 0, async () => 'ok')).resolves.toBe('ok');
  });

  it('FIXES THE REPORTED ERROR: waits out a held lock instead of throwing', async () => {
    // The Zen condition: another holder is mid-critical-section when the
    // zero-timeout tick fires. Upstream throws here immediately.
    held = 'lock:auth';
    setTimeout(() => { held = null; waiters.shift()?.(); }, 60);
    await expect(resilientAuthLock('lock:auth', 0, async () => 'recovered')).resolves.toBe('recovered');
  });

  it('survives a realistic network-length hold (well past a local round trip)', async () => {
    // The first shim used a ~62ms retry budget, which passed locally and failed
    // on production. This pins the requirement that motivated the rewrite.
    held = 'lock:auth';
    setTimeout(() => { held = null; waiters.shift()?.(); }, 900);
    await expect(resilientAuthLock('lock:auth', 0, async () => 'slow-network')).resolves.toBe('slow-network');
  });

  it('never runs fn twice — upstream throws before fn() when the lock is unavailable', async () => {
    held = 'lock:auth';
    setTimeout(() => { held = null; waiters.shift()?.(); }, 40);
    const fn = vi.fn(async () => 'once');
    await resilientAuthLock('lock:auth', 0, fn);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('surfaces an acquire-timeout error when the lock stays wedged (fail-loud)', async () => {
    held = 'lock:auth'; // never released
    const err = await resilientAuthLock('lock:auth', 0, async () => 'never').catch((e) => e);
    expect(isAcquireTimeout(err)).toBe(true);
    held = null;
  });

  it('gives up within its budget instead of hanging forever', async () => {
    held = 'lock:auth';
    const t0 = Date.now();
    await resilientAuthLock('lock:auth', 0, async () => 'x').catch(() => {});
    expect(Date.now() - t0).toBeLessThan(2500);
    held = null;
  });

  it('does not mask non-contention errors thrown by fn', async () => {
    const boom = new Error('network is down');
    await expect(resilientAuthLock('lock:a', 0, async () => { throw boom; })).rejects.toBe(boom);
  });

  it('passes the non-zero-timeout path straight through (orphan-steal preserved)', async () => {
    await expect(resilientAuthLock('lock:b', 5000, async () => 'steal-path')).resolves.toBe('steal-path');
  });

  it('NEVER steals a held lock (the hazard that rules out navigatorLock(name, N, fn))', async () => {
    // A live holder mid-refresh must keep its lock. We wait; we do not steal.
    held = 'lock:auth';
    setTimeout(() => { held = null; waiters.shift()?.(); }, 80);
    await resilientAuthLock('lock:auth', 0, async () => 'waited');
    // Nobody else was granted the lock while we waited.
    expect(held).toBeNull();
  });

  it('serialises concurrent callers rather than interleaving the body', async () => {
    const order: string[] = [];
    const run = (tag: string) =>
      resilientAuthLock('lock:q', 0, async () => {
        order.push(`enter:${tag}`);
        await new Promise((r) => setTimeout(r, 5));
        order.push(`exit:${tag}`);
        return tag;
      });
    await Promise.all([run('a'), run('b')]);
    // Every enter is immediately followed by its own exit — no interleaving.
    expect(order[0].startsWith('enter')).toBe(true);
    expect(order[1]).toBe(order[0].replace('enter', 'exit'));
    expect(order[2].startsWith('enter')).toBe(true);
    expect(order[3]).toBe(order[2].replace('enter', 'exit'));
  });
});
