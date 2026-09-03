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
    getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'owner_123' } }, error: null }),
  },
  from: vi.fn().mockReturnThis(),
  select: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  single: vi.fn().mockImplementation(function() {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const table = (this as any)._table;
    if (table === 'orders') {
      return Promise.resolve({
        data: {
          id: '00000000-0000-0000-0000-000000000001',
          cafe_id: 'cafe_123',
          total_amount: 100,
          razorpay_payment_id: 'pay_123',
          payment_status: 'paid'
        },
        error: null
      });
    }
    if (table === 'cafes') {
      return Promise.resolve({
        data: { owner_user_id: 'owner_123' },
        error: null
      });
    }
    return Promise.resolve({ data: null, error: null });
  }),
  maybeSingle: vi.fn().mockImplementation(function() {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const table = (this as any)._table;
    if (table === 'cafe_staff') {
      return Promise.resolve({ data: null, error: null });
    }
    return Promise.resolve({ data: null, error: null });
  }),
  rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
  _table: '',
};

// Internal helper to track which table is being queried
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(mockSupabase.from as any).mockImplementation((table: string) => {
  mockSupabase._table = table;
  return mockSupabase;
});

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => mockSupabase,
}));

// Mock fetch
globalThis.fetch = vi.fn();

describe('Razorpay Refund Edge Function', () => {
  let handler: (req: Request) => Promise<Response>;

  beforeAll(async () => {
    await import('../../../supabase/functions/razorpay-refund/index.ts');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    handler = (Deno.serve as any).mock.calls[0][0];
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should process a refund', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (fetch as any).mockResolvedValue({
      ok: true,
      json: async () => ({ id: 'ref_123', status: 'processed' })
    });

    const req = new Request('https://test.co', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: '00000000-0000-0000-0000-000000000001', amount: 50 })
    });

    const res = await handler(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.ok).toBe(true);
    expect(fetch).toHaveBeenCalledWith('https://api.razorpay.com/v1/payments/pay_123/refund', expect.objectContaining({
      method: 'POST'
    }));
    expect(mockSupabase.rpc).toHaveBeenCalledWith('record_payment_refund', expect.objectContaining({
      _order_id: '00000000-0000-0000-0000-000000000001',
      _refund_id: 'ref_123',
      _amount: 50
    }));
  });

  it('should fail if caller is not the owner', async () => {
    mockSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: { id: 'wrong_user' } }, error: null });

    const req = new Request('https://test.co', {
      method: 'POST',
      body: JSON.stringify({ order_id: '00000000-0000-0000-0000-000000000001' })
    });

    const res = await handler(req);
    const json = await res.json();
    expect(res.status).toBe(403);
    expect(json.error).toBe('Not authorised');
  });
});
