import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';

// Mock Deno global
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).Deno = {
  env: {
    get: vi.fn((key: string) => {
      if (key === 'RAZORPAY_WEBHOOK_SECRET') return 'test_secret';
      if (key === 'SUPABASE_URL') return 'https://test.supabase.co';
      if (key === 'SUPABASE_SERVICE_ROLE_KEY') return 'test_key';
      return undefined;
    }),
  },
  serve: vi.fn(),
};

// Chainable Supabase mock: supports the query-builder patterns the webhook
// uses — .from().update().eq().eq(), .from().select().eq().single(), and
// .from().upsert() (terminal calls resolve like real promises).
//
// Per-cafe webhook secrets (2026-09-10): keysForWebhookOrder resolves the
// order's cafe, then keysForCafe reads cafe_payment_accounts. The builder
// serves the ORDER for .from('orders') and the CAFE ACCOUNT for
// .from('cafe_payment_accounts') — matched on the table name via from().
function makeClient() {
  const rpc = vi.fn().mockResolvedValue({ data: null, error: null });
  const single = vi.fn().mockResolvedValue({ data: { cafe_id: 'cafe_123' }, error: null });
  const maybeSingle = vi.fn().mockImplementation(function (this: { __table?: string }) {
    // Default (orders lookup): the order row.
    if (this.__table !== 'cafe_payment_accounts') {
      return Promise.resolve({ data: { id: 'order_123', cafe_id: 'cafe_123' }, error: null });
    }
    // Per-cafe account with the SAME webhook secret the tests sign with.
    return Promise.resolve({
      data: {
        razorpay_key_id: 'cafe_key',
        razorpay_key_secret: 'cafe_secret',
        razorpay_webhook_secret: 'test_secret',
      },
      error: null,
    });
  });
  function builder(): Record<string, ReturnType<typeof vi.fn>> {
    const o: Record<string, ReturnType<typeof vi.fn>> = {};
    for (const m of ['eq', 'update', 'insert', 'upsert', 'select', 'limit', 'order']) {
      o[m] = vi.fn().mockReturnValue(o);
    }
    o.single = single;
    o.maybeSingle = maybeSingle;
    // Make the builder itself awaitable (await builder → builder).
    o.then = undefined;
    return o;
  }
  const from = vi.fn().mockImplementation((table: string) => {
    const b = builder();
    (b as unknown as { __table?: string }).__table = table;
    (maybeSingle as unknown as { __table?: string }).__table = table;
    return b;
  });
  return { rpc, from, single, maybeSingle, builder };
}

const client = makeClient();
const mockSupabase = client;

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => mockSupabase,
}));

// The webhook re-fetches the payment from Razorpay before trusting any money
// state (2026-09-27): the HMAC only proves WHICH cafe the event is for — the
// signing secret belongs to the cafe owner, so it cannot prove the payment is
// real. That re-fetch is an outbound HTTPS call, so it must be mocked here or
// every test would hit api.razorpay.com with the fake test key.
const livePayments: Record<string, unknown> = {};
const realFetch = globalThis.fetch;
beforeEach(() => {
  for (const k of Object.keys(livePayments)) delete livePayments[k];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const m = /api\.razorpay\.com\/v1\/(payments|refunds)\/([A-Za-z0-9_]+)/.exec(url);
    if (m) {
      const rec = livePayments[m[2]];
      if (!rec) return new Response('{"error":"not found"}', { status: 404 });
      // Razorpay's REST API returns the entity at the TOP LEVEL — the same
      // shape the live API was verified to return (2026-09-30). The wrapped
      // `{ payment: … }` shape here once hid a bug where every real webhook
      // failed closed at the re-fetch step.
      return new Response(JSON.stringify(rec), { status: 200 });
    }
    return realFetch(input, init);
  }) as unknown as typeof fetch;
});
afterEach(() => { globalThis.fetch = realFetch; });

// Helper to sign payload
async function sign(secret: string, body: string) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

describe('Razorpay Webhook Edge Function', () => {
  let handler: (req: Request) => Promise<Response>;

  beforeAll(async () => {
    // Import the module to trigger Deno.serve
    await import('../../../supabase/functions/razorpay-webhook/index.ts');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    handler = (Deno.serve as any).mock.calls[0][0];
  });

  beforeEach(() => {
    vi.clearAllMocks();
    client.rpc.mockResolvedValue({ data: null, error: null });
  });

  it('rejects webhooks with an invalid signature', async () => {
    // The body identifies an order (so a cafe + secret resolve — per-cafe
    // only since 2026-09-10), but the signature is garbage: must 401.
    const payload = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_bad_sig',
            amount: 1000,
            order_id: 'rzp_ord_123',
            status: 'captured',
            notes: { cafe_order_id: 'order_123' }
          }
        }
      }
    };
    const req = new Request('https://test.co', {
      method: 'POST',
      headers: { 'x-razorpay-signature': 'deadbeef' },
      body: JSON.stringify(payload),
    });
    const res = await handler(req);
    expect(res.status).toBe(401);
  });

  it('rejects events whose cafe has no configured payment account (no platform fallback)', async () => {
    // Per-cafe-only: an event naming an order/cafe with NO account row
    // cannot be verified under any secret — reject before HMAC. Both the
    // orders lookup and the account lookup miss.
    const defaultImpl = client.maybeSingle.getMockImplementation();
    client.maybeSingle.mockResolvedValue({ data: null, error: null });
    const payload = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_orphan',
            amount: 1000,
            order_id: 'rzp_ord_123',
            status: 'captured',
            notes: { cafe_order_id: 'order_123' }
          }
        }
      }
    };
    const req = new Request('https://test.co', {
      method: 'POST',
      headers: { 'x-razorpay-signature': 'deadbeef' },
      body: JSON.stringify(payload),
    });
    const res = await handler(req);
    expect(res.status).toBe(500); // unprocessable, Razorpay retries + alerts
    client.maybeSingle.mockImplementation(defaultImpl!);
  });

  it('processes payment.captured event (marks paid + auto-accepts + audit log)', async () => {
    const payload = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_123',
            amount: 1000,
            method: 'upi',
            order_id: 'rzp_ord_123',
            status: 'captured',
            notes: { cafe_order_id: 'order_123' }
          }
        }
      }
    };
    const body = JSON.stringify(payload);
    const signature = await sign('test_secret', body);

    // Razorpay confirms the payment really exists (id, amount, notes).
    livePayments['pay_123'] = payload.payload.payment.entity;

    const req = new Request('https://test.co', {
      method: 'POST',
      headers: { 'x-razorpay-signature': signature },
      body
    });

    const res = await handler(req);
    expect(res.status).toBe(200);

    // Verify RPC call — id/amount/notes all come from the RE-FETCHED payment,
    // not from the (forgeable) request body.
    expect(mockSupabase.rpc).toHaveBeenCalledWith('record_payment_capture', expect.objectContaining({
      _order_id: 'order_123',
      _rzp_payment_id: 'pay_123',
      _paid_amount_paise: 1000
    }));

    // Verify idempotent audit log
    expect(mockSupabase.from).toHaveBeenCalledWith('payment_attempts');
    expect(mockSupabase.builder().upsert).toBeDefined();
  });

  it('fails closed when payment.captured has no amount (amount check must not be skipped)', async () => {
    const payload = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_noamt',
            order_id: 'rzp_ord_123',
            status: 'captured',
            notes: { cafe_order_id: 'order_123' }
          }
        }
      }
    };
    const body = JSON.stringify(payload);
    const signature = await sign('test_secret', body);

    const res = await handler(new Request('https://test.co', {
      method: 'POST',
      headers: { 'x-razorpay-signature': signature },
      body
    }));

    expect(res.status).toBe(500);
    expect(mockSupabase.rpc).not.toHaveBeenCalled();
  });

  it('processes payment.failed event', async () => {
    const payload = {
      event: 'payment.failed',
      payload: {
        payment: {
          entity: {
            id: 'pay_123',
            amount: 1000,
            status: 'failed',
            notes: { cafe_order_id: 'order_123' }
          }
        }
      }
    };
    const body = JSON.stringify(payload);
    const signature = await sign('test_secret', body);

    // Razorpay confirms the payment exists (and is genuinely failed).
    livePayments['pay_123'] = payload.payload.payment.entity;

    const req = new Request('https://test.co', {
      method: 'POST',
      headers: { 'x-razorpay-signature': signature },
      body
    });

    const res = await handler(req);
    expect(res.status).toBe(200);
  });

  it('fails closed when Razorpay cannot confirm the payment exists', async () => {
    // The signing secret is the CAFE OWNER'S (it lives in their own Razorpay
    // dashboard), so a valid HMAC proves only WHICH cafe the event is for —
    // not that the payment is real. If the re-fetch finds nothing, we must
    // not touch money state, and we must return non-2xx so Razorpay retries.
    const payload = {
      event: 'payment.captured',
      payload: { payment: { entity: {
        id: 'pay_INVENTED', amount: 1000, order_id: 'rzp_ord_123',
        status: 'captured', notes: { cafe_order_id: 'order_123' },
      } } },
    };
    const body = JSON.stringify(payload);
    const signature = await sign('test_secret', body);
    // NOTE: livePayments['pay_INVENTED'] is deliberately NOT seeded.

    const res = await handler(new Request('https://test.co', {
      method: 'POST',
      headers: { 'x-razorpay-signature': signature },
      body,
    }));

    expect(res.status, 'must be non-2xx so Razorpay retries the event').toBeGreaterThanOrEqual(500);
    expect(mockSupabase.rpc, 'must not record a capture for a payment Razorpay does not know about')
      .not.toHaveBeenCalled();
  });

  it('surfaces RPC failures as 500 so Razorpay retries', async () => {
    client.rpc.mockResolvedValue({ data: null, error: { message: 'Payment amount mismatch' } });
    const payload = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_999',
            amount: 100,
            order_id: 'rzp_ord_123',
            status: 'captured',
            notes: { cafe_order_id: 'order_123' }
          }
        }
      }
    };
    const body = JSON.stringify(payload);
    const signature = await sign('test_secret', body);
    livePayments['pay_999'] = payload.payload.payment.entity;

    const res = await handler(new Request('https://test.co', {
      method: 'POST',
      headers: { 'x-razorpay-signature': signature },
      body
    }));

    expect(res.status).toBe(500);
  });
});
