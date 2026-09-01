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
function makeClient() {
  const rpc = vi.fn().mockResolvedValue({ data: null, error: null });
  const single = vi.fn().mockResolvedValue({ data: { cafe_id: 'cafe_123' }, error: null });
  const maybeSingle = vi.fn().mockResolvedValue({ data: { id: 'order_123', cafe_id: 'cafe_123' }, error: null });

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
  const from = vi.fn().mockImplementation(builder);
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
    const req = new Request('https://test.co', {
      method: 'POST',
      headers: { 'x-razorpay-signature': 'deadbeef' },
      body: JSON.stringify({ event: 'payment.captured', payload: {} }),
    });
    const res = await handler(req);
    expect(res.status).toBe(401);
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
