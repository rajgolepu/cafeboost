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
// razorpay-create-subscription flow:
//   auth.getUser → admin.from('cafes')…maybeSingle (caller's cafe)
//   → admin.from('subscription_plans')…maybeSingle (plan; may lack
//   razorpay_plan_id, forcing a lazy POST /v1/plans + update)
//   → admin.from('cafe_subscriptions')…maybeSingle (pending-sub reuse check)
//   → POST /v1/subscriptions → update cafe_subscriptions + billing_events
// Table-aware maybeSingle rows are controlled via `tables`.
const cafeRow = { id: '22222222-2222-4222-8222-222222222222', name: "Brew & Bite", owner_user_id: 'owner_123' };
const planRow: {
  id: string; code: string; name: string; price_monthly_inr: number; razorpay_plan_id: string | null;
} = { id: '11111111-1111-4111-8111-111111111111', code: 'growth', name: 'Growth', price_monthly_inr: 2499, price_yearly_inr: 29988, razorpay_plan_id: null };
const existingSub: { razorpay_subscription_id: string | null; status: string } | null = null;

const tables: Record<string, unknown> = {};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const anyTables = tables as any;

const rpc = vi.fn().mockResolvedValue({ data: null, error: null });

function builder(table: string): Record<string, ReturnType<typeof vi.fn>> {
  const o: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const m of ['eq', 'update', 'insert', 'upsert', 'select', 'limit', 'neq']) {
    o[m] = vi.fn().mockReturnValue(o);
  }
  o.single = vi.fn().mockResolvedValue({ data: anyTables[table] ?? null, error: null });
  o.maybeSingle = vi.fn().mockResolvedValue({ data: anyTables[table] ?? null, error: null });
  return o;
}

const from = vi.fn().mockImplementation((table: string) => builder(table));

const mockSupabase = {
  auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'owner_123' } }, error: null }) },
  rpc,
  from,
};

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => mockSupabase,
}));

// ── Razorpay API mock ──────────────────────────────────────────────────
// POST /v1/plans → plan id; POST /v1/subscriptions → subscription;
// GET /v1/subscriptions/:id → the reuse check.
const fetchMock = vi.fn().mockImplementation(async (url: string, init?: { method?: string }) => {
  if (url === 'https://api.razorpay.com/v1/plans') {
    return { ok: true, json: async () => ({ id: 'plan_rzp_1' }) };
  }
  if (url === 'https://api.razorpay.com/v1/subscriptions') {
    return { ok: true, json: async () => ({ id: 'sub_rzp_1', short_url: 'https://rzp.io/i/abc', status: 'created' }) };
  }
  if (typeof url === 'string' && url.startsWith('https://api.razorpay.com/v1/subscriptions/')) {
    return { ok: true, json: async () => ({ id: 'sub_rzp_existing', short_url: 'https://rzp.io/i/existing', status: 'created', notes: { internal_plan_id: '11111111-1111-4111-8111-111111111111' } }) };
  }
  return { ok: false, status: 404, json: async () => ({ error: { description: 'not found' } }) };
});
globalThis.fetch = fetchMock as unknown as typeof fetch;

let handler: (req: Request) => Promise<Response>;

describe('Razorpay Create Subscription Edge Function', () => {
  beforeAll(async () => {
    await import('../../../supabase/functions/razorpay-create-subscription/index.ts');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    handler = (Deno.serve as any).mock.calls[0][0];
  });

  beforeEach(() => {
    vi.clearAllMocks();
    Object.keys(tables).forEach((k) => delete tables[k]);
    tables.cafes = cafeRow;
    tables.subscription_plans = planRow;
    tables.cafe_subscriptions = existingSub;
    planRow.razorpay_plan_id = null;
  });

  function call(body: unknown, auth = 'Bearer token') {
    return handler(new Request('https://test.co', {
      method: 'POST',
      headers: { Authorization: auth, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }));
  }

  it('lazily creates the Razorpay plan, then the subscription, and saves the id WITHOUT plan_id', async () => {
    const res = await call({ plan_id: '11111111-1111-4111-8111-111111111111' });
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.subscription_id).toBe('sub_rzp_1');
    expect(json.short_url).toBe('https://rzp.io/i/abc');
    // Plan created first, subscription second.
    const urls = fetchMock.mock.calls.map((c) => c[0]);
    expect(urls[0]).toBe('https://api.razorpay.com/v1/plans');
    expect(urls[1]).toBe('https://api.razorpay.com/v1/subscriptions');
    // The subscription mandate notes carry the plan + agreed price for the
    // activation webhook to restore (billing_period defaults to monthly).
    const subCall = fetchMock.mock.calls[1];
    expect(JSON.parse(String(subCall[1]?.body)).notes).toEqual({
      cafe_id: '22222222-2222-4222-8222-222222222222',
      internal_plan_id: '11111111-1111-4111-8111-111111111111',
      billing_period: 'monthly',
      agreed_price_inr: 2499,
    });
    // cafe_subscriptions update stores ONLY razorpay_subscription_id —
    // plan_id is promoted by the activated webhook, not here.
    // (mock.calls elements are args-arrays → flat(2) to reach the patches.)
    const updateArgs = from.mock.results
      .map((r) => (r.value.update as ReturnType<typeof vi.fn>).mock.calls)
      .flat(2);
    expect(updateArgs).toContainEqual({ razorpay_plan_id: 'plan_rzp_1' });
    expect(updateArgs).toContainEqual({ razorpay_subscription_id: 'sub_rzp_1' });
    // Audit row logged. (Each insert mock call is an args-array holding
    // the row object — map to the first arg instead of flattening.)
    const insertCalls = from.mock.results
      .map((r) => (r.value.insert as ReturnType<typeof vi.fn>).mock.calls)
      .flat(2);
    const insertedRows = insertCalls.filter((c) => c && typeof c === 'object' && !Array.isArray(c));
    expect(insertedRows.length).toBeGreaterThan(0);
    expect((insertedRows[0] as Record<string, unknown>).event_type).toBe('subscription.created');
  });

  it('reuses a pending Razorpay subscription for the same plan instead of minting another', async () => {
    tables.cafe_subscriptions = { razorpay_subscription_id: 'sub_rzp_existing', status: 'trialing' };
    planRow.razorpay_plan_id = 'plan_rzp_1'; // plan already exists

    const res = await call({ plan_id: '11111111-1111-4111-8111-111111111111' });
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.reused).toBe(true);
    expect(json.subscription_id).toBe('sub_rzp_existing');
    // Only the GET happened — no new subscription was minted.
    const posts = fetchMock.mock.calls.filter((c) => c[1]?.method === 'POST');
    expect(posts.length).toBe(0);
  });

  it('mints a yearly Razorpay plan + subscription when billing_period=yearly', async () => {
    const res = await call({ plan_id: '11111111-1111-4111-8111-111111111111', billing_period: 'yearly' });
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.subscription_id).toBe('sub_rzp_1');

    const planCall = fetchMock.mock.calls.find((c) => c[0] === 'https://api.razorpay.com/v1/plans');
    const planBody = JSON.parse(String(planCall![1]?.body));
    expect(planBody.period).toBe('yearly');
    expect(planBody.item.amount).toBe(2998800); // price_yearly_inr in paise

    const subCall = fetchMock.mock.calls.find((c) => c[0] === 'https://api.razorpay.com/v1/subscriptions');
    const subBody = JSON.parse(String(subCall![1]?.body));
    expect(subBody.total_count).toBe(5);
    expect(subBody.notes.billing_period).toBe('yearly');
    expect(subBody.notes.agreed_price_inr).toBe(29988);

    // Minted id lands in the YEARLY column, monthly column untouched.
    const updateArgs = from.mock.results
      .map((r) => (r.value.update as ReturnType<typeof vi.fn>).mock.calls)
      .flat(2);
    expect(updateArgs).toContainEqual({ razorpay_yearly_plan_id: 'plan_rzp_1' });
  });

  it('returns 401 when not signed in', async () => {
    mockSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
    const res = await call({ plan_id: '11111111-1111-4111-8111-111111111111' });
    expect(res.status).toBe(401);
  });

  it('returns 404 when the caller owns no cafe', async () => {
    tables.cafes = null;
    const res = await call({ plan_id: '11111111-1111-4111-8111-111111111111' });
    expect(res.status).toBe(404);
  });

  it('returns 404 when the plan is missing or inactive', async () => {
    tables.subscription_plans = null;
    const res = await call({ plan_id: '11111111-1111-4111-8111-111111111111' });
    expect(res.status).toBe(404);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
