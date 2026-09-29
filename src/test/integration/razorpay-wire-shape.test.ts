import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * RAZORPAY WIRE-SHAPE CONTRACT TEST (2026-09-30).
 *
 * The webhook P1 (commit 78d4acb) happened because fetchLivePayment/
 * fetchLiveRefund unwrapped `body.payment` / `body.refund` — a shape that
 * only exists in WEBHOOK payloads. Razorpay's REST API returns the entity
 * at the TOP LEVEL, so every webhook discarded a valid payment and
 * fail-closed with 500. The unit suite stayed green because its fetch mock
 * mirrored the code's wrong assumption instead of the real wire.
 *
 * This test pins the REAL wire contract against the live test-mode API so
 * shape drift (either side) fails CI. Gated on credentials: runs when
 * RAZORPAY_TEST_KEY_ID/SECRET are set (CI secrets), falling back to the
 * local edge-function env file so it runs out of the box on a dev machine.
 * Skipped — loudly — when neither is available.
 */

function readTestKeys(): { keyId: string; keySecret: string } | null {
  if (process.env.RAZORPAY_TEST_KEY_ID && process.env.RAZORPAY_TEST_KEY_SECRET) {
    return {
      keyId: process.env.RAZORPAY_TEST_KEY_ID,
      keySecret: process.env.RAZORPAY_TEST_KEY_SECRET,
    };
  }
  // Local dev fallback: the edge functions already hold test keys here.
  const envPath = resolve(process.cwd(), 'supabase/functions/.env');
  if (!existsSync(envPath)) return null;
  const env = readFileSync(envPath, 'utf8');
  const keyId = /^RAZORPAY_KEY_ID=(.+)$/m.exec(env)?.[1]?.trim();
  const keySecret = /^RAZORPAY_KEY_SECRET=(.+)$/m.exec(env)?.[1]?.trim();
  if (!keyId || !keySecret) return null;
  if (!keyId.startsWith('rzp_test_')) return null; // never run against live keys from tests
  return { keyId, keySecret };
}

const keys = readTestKeys();
// vitest's describe.skipIf takes only the condition (no label overload).
const d = describe.skipIf(!keys);

d('Razorpay REST API entity shapes (top-level, not webhook-wrapped)', () => {
  const auth = () =>
    `Basic ${Buffer.from(`${keys!.keyId}:${keys!.keySecret}`).toString('base64')}`;

  it('GET /v1/orders/:id returns the order entity at the TOP LEVEL', async () => {
    // Create a real test-mode order (unpaid — harmless, auto-expires).
    const created = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: auth() },
      body: JSON.stringify({
        amount: 100, // ₹1 in paise
        currency: 'INR',
        receipt: `wire-shape-${Date.now()}`,
        notes: { purpose: 'cafeboost-wire-shape-contract-test' },
      }),
    });
    expect(created.status).toBe(200);
    const createdBody = (await created.json()) as Record<string, unknown>;
    expect(createdBody.id).toMatch(/^order_/);

    const res = await fetch(`https://api.razorpay.com/v1/orders/${createdBody.id}`, {
      headers: { Authorization: auth() },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;

    // THE CONTRACT: the REST API returns the entity at the top level.
    expect(body.entity).toBe('order');
    expect(body.id).toBe(createdBody.id);
    expect(body.status).toBeDefined();

    // THE REGRESSION: the webhook P1 read `body.payment` / `body.order`
    // wrappers that never exist on REST responses. If someone reintroduces
    // wrapper-shape parsing in fetchLivePayment/fetchLiveRefund, this
    // assertion is the tripwire — the wrapper keys must stay absent.
    expect(body).not.toHaveProperty('order');
    expect(body).not.toHaveProperty('payment');
  });

  it('GET /v1/payments/:id for an unknown id → 400 with an error envelope', async () => {
    // Verified live 2026-09-30: a malformed/nonexistent payment id returns
    // 400 BAD_REQUEST_ERROR ("input_validation_failed") — Razorpay rejects
    // the id format itself. The webhook's fail-closed path treats ANY
    // non-ok response identically (null → 500 → retry), so the exact
    // status only matters as a drift alarm.
    const res = await fetch('https://api.razorpay.com/v1/payments/pay_NOTAREALPAYMENT00', {
      headers: { Authorization: auth() },
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBe('BAD_REQUEST_ERROR');
  });

  it('GET /v1/refunds/:id for an unknown id → 404 (gateway fallthrough)', async () => {
    // Verified live 2026-09-30: an unrecognized refund id falls through to
    // the gateway's plain 404 ({"message":"no Route matched…"}), NOT
    // Razorpay's error envelope. The contract that matters for
    // fetchLiveRefund is only "non-ok → fail closed" — pin the status and
    // that the body is JSON, without over-fitting the envelope shape.
    const res = await fetch('https://api.razorpay.com/v1/refunds/rfnd_NOTAREALREFUND0', {
      headers: { Authorization: auth() },
    });
    expect(res.status).toBe(404);
    expect(await res.json()).toBeTruthy();
  });
});
