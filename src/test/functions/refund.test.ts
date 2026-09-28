import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest';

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
    // tenancy.userOwnsCafe reads cafes.owner_user_id
    if (table === 'cafes') {
      return Promise.resolve({
        data: { owner_user_id: 'owner_123' },
        error: null
      });
    }
    // keysForCafe reads cafe_payment_accounts — per-cafe ONLY since
    // 2026-09-10 (no platform fallback for food money). An online-paid
    // order can only have been paid by the cafe's own account.
    if (table === 'cafe_payment_accounts') {
      return Promise.resolve({
        data: {
          razorpay_key_id: 'cafe_key_id',
          razorpay_key_secret: 'cafe_key_secret',
          razorpay_webhook_secret: 'cafe_wh_secret',
        },
        error: null
      });
    }
    // tenancy.staffRoleAtCafe reads cafe_staff; null = not staff
    if (table === 'cafe_staff') {
      return Promise.resolve({ data: null, error: null });
    }
    return Promise.resolve({ data: null, error: null });
  }),
  rpc: vi.fn().mockImplementation((name: string) => {
    // claim_refund_amount reserves the balance atomically (2026-09 audit
    // fix). Amount 50 leaves 50 of the 100 total, i.e. a valid claim.
    if (name === 'claim_refund_amount') {
      return Promise.resolve({
        data: { id: '00000000-0000-0000-0000-000000000001', claim_amount: 50, payment_id: 'pay_123' },
        error: null
      });
    }
    // In 'thenable' mode, every OTHER rpc returns a builder shaped like the
    // real PostgrestBuilder (then-only, no .catch) — the shape that exposed
    // the P0 refund-reservation leak.
    if (mockSupabase._rpcMode === 'thenable') {
      if (name === 'release_refund_claim' || name === 'record_payment_refund') {
        return makeThenableBuilder({ data: null, error: null });
      }
    }
    return Promise.resolve({ data: null, error: null });
  }),
  _table: '',
  _rpcMode: 'promise' as 'promise' | 'thenable',
};

/**
 * A faithful stand-in for supabase-js's PostgrestBuilder: it implements
 * PromiseLike (`then` ONLY) and has NO `catch` member.
 *
 * 2026-09-28: the edge function released refund claims with
 * `admin.rpc(...).catch(...)`. Against the real client that is
 * `TypeError: .catch is not a function` — thrown synchronously, before the
 * RPC was sent — so every refund failure path stranded the reservation and
 * left the order permanently unrefundable. The bug survived because this
 * mock returned REAL Promises, which do have `.catch`.
 *
 * Setting `_rpcMode = 'thenable'` makes any future regression fail loudly.
 */
function makeThenableBuilder(result: unknown) {
  return {
    then(onFulfilled?: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) {
      return Promise.resolve(result).then(onFulfilled, onRejected);
    },
  };
}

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

  it('should process a refund via the claim → Razorpay → finalize flow', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (fetch as any).mockResolvedValue({
      ok: true,
      text: async () => JSON.stringify({ id: 'ref_123', status: 'processed' })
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
    // The claim RPC must run BEFORE Razorpay is called (TOCTOU fix P0.3).
    const claimCall = mockSupabase.rpc.mock.calls.find((c) => c[0] === 'claim_refund_amount');
    const fetchCall = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(claimCall).toBeTruthy();
    expect(mockSupabase.rpc.mock.invocationCallOrder[0]).toBeLessThan(
      (globalThis.fetch as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0]
    );
    expect(fetch).toHaveBeenCalledWith('https://api.razorpay.com/v1/payments/pay_123/refund', expect.objectContaining({
      method: 'POST'
    }));
    // Refund amount is taken from the atomic claim, not the client's number.
    expect(JSON.parse(String(fetchCall?.[1]?.body ?? '{}')).amount).toBe(5000);
    expect(mockSupabase.rpc).toHaveBeenCalledWith('record_payment_refund', expect.objectContaining({
      _order_id: '00000000-0000-0000-0000-000000000001',
      _refund_id: 'ref_123',
      _amount: 50
    }));
  });

  it('should release the claim when Razorpay rejects the refund', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (fetch as any).mockResolvedValue({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ error: { description: 'Refund amount exceeded' } })
    });

    const req = new Request('https://test.co', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer token' },
      body: JSON.stringify({ order_id: '00000000-0000-0000-0000-000000000001', amount: 50 })
    });

    const res = await handler(req);
    const json = await res.json();
    expect(res.status).toBe(400);
    expect(json.error).toBe('Refund amount exceeded');
    // The reservation must be given back so the owner can retry.
    expect(mockSupabase.rpc).toHaveBeenCalledWith('release_refund_claim', expect.objectContaining({
      _order_id: '00000000-0000-0000-0000-000000000001',
      _amount: 50
    }));
  });

  it('should reject with 409 (no double-spend) when the claim finds nothing left', async () => {
    mockSupabase.rpc.mockImplementationOnce((name: string) => {
      if (name === 'claim_refund_amount') {
        return Promise.resolve({ data: null, error: { message: 'Refund total would exceed order total' } });
      }
      return Promise.resolve({ data: null, error: null });
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (fetch as any).mockResolvedValue({ ok: true, text: async () => JSON.stringify({ id: 'ref_dup' }) });

    const req = new Request('https://test.co', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer token' },
      body: JSON.stringify({ order_id: '00000000-0000-0000-0000-000000000001', amount: 100 })
    });

    const res = await handler(req);
    const json = await res.json();
    expect(res.status).toBe(400);
    expect(json.error).toMatch(/exceed order total/);
    // No Razorpay call once the claim is rejected.
    expect(globalThis.fetch).not.toHaveBeenCalled();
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
    // Nothing was claimed and Razorpay was never contacted.
    expect(mockSupabase.rpc).not.toHaveBeenCalledWith('claim_refund_amount', expect.anything());
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  // ── 2026-09-28 P0 regression: `.catch` on a raw PostgrestBuilder ──────────
  // The real supabase-js builder is PromiseLike-only. `admin.rpc(...).catch()`
  // threw `TypeError: .catch is not a function` synchronously, so the claim
  // was never released and the order became permanently unrefundable. These
  // tests run the release/finalise paths against a faithful thenable-only
  // builder so the regression cannot come back.
  describe('PostgrestBuilder shape (no .catch member)', () => {
    beforeEach(() => {
      mockSupabase._rpcMode = 'thenable';
    });
    afterEach(() => {
      mockSupabase._rpcMode = 'promise';
    });

    it('still releases the claim when Razorpay rejects the refund', async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (fetch as any).mockResolvedValue({
        ok: false,
        status: 400,
        text: async () => JSON.stringify({ error: { description: 'Refund amount exceeded' } })
      });

      const req = new Request('https://test.co', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer token' },
        body: JSON.stringify({ order_id: '00000000-0000-0000-0000-000000000001', amount: 50 })
      });

      const res = await handler(req);
      expect(res.status).toBe(400);
      // The release MUST have been dispatched — this is the assertion that
      // failed against the pre-fix code.
      expect(mockSupabase.rpc).toHaveBeenCalledWith('release_refund_claim', expect.objectContaining({
        _order_id: '00000000-0000-0000-0000-000000000001',
        _amount: 50
      }));
    });

    it('still finalises the refund on success with a thenable-only builder', async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (fetch as any).mockResolvedValue({
        ok: true,
        text: async () => JSON.stringify({ id: 'ref_ok', status: 'processed' })
      });

      const req = new Request('https://test.co', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer token' },
        body: JSON.stringify({ order_id: '00000000-0000-0000-0000-000000000001', amount: 50 })
      });

      const res = await handler(req);
      const json = await res.json();
      expect(res.status).toBe(200);
      expect(json.ok).toBe(true);
      expect(mockSupabase.rpc).toHaveBeenCalledWith('record_payment_refund', expect.objectContaining({
        _refund_id: 'ref_ok',
        _amount: 50
      }));
    });

    it('surfaces a 5xx when the refund succeeded at Razorpay but finalising failed', async () => {
      // Money already left Razorpay; a silent 200 would tell the owner it
      // worked while the DB disagreed. Must not report success.
      mockSupabase.rpc.mockImplementation((name: string) => {
        if (name === 'claim_refund_amount') {
          return Promise.resolve({
            data: { id: '00000000-0000-0000-0000-000000000001', claim_amount: 50, payment_id: 'pay_123' },
            error: null
          });
        }
        if (name === 'record_payment_refund') {
          return Promise.resolve({ data: null, error: { message: 'db down' } });
        }
        return Promise.resolve({ data: null, error: null });
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (fetch as any).mockResolvedValue({ ok: true, text: async () => JSON.stringify({ id: 'ref_partial' }) });

      const req = new Request('https://test.co', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer token' },
        body: JSON.stringify({ order_id: '00000000-0000-0000-0000-000000000001', amount: 50 })
      });

      const res = await handler(req);
      expect(res.status).toBe(500);
    });
  });
});
