/**
 * E2E test-isolation guard.
 *
 * 2026-09-28 audit fix. Customer auth is phone-OTP only, and
 * `otp_create_request` SUPERSEDES any older unconsumed code for the same
 * phone (supabase/migrations/20260910000010_v2_otp_push_notify.sql:113-115).
 *
 * Playwright runs specs in PARALLEL (`fullyParallel: true`), so two specs
 * that sign in with the same phone number invalidate each other's login
 * code mid-run. This happened for real: `full-flow.spec.ts` and
 * `comprehensive-verification.spec.ts` both used 9123400011, which made
 * three order specs fail intermittently while each passed when run alone —
 * the most confusing possible E2E failure, because it looks like a product
 * regression but is test-state contention.
 *
 * This test fails the build if any phone number is claimed by more than one
 * spec, and if the spec-level phone collides with E2E_CUSTOMER_PHONE.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const E2E_DIR = join(process.cwd(), 'src/test/e2e');

/** Every 10-digit Indian mobile literal used as a login identity. */
const PHONE_LITERAL = /['"](\d{10})['"]/g;

function phonesBySpec(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const file of readdirSync(E2E_DIR).filter((f) => f.endsWith('.spec.ts'))) {
    const src = readFileSync(join(E2E_DIR, file), 'utf8');
    const phones = new Set<string>();
    for (const m of src.matchAll(PHONE_LITERAL)) phones.add(m[1]);
    out.set(file, [...phones]);
  }
  return out;
}

describe('E2E OTP identity isolation', () => {
  it('no two specs share a login phone number', () => {
    const byPhone = new Map<string, string[]>();
    for (const [file, phones] of phonesBySpec()) {
      for (const p of phones) {
        byPhone.set(p, [...(byPhone.get(p) ?? []), file]);
      }
    }
    const shared = [...byPhone.entries()].filter(([, files]) => files.length > 1);
    expect(
      shared,
      shared.length
        ? `Phone(s) used by more than one spec: ${shared
            .map(([p, files]) => `${p} -> ${files.join(', ')}`)
            .join('; ')}. Parallel specs would supersede each other's OTP code.`
        : '',
    ).toEqual([]);
  });

  it('no spec literal collides with E2E_CUSTOMER_PHONE', () => {
    // The env-configured phone is only used by the lifecycle spec, but a
    // literal collision would reintroduce the same race.
    const configured = (process.env.E2E_CUSTOMER_PHONE ?? '').replace(/\D/g, '');
    if (!configured) return; // not configured locally — nothing to collide with
    const clashes: string[] = [];
    for (const [file, phones] of phonesBySpec()) {
      if (phones.includes(configured)) clashes.push(file);
    }
    expect(
      clashes,
      `E2E_CUSTOMER_PHONE (${configured}) is also hardcoded in: ${clashes.join(', ')}`,
    ).toEqual([]);
  });
});
