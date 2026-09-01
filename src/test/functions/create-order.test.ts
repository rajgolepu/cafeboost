import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';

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

// Mock Supabase client
const mockSupabase = {
  auth: {
    getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user_123' } }, error: null }),
  },
  from: vi.fn().mockReturnThis(),
  select: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  single: vi.fn().mockResolvedValue({
    data: {
      id: '00000000-0000-0000-0000-000000000001',
      cafe_id: 'cafe_123',
      total_amount: 100,
      payment_status: 'pending'
    },
    error: null
  }),
  update: vi.fn().mockReturnThis(),
  insert: vi.fn().mockResolvedValue({ data: null, error: null }),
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
  });

  it('should create a Razorpay order', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (fetch as any).mockResolvedValue({
      ok: true,
      json: async () => ({ id: 'rzp_ord_123', status: 'created' })
    });

    const req = new Request('https://test.co', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: '00000000-0000-0000-0000-000000000001' })
    });

    const res = await handler(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.razorpay_order_id).toBe('rzp_ord_123');
    expect(fetch).toHaveBeenCalledWith('https://api.razorpay.com/v1/orders', expect.objectContaining({
      method: 'POST'
    }));
    expect(mockSupabase.update).toHaveBeenCalledWith({ razorpay_order_id: 'rzp_ord_123' });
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
