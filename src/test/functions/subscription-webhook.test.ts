import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

// Mock Deno global
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).Deno = {
  env: {
    get: vi.fn((key: string) => {
      if (key === 'RAZORPAY_SUBSCRIPTION_WEBHOOK_SECRET') return 'sub_wh_secret';
      if (key === 'SUPABASE_URL') return 'https://test.supabase.co';
      if (key === 'SUPABASE_SERVICE_ROLE_KEY') return 'test_service_key';
      return undefined;
    }),
  },
  serve: vi.fn(),
};

// ── Supabase mock ──────────────────────────────────────────────────────
// The webhook: (1) finds the cafe_subscription by razorpay_subscription_id
// (from('cafe_subscriptions').select().eq().maybeSingle()), (2) CLAIMS the
// event via from('billing_events').upsert(..., opts).select('id') —
// [row] on first delivery, [] on duplicate — then (3) runs the state
// machine on cafe_subscriptions (.update().eq()).
//
// Builders are tracked per table (last builder per table wins) so tests can
// assert exactly which table chains ran.
const claimResult: { id: string }[] = [{ id: 'event_row_1' }];
const subRow: { id: string; cafe_id: string } | null = {
  id: 'sub_row_1',
  cafe_id: 'cafe_123',
};

const rpc = vi.fn().mockResolvedValue({ data: null, error: null });
const tableBuilders = new Map<string, Record<string, ReturnType<typeof vi.fn>>>();

function makeBuilder(table: string): Record<string, ReturnType<typeof vi.fn>> {
  const o: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const m of ['eq', 'update', 'insert', 'upsert', 'select', 'limit', 'neq', 'delete']) {
    o[m] = vi.fn().mockReturnValue(o);
  }
  o.single = vi.fn().mockResolvedValue({ data: null, error: null });
  o.maybeSingle = vi.fn().mockImplementation(async () => ({ data: subRow, error: null }));

  if (table === 'billing_events') {
    // The claim: .upsert(payload, opts).select('id') → terminal promise
    // resolving to { data: claimResult, error: null }.
    const terminal = vi.fn().mockImplementation(async () => ({ data: claimResult, error: null }));
    const rawSelect = o.select;
    o.select = vi.fn().mockImplementation((...args: unknown[]) =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      args[0] === 'id' ? terminal() : (rawSelect as any)(...args));
    o.upsert = vi.fn().mockImplementation(() => ({ select: o.select }));
  }
  return o;
}

function defaultFrom(table: string): Record<string, ReturnType<typeof vi.fn>> {
  const b = makeBuilder(table);
  tableBuilders.set(table, b);
  return b;
}

const from = vi.fn().mockImplementation(defaultFrom);
const mockSupabase = { rpc, from };

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => mockSupabase,
}));

async function sign(secret: string, body: string) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

interface SubEvent {
  event: string;
  sub_id?: string;
  payment_id?: string;
  amount?: number;
  notes?: Record<string, unknown>;
}

async function callWebhook(evt: SubEvent) {
  const payload = {
    event: evt.event,
    payload: {
      subscription: { entity: { id: evt.sub_id ?? 'sub_EvorxnTfWUeAym', notes: evt.notes ?? {} } },
      payment: evt.payment_id
        ? { entity: { id: evt.payment_id, amount: evt.amount ?? 249900, subscription_id: evt.sub_id ?? 'sub_EvorxnTfWUeAym' } }
        : undefined,
    },
  };
  const body = JSON.stringify(payload);
  const signature = await sign('sub_wh_secret', body);
  const req = new Request('https://test.co', {
    method: 'POST',
    headers: { 'x-razorpay-signature': signature },
    body,
  });
  const res = await handler(req);
  return { res, text: await res.text() };
}

/** update() calls recorded against cafe_subscriptions in this test run. */
function cafeSubUpdates() {
  const b = tableBuilders.get('cafe_subscriptions');
  return b ? b.update.mock.calls : [];
}

let handler: (req: Request) => Promise<Response>;

describe('Razorpay Subscription Webhook (insert-first idempotency)', () => {
  beforeAll(async () => {
    await import('../../../supabase/functions/razorpay-subscription-webhook/index.ts');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    handler = (Deno.serve as any).mock.calls[0][0];
  });

  beforeEach(() => {
    vi.clearAllMocks();
    tableBuilders.clear();
    from.mockImplementation(defaultFrom);
    claimResult.length = 0;
    claimResult.push({ id: 'event_row_1' });
  });

  it('activates the subscription on first delivery of subscription.activated', async () => {
    const { res } = await callWebhook({
      event: 'subscription.activated',
      notes: { internal_plan_id: 'plan_uuid_1', agreed_price_monthly_inr: 2499 },
    });
    expect(res.status).toBe(200);
    // State machine ran: cafe_subscriptions got the activation update,
    // with the plan + locked price from the notes.
    const updates = cafeSubUpdates();
    expect(updates.length).toBeGreaterThan(0);
    const patch = updates[0][0] as Record<string, unknown>;
    expect(patch.status).toBe('active');
    expect(patch.plan_id).toBe('plan_uuid_1');
    expect(patch.subscribed_price_monthly_inr).toBe(2499);
  });

  it('skips the state machine when the event is a Razorpay retry (claim empty)', async () => {
    claimResult.length = 0; // upsert().select('id') → [] → duplicate delivery
    const { res } = await callWebhook({ event: 'subscription.charged', payment_id: 'pay_1' });
    expect(res.status).toBe(200);
    // The claim WAS attempted (that IS the dedup check)…
    expect(tableBuilders.get('billing_events')?.upsert).toHaveBeenCalled();
    // …but cafe_subscriptions was never touched on a retry.
    expect(cafeSubUpdates().length).toBe(0);
  });

  it('runs the state machine on FIRST delivery of subscription.charged', async () => {
    const { res } = await callWebhook({ event: 'subscription.charged', payment_id: 'pay_1' });
    expect(res.status).toBe(200);
    expect(cafeSubUpdates().length).toBe(1);
  });

  it('marks past_due on subscription.halted', async () => {
    const { res } = await callWebhook({ event: 'subscription.halted' });
    expect(res.status).toBe(200);
    const updates = cafeSubUpdates();
    expect(updates.length).toBe(1);
    expect((updates[0][0] as Record<string, unknown>).status).toBe('past_due');
  });

  it('marks cancelled on subscription.cancelled', async () => {
    const { res } = await callWebhook({ event: 'subscription.cancelled' });
    expect(res.status).toBe(200);
    const updates = cafeSubUpdates();
    expect(updates.length).toBe(1);
    expect((updates[0][0] as Record<string, unknown>).status).toBe('cancelled');
  });

  it('deletes the claim row (compensation) when the state machine fails', async () => {
    // The SECOND from('cafe_subscriptions') call is the state machine's
    // update (the first is the lookup). Make its update chain reject AFTER
    // the claim succeeded → the webhook must delete the billing_events
    // claim row and 500 so Razorpay retries cleanly instead of being
    // deduped into skipping the transition forever.
    let subCalls = 0;
    const executeDelete = vi.fn().mockResolvedValue({ data: null, error: null });
    from.mockImplementation((table: string) => {
      if (table === 'cafe_subscriptions') {
        subCalls++;
        if (subCalls === 2) {
          const fail = makeBuilder('cafe_subscriptions');
          fail.update = vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue(Promise.reject(new Error('db exploded'))),
          }) as unknown as typeof fail.update;
          tableBuilders.set(table, fail);
          return fail;
        }
      }
      const builder = defaultFrom(table);
      if (table === 'billing_events') {
        builder.delete.mockImplementation(() => {
          builder.then = vi.fn().mockImplementation((resolve, reject) => executeDelete().then(resolve, reject));
          return builder;
        });
      }
      return builder;
    });

    const { res } = await callWebhook({ event: 'subscription.halted' });
    expect(res.status).toBe(500);
    // The claim row was deleted, targeted at the claimed row's id.
    const billing = tableBuilders.get('billing_events');
    expect(executeDelete).toHaveBeenCalledTimes(1);
    expect(billing?.delete).toHaveBeenCalled();
    expect(billing ? (billing.eq as ReturnType<typeof vi.fn>).mock.calls : []).toContainEqual(['id', 'event_row_1']);
  });

  it('rejects invalid signatures with 401', async () => {
    const req = new Request('https://test.co', {
      method: 'POST',
      headers: { 'x-razorpay-signature': 'deadbeef' },
      body: JSON.stringify({ event: 'subscription.activated', payload: {} }),
    });
    const res = await handler(req);
    expect(res.status).toBe(401);
  });

  it('returns 500 when the webhook secret is unset', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const envGet = (Deno.env.get as any);
    envGet.mockImplementationOnce(() => undefined);
    const req = new Request('https://test.co', {
      method: 'POST',
      headers: { 'x-razorpay-signature': 'x' },
      body: '{}',
    });
    const res = await handler(req);
    expect(res.status).toBe(500);
  });
});
