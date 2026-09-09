import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';

// Mock Deno global
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).Deno = {
  env: {
    get: vi.fn((key: string) => {
      const vars: Record<string, string> = {
        RAZORPAY_KEY_ID: 'rzp_test_keyid',
        RAZORPAY_KEY_SECRET: 'test_secret',
        SUPABASE_URL: 'https://test.supabase.co',
        SUPABASE_ANON_KEY: 'anon_key',
        SUPABASE_SERVICE_ROLE_KEY: 'test_key',
      };
      return vars[key];
    }),
  },
  serve: vi.fn(),
};

// ── Supabase mock ──────────────────────────────────────────────────────
// razorpay-verify uses two clients from the same factory: the anon client
// (auth.getUser) and the admin client (orders/payment_attempts/rpc). The
// DB order the tests serve is controlled via `currentOrder`.
const currentOrder: {
  id: string;
  cafe_id: string;
  total_amount: string;
  customer_user_id: string;
  razorpay_order_id: string | null;
} = {
  id: '00000000-0000-0000-0000-00000000000B',
  cafe_id: 'cafe_123',
  total_amount: '1000.00',
  customer_user_id: 'user_1',
  razorpay_order_id: 'order_B_rzp',
};

const rpc = vi.fn().mockResolvedValue({ data: null, error: null });
const single = vi.fn().mockImplementation(async () => ({ data: currentOrder, error: null }));
// keysForCafe resolves per-cafe Razorpay accounts via maybeSingle. Per-cafe
// ONLY since 2026-09-10 (no platform fallback): tests provide the cafe's
// account row by default; a null row means "no online payments at this cafe".
const maybeSingle = vi.fn().mockResolvedValue({
  data: { razorpay_key_id: 'cafe_key', razorpay_key_secret: 'cafe_secret', razorpay_webhook_secret: 'cafe_wh' },
  error: null,
});

function builder(): Record<string, ReturnType<typeof vi.fn>> {
  const o: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const m of ['eq', 'update', 'insert', 'upsert', 'select', 'limit']) {
    o[m] = vi.fn().mockReturnValue(o);
  }
  o.single = single;
  o.maybeSingle = maybeSingle;
  return o;
}

const mockSupabase = {
  auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user_1' } }, error: null }) },
  rpc,
  from: vi.fn().mockImplementation(builder),
};

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => mockSupabase,
}));

// ── Razorpay API mock ─────────────────────────────────────────────────
// The function re-fetches the payment from api.razorpay.com; we stub
// global fetch to serve whatever `apiPayment` holds.
const apiPayment: Record<string, unknown> = {
  id: 'pay_B',
  order_id: 'order_B_rzp',
  status: 'captured',
  amount: 100000, // ₹1000 in paise
};
const fetchMock = vi.fn().mockImplementation(async () => ({
  ok: true,
  status: 200,
  json: async () => apiPayment,
}));

async function sign(secret: string, body: string) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function callVerify(args: {
  rzpOrderId: string;
  rzpPaymentId: string;
  signature: string;
  orderId: string;
}) {
  const req = new Request('https://test.co', {
    method: 'POST',
    headers: { Authorization: 'Bearer user_jwt', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      razorpay_order_id: args.rzpOrderId,
      razorpay_payment_id: args.rzpPaymentId,
      razorpay_signature: args.signature,
      order_id: args.orderId,
    }),
  });
  const res = await handler(req);
  return { res, body: (await res.json()) as { error?: string; success?: boolean } };
}

let handler: (req: Request) => Promise<Response>;

describe('Razorpay Verify Edge Function (payment integrity)', () => {
  beforeAll(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const g = globalThis as any;
    g.__realFetch = g.fetch;
    g.fetch = fetchMock;
    await import('../../../supabase/functions/razorpay-verify/index.ts');
    // Capture before beforeEach's clearAllMocks wipes the spy's calls.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    handler = (Deno.serve as any).mock.calls[0][0];
  });

  beforeEach(() => {
    vi.clearAllMocks();
    rpc.mockResolvedValue({ data: null, error: null });
    // Reset default happy-path state
    currentOrder.razorpay_order_id = 'order_B_rzp';
    apiPayment.id = 'pay_B';
    apiPayment.order_id = 'order_B_rzp';
    apiPayment.status = 'captured';
    apiPayment.amount = 100000;
  });

  afterEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).fetch = fetchMock;
  });

  it('accepts a genuine checkout and records the API-returned amount', async () => {
    const sig = await sign('cafe_secret', 'order_B_rzp|pay_B');
    const { res, body } = await callVerify({
      rzpOrderId: 'order_B_rzp',
      rzpPaymentId: 'pay_B',
      signature: sig,
      orderId: '00000000-0000-0000-0000-00000000000B',
    });

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.razorpay.com/v1/payments/pay_B',
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: expect.stringContaining('Basic') }) }),
    );
    expect(rpc).toHaveBeenCalledWith('record_payment_capture', expect.objectContaining({
      _order_id: '00000000-0000-0000-0000-00000000000B',
      _rzp_payment_id: 'pay_B',
      _paid_amount_paise: 100000, // from the Razorpay API, not the DB row
    }));
  });

  it('BLOCKS the cross-order replay exploit (cheap order A signature on expensive order B)', async () => {
    // Attacker paid ₹10 order A (rzp order_A/pay_A), replays its genuine
    // signature against their ₹1000 order B. Signature is VALID — only the
    // rzp-order-id ↔ DB-order binding check stops it.
    currentOrder.razorpay_order_id = 'order_B_rzp';
    const sig = await sign('cafe_secret', 'order_A|pay_A'); // genuine Razorpay signature
    const { res, body } = await callVerify({
      rzpOrderId: 'order_A',
      rzpPaymentId: 'pay_A',
      signature: sig,
      orderId: '00000000-0000-0000-0000-00000000000B',
    });

    expect(res.status).toBe(400);
    expect(body.error).toMatch(/does not belong/i);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('rejects when the payment was never captured at Razorpay', async () => {
    apiPayment.status = 'authorized';
    const sig = await sign('cafe_secret', 'order_B_rzp|pay_B');
    const { res, body } = await callVerify({
      rzpOrderId: 'order_B_rzp',
      rzpPaymentId: 'pay_B',
      signature: sig,
      orderId: '00000000-0000-0000-0000-00000000000B',
    });

    expect(res.status).toBe(400);
    expect(body.error).toMatch(/not captured/i);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('rejects when the payment belongs to a different Razorpay order', async () => {
    apiPayment.order_id = 'order_SOMEONE_ELSE';
    const sig = await sign('cafe_secret', 'order_B_rzp|pay_B');
    const { res } = await callVerify({
      rzpOrderId: 'order_B_rzp',
      rzpPaymentId: 'pay_B',
      signature: sig,
      orderId: '00000000-0000-0000-0000-00000000000B',
    });

    expect(res.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('rejects a forged signature', async () => {
    const { res, body } = await callVerify({
      rzpOrderId: 'order_B_rzp',
      rzpPaymentId: 'pay_B',
      signature: 'a'.repeat(64),
      orderId: '00000000-0000-0000-0000-00000000000B',
    });

    expect(res.status).toBe(401);
    expect(body.error).toMatch(/signature/i);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('returns 500 without internals when the RPC reports an amount mismatch', async () => {
    // API says ₹10 was captured, DB order is ₹1000 → RPC must reject.
    apiPayment.amount = 1000; // ₹10 in paise
    rpc.mockResolvedValue({ data: null, error: { message: 'Payment amount mismatch' } });
    const sig = await sign('cafe_secret', 'order_B_rzp|pay_B');
    const { res, body } = await callVerify({
      rzpOrderId: 'order_B_rzp',
      rzpPaymentId: 'pay_B',
      signature: sig,
      orderId: '00000000-0000-0000-0000-00000000000B',
    });

    expect(res.status).toBe(500);
    expect(body.error).not.toMatch(/record_payment_capture|amount mismatch/i);
    expect(body.error).toBe('Payment verification failed');
  });

  it('rejects non-uuid order ids without touching the DB', async () => {
    const sig = await sign('cafe_secret', 'order_B_rzp|pay_B');
    const req = new Request('https://test.co', {
      method: 'POST',
      headers: { Authorization: 'Bearer user_jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        razorpay_order_id: 'order_B_rzp',
        razorpay_payment_id: 'pay_B',
        razorpay_signature: sig,
        order_id: 'not-a-uuid',
      }),
    });
    const res = await handler(req);
    expect(res.status).toBe(400);
    expect(mockSupabase.from).not.toHaveBeenCalled();
  });

  it('auto-refunds when cash was already collected at the counter (double-payment guard)', async () => {
    // record_payment_capture returns already_paid_cash → the SAME account
    // that took the payment must refund it in full + a log row + a clear
    // message to the customer. Never a silent "already paid".
    rpc.mockResolvedValue({ data: { id: currentOrder.id, already_paid: true, already_paid_cash: true }, error: null });
    // Payment re-fetch ok; the refund endpoint returns a refund id.
    fetchMock.mockImplementation(async (url: unknown) => {
      const u = String(url);
      if (u.includes('/refund')) return { ok: true, status: 200, json: async () => ({ id: 'rfnd_123' }) };
      return { ok: true, status: 200, json: async () => apiPayment };
    });
    const sig = await sign('cafe_secret', 'order_B_rzp|pay_B');
    const { res, body } = await callVerify({
      rzpOrderId: 'order_B_rzp',
      rzpPaymentId: 'pay_B',
      signature: sig,
      orderId: '00000000-0000-0000-0000-00000000000B',
    });

    expect(res.status).toBe(409);
    expect(body.error).toMatch(/already paid at the counter/i);
    expect(body.error).toMatch(/refund/i);
    // Refund issued against the cafe's own account, for the captured payment.
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.razorpay.com/v1/payments/pay_B/refund',
      expect.objectContaining({ method: 'POST' }),
    );
    // Audit row for the double-payment auto-refund.
    expect(mockSupabase.from).toHaveBeenCalledWith('payment_attempts');
  });

  it('surfaces 409 when the cafe has no configured payment account (no platform fallback)', async () => {
    // Food-money keys are PER-CAFE ONLY: no cafe_payment_accounts row means
    // this order cannot be verified at all — never silently fall back to
    // platform keys that would settle the money in the wrong account.
    maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    const sig = await sign('cafe_secret', 'order_B_rzp|pay_B');
    const { res, body } = await callVerify({
      rzpOrderId: 'order_B_rzp',
      rzpPaymentId: 'pay_B',
      signature: sig,
      orderId: '00000000-0000-0000-0000-00000000000B',
    });

    expect(res.status).toBe(409);
    expect(body.error).toMatch(/pay at the counter/i);
    expect(rpc).not.toHaveBeenCalled();
  });
});
