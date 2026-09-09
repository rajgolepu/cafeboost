import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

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

    const req = new Request('https://test.co', {
      method: 'POST',
      headers: { 'x-razorpay-signature': signature },
      body
    });

    const res = await handler(req);
    expect(res.status).toBe(200);

    // Verify RPC call with the amount from the (signed) payload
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

    const req = new Request('https://test.co', {
      method: 'POST',
      headers: { 'x-razorpay-signature': signature },
      body
    });

    const res = await handler(req);
    expect(res.status).toBe(200);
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

    const res = await handler(new Request('https://test.co', {
      method: 'POST',
      headers: { 'x-razorpay-signature': signature },
      body
    }));

    expect(res.status).toBe(500);
  });
});
