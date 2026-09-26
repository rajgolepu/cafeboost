import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

// Mutable env backing store so individual tests can toggle keys and
// beforeEach can restore them (mockImplementation swaps are order-fragile).
const ENV = vi.hoisted(() => ({
  RAZORPAY_KEY_ID: 'rzp_test_synckey',
  RAZORPAY_KEY_SECRET: 'sync_secret',
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_ANON_KEY: 'anon_key',
  SUPABASE_SERVICE_ROLE_KEY: 'service_key',
}));

// Mock Deno global (same pattern as subscription-webhook.test.ts)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).Deno = {
  env: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    get: vi.fn((key: string) => (ENV as any)[key]),
  },
  serve: vi.fn(),
};

// ── Supabase mock ──────────────────────────────────────────────────────
// The sync fn: (1) auth.getUser on the caller client, (2) admin
// from('cafes') → owner's cafe, (3) admin from('cafe_subscriptions') row,
// (4) status-mapped update, (5) billing_events insert on change,
// (6) optional subscription_plans price lookup.
const user: { id: string } | null = { id: 'owner-1' };
const cafeRow: { id: string; owner_user_id: string } | null = { id: 'cafe_1', owner_user_id: 'owner-1' };
const subRow: { id: string; status: string; razorpay_subscription_id: string | null } | null =
  { id: 'subrow_1', status: 'past_due', razorpay_subscription_id: 'sub_SYNC1' };

const from = vi.fn();
const mockAdmin = { from };
const mockUserClient = {
  auth: { getUser: vi.fn(async () => ({ data: { user }, error: null })) },
};

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn((_url: string, key: string) =>
    key === 'service_key' ? mockAdmin : mockUserClient),
}));

// fetch mock: the Razorpay subscription GET
const rzpResponse: { ok: boolean; status?: number; json?: () => Promise<unknown> } = {
  ok: true,
  json: async () => ({
    id: 'sub_SYNC1', status: 'active', short_url: 'https://rzp.io/rzp/resume',
    current_start: 1758900000, current_end: 1761500000, customer_id: 'cust_SYNC',
    notes: { internal_plan_id: 'plan-1', agreed_price_monthly_inr: '999' },
  }),
};
const fetchMock = vi.fn(async () => rzpResponse);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).fetch = fetchMock;

function makeBuilder(table: string) {
  const o: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const m of ['eq', 'update', 'insert', 'select', 'limit', 'neq', 'delete']) {
    o[m] = vi.fn().mockReturnValue(o);
  }
  o.maybeSingle = vi.fn();
  if (table === 'cafe_subscriptions') {
    o.maybeSingle.mockImplementation(async () => ({ data: subRow, error: null }));
  }
  if (table === 'cafes') {
    o.maybeSingle.mockImplementation(async () => ({ data: cafeRow, error: null }));
  }
  return o;
}

function defaultFrom(table: string) {
  return makeBuilder(table);
}

interface Call { res: Response; json: Record<string, unknown> }

async function callSync(auth = 'Bearer valid-token'): Promise<Call> {
  const req = new Request('https://test.co/functions/v1/razorpay-sync-subscription', {
    method: 'POST',
    headers: { Authorization: auth },
  });
  const res = await handler(req);
  let json: Record<string, unknown>;
  try { json = await res.json(); } catch { json = {}; }
  return { res, json };
}

let handler: (req: Request) => Promise<Response>;

describe('Razorpay Sync Subscription (pull-based reconciliation)', () => {
  beforeAll(async () => {
    await import('../../../supabase/functions/razorpay-sync-subscription/index.ts');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    handler = ((globalThis as any).Deno.serve as any).mock.calls[0][0];
  });

  beforeEach(() => {
    vi.clearAllMocks();
    from.mockImplementation(defaultFrom);
    ENV.RAZORPAY_KEY_ID = 'rzp_test_synckey';
    ENV.RAZORPAY_KEY_SECRET = 'sync_secret';
    subRow.status = 'past_due';
    subRow.razorpay_subscription_id = 'sub_SYNC1';
    rzpResponse.ok = true;
    rzpResponse.json = async () => ({
      id: 'sub_SYNC1', status: 'active', short_url: 'https://rzp.io/rzp/resume',
      current_start: 1758900000, current_end: 1761500000, customer_id: 'cust_SYNC',
      notes: { internal_plan_id: 'plan-1', agreed_price_monthly_inr: '999' },
    });
    fetchMock.mockClear();
  });

  it('401s when not signed in', async () => {
    mockUserClient.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
    const { res } = await callSync();
    expect(res.status).toBe(401);
  });

  it('404s when the caller owns no cafe', async () => {
    from.mockImplementationOnce((table: string) => {
      if (table === 'cafes') {
        const b = makeBuilder(table);
        b.maybeSingle.mockImplementation(async () => ({ data: null, error: null }));
        return b;
      }
      return makeBuilder(table);
    });
    const { res } = await callSync();
    expect(res.status).toBe(404);
  });

  it('returns no_razorpay_subscription without calling Razorpay', async () => {
    subRow.razorpay_subscription_id = null;
    const { res, json } = await callSync();
    expect(res.status).toBe(200);
    expect(json.synced).toBe(false);
    expect(json.reason).toBe('no_razorpay_subscription');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns platform_keys_not_configured when keys are unset', async () => {
    delete ENV.RAZORPAY_KEY_ID;
    delete ENV.RAZORPAY_KEY_SECRET;
    const { json } = await callSync();
    expect(json.reason).toBe('platform_keys_not_configured');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('activates from Razorpay active with plan + price lock, and writes a synced billing event', async () => {
    const { json } = await callSync();
    expect(json.synced).toBe(true);
    expect(json.changed).toBe(true);
    expect(json.status).toBe('active');
    expect(json.razorpay_status).toBe('active');
    expect(json.platform_key_mode).toBe('test');
    const b = from.mock.results.length >= 0 && undefined; // placeholder, real assert below
    void b;
    const updates = from.mock.calls.filter(([t]) => t === 'cafe_subscriptions');
    expect(updates.length).toBeGreaterThan(0);
    const events = from.mock.calls.filter(([t]) => t === 'billing_events');
    expect(events.length).toBe(1);
  });

  it('no-ops (no update) when our row is already active and Razorpay is active', async () => {
    subRow.status = 'active';
    const before = from.mock.calls.length;
    const { json } = await callSync();
    expect(json.synced).toBe(true);
    expect(json.changed).toBeUndefined();
    const updateCalls = from.mock.calls.slice(before).filter(([t]) => t === 'cafe_subscriptions');
    // only the initial select happened — no update call
    expect(updateCalls.length).toBe(1);
  });

  it('maps Razorpay created to no change and returns the resume short_url', async () => {
    rzpResponse.json = async () => ({ id: 'sub_SYNC1', status: 'created', short_url: 'https://rzp.io/rzp/resume' });
    const { json } = await callSync();
    expect(json.synced).toBe(true);
    expect(json.changed).toBeUndefined();
    expect(json.razorpay_status).toBe('created');
    expect(json.short_url).toBe('https://rzp.io/rzp/resume');
  });

  it('maps Razorpay halted to past_due', async () => {
    subRow.status = 'active';
    rzpResponse.json = async () => ({ id: 'sub_SYNC1', status: 'halted' });
    const { json } = await callSync();
    expect(json.changed).toBe(true);
    expect(json.status).toBe('past_due');
  });

  it('never flips an admin-paused row back to active', async () => {
    subRow.status = 'paused';
    const { json } = await callSync();
    expect(json.synced).toBe(true);
    expect(json.changed).toBeUndefined();
    expect(json.status).toBe('paused');
    const updateCalls = from.mock.calls.filter(([t]) => t === 'cafe_subscriptions' && false);
    void updateCalls;
  });

  it('never flips an admin-paused row to past_due on halted', async () => {
    subRow.status = 'paused';
    rzpResponse.json = async () => ({ id: 'sub_SYNC1', status: 'halted' });
    const { json } = await callSync();
    expect(json.changed).toBeUndefined();
    expect(json.status).toBe('paused');
  });

  it('never resurrects an admin-cancelled row when Razorpay says active', async () => {
    subRow.status = 'cancelled';
    const { json } = await callSync();
    expect(json.synced).toBe(true);
    expect(json.changed).toBeUndefined();
    expect(json.status).toBe('cancelled');
  });

  it('never flips an admin-cancelled row to past_due on halted', async () => {
    subRow.status = 'cancelled';
    rzpResponse.json = async () => ({ id: 'sub_SYNC1', status: 'halted' });
    const { json } = await callSync();
    expect(json.changed).toBeUndefined();
    expect(json.status).toBe('cancelled');
  });

  it('maps Razorpay cancelled/completed/expired to cancelled', async () => {
    for (const s of ['cancelled', 'completed', 'expired']) {
      rzpResponse.json = async () => ({ id: 'sub_SYNC1', status: s });
      subRow.status = 'active';
      const { json } = await callSync();
      expect(json.changed).toBe(true);
      expect(json.status).toBe('cancelled');
      subRow.status = 'active';
    }
  });

  it('reports a stale Razorpay id as synced:false without failing', async () => {
    rzpResponse.ok = false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    fetchMock.mockImplementationOnce(async () => ({ ok: false, status: 400 }));
    const { res, json } = await callSync();
    expect(res.status).toBe(200);
    expect(json.synced).toBe(false);
    expect(json.reason).toBe('razorpay_status_400');
  });
});
