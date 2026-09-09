import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

// Mock Deno global
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).Deno = {
  env: {
    get: vi.fn((key: string) => {
      if (key === 'RAZORPAY_KEY_ID') return 'test_key_id';
      if (key === 'RAZORPAY_KEY_SECRET') return 'test_key_secret';
      if (key === 'SUPABASE_URL') return 'https://test.supabase.co';
      if (key === 'SUPABASE_ANON_KEY') return 'test_anon_key';
      if (key === 'SUPABASE_SERVICE_ROLE_KEY') return 'test_service_key';
      return undefined;
    }),
  },
  serve: vi.fn(),
};

// ── Supabase mock ──────────────────────────────────────────────────────
// razorpay-create-order uses two clients: the anon client (auth.getUser +
// the caller-RLS order read via .single()) and the admin client
// (cafe_payment_accounts via maybeSingle, orders update, payment_attempts
// insert). The DB order the tests serve is controlled via `currentOrder`.
const currentOrder: {
  id: string;
  cafe_id: string;
  total_amount: number;
  payment_status: string;
  customer_user_id: string;
  razorpay_order_id: string | null;
} = {
  id: '00000000-0000-0000-0000-000000000001',
  cafe_id: 'cafe_123',
  total_amount: 100,
  payment_status: 'pending',
  customer_user_id: 'user_123',
  razorpay_order_id: null,
};

const rpc = vi.fn().mockResolvedValue({ data: null, error: null });
const single = vi.fn().mockImplementation(async () => ({ data: currentOrder, error: null }));
// keysForCafe reads cafe_payment_accounts. Per-cafe ONLY since 2026-09-10
// (no platform fallback for food money): null row → 409 "online payments
// not available". Tests that want a successful order provide a row.
const cafeAccount = {
  razorpay_key_id: 'cafe_key_id',
  razorpay_key_secret: 'cafe_key_secret',
  razorpay_webhook_secret: 'cafe_wh_secret',
};
const maybeSingle = vi.fn().mockResolvedValue({ data: cafeAccount, error: null });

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
  auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user_123' } }, error: null }) },
  rpc,
  from: vi.fn().mockImplementation(builder),
};

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => mockSupabase,
}));

// Mock fetch
globalThis.fetch = vi.fn();

describe('Razorpay Create Order Edge Function', () => {
  let handler: (req: Request) => Promise<Response>;

  beforeAll(async () => {
    await import('../../../supabase/functions/razorpay-create-order/index.ts');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    handler = (Deno.serve as any).mock.calls[0][0];
  });

  beforeEach(() => {
    vi.clearAllMocks();
    currentOrder.razorpay_order_id = null;
    currentOrder.payment_status = 'pending';
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (fetch as any).mockResolvedValue({
      ok: true,
      json: async () => ({ id: 'rzp_ord_123', status: 'created' })
    });
  });

  it('should create a Razorpay order', async () => {
    const req = new Request('https://test.co', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: '00000000-0000-0000-0000-000000000001' })
    });

    const res = await handler(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.razorpay_order_id).toBe('rzp_ord_123');
    expect(json.key_id).toBe('cafe_key_id'); // the cafe's own account
    expect(fetch).toHaveBeenCalledWith('https://api.razorpay.com/v1/orders', expect.objectContaining({
      method: 'POST'
    }));
    expect(single).toHaveBeenCalled(); // order read via caller RLS
  });

  it('uses the cafe\'s own Razorpay keys when a per-cafe account is configured', async () => {
    // cafe_payment_accounts row present → keysForCafe returns the cafe's
    // account and the client gets THAT key id for checkout.
    maybeSingle.mockResolvedValueOnce({
      data: {
        razorpay_key_id: 'cafe_key_id',
        razorpay_key_secret: 'cafe_key_secret',
        razorpay_webhook_secret: 'cafe_wh_secret',
      },
      error: null,
    });

    const req = new Request('https://test.co', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: '00000000-0000-0000-0000-000000000001' })
    });

    const res = await handler(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.key_id).toBe('cafe_key_id');
    // The Razorpay API call must be authorized as the cafe's account.
    expect(fetch).toHaveBeenCalledWith('https://api.razorpay.com/v1/orders', expect.objectContaining({
      headers: expect.objectContaining({
        Authorization: `Basic ${btoa('cafe_key_id:cafe_key_secret')}`,
      }),
    }));
  });

  it('reuses an existing razorpay order id instead of minting another', async () => {
    currentOrder.razorpay_order_id = 'rzp_ord_existing';

    const req = new Request('https://test.co', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: '00000000-0000-0000-0000-000000000001' })
    });

    const res = await handler(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.razorpay_order_id).toBe('rzp_ord_existing');
    expect(globalThis.fetch).not.toHaveBeenCalled(); // no new Razorpay order
  });

  it('should reject an already-paid order with 409', async () => {
    currentOrder.payment_status = 'paid';

    const req = new Request('https://test.co', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: '00000000-0000-0000-0000-000000000001' })
    });

    const res = await handler(req);
    expect(res.status).toBe(409);
  });

  it('should return 401 if not signed in', async () => {
    mockSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: null });

    const req = new Request('https://test.co', {
      method: 'POST',
      body: JSON.stringify({ order_id: '00000000-0000-0000-0000-000000000001' })
    });

    const res = await handler(req);
    expect(res.status).toBe(401);
  });
});
