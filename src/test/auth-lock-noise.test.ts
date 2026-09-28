/**
 * The auth-lock noise filter must be surgical: it may hide exactly ONE
 * known-benign vendor error and nothing else. A blanket unhandledrejection
 * catch would silently mask real production faults, which is worse than the
 * console noise it was meant to remove.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { installAuthLockNoiseFilter } from '@/lib/auth-lock-noise';

type RejectionEvent = Event & { reason: unknown; preventDefault: () => void };

function fireRejection(reason: unknown): { event: RejectionEvent; defaultPrevented: boolean } {
  const event = new Event('unhandledrejection') as RejectionEvent;
  (event as { reason: unknown }).reason = reason;
  let prevented = false;
  (event as { preventDefault: () => void }).preventDefault = () => { prevented = true; };
  window.dispatchEvent(event);
  return { event, defaultPrevented: prevented };
}

const BENIGN_MSG =
  'Acquiring an exclusive Navigator LockManager lock "lock:sb-abc123-auth-token" immediately failed';

describe('auth-lock noise filter', () => {
  beforeEach(() => { installAuthLockNoiseFilter(); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('swallows the exact benign auth-token lock error', () => {
    const { defaultPrevented } = fireRejection(new Error(BENIGN_MSG));
    expect(defaultPrevented).toBe(true);
  });

  it('does NOT swallow a different LockManager error', () => {
    // e.g. a lock on some other key, or a different failure mode
    const { defaultPrevented } = fireRejection(
      new Error('Acquiring an exclusive Navigator LockManager lock "lock:other-store" immediately failed'),
    );
    expect(defaultPrevented).toBe(false);
  });

  it('does NOT swallow unrelated production errors', () => {
    for (const msg of [
      'Failed to load Razorpay',
      'Payment verification failed',
      'TypeError: b.catch is not a function',
      'ResizeObserver loop completed with undelivered notifications',
    ]) {
      const { defaultPrevented } = fireRejection(new Error(msg));
      expect(defaultPrevented, `must not swallow: ${msg}`).toBe(false);
    }
  });

  it('does NOT swallow non-Error rejection values', () => {
    const { defaultPrevented } = fireRejection('a string rejection');
    expect(defaultPrevented).toBe(false);
  });

  it('does not match a message that merely mentions the lock', () => {
    const { defaultPrevented } = fireRejection(
      new Error(`wrapped: ${BENIGN_MSG}`),
    );
    expect(defaultPrevented).toBe(false);
  });
});
