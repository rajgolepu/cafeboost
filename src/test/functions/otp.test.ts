import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';

// ── Deno mock ─────────────────────────────────────────────────────────
// Edge functions read env through Deno.env.get and register their
// handler via Deno.serve; both are stubbed here (same approach as
// verify.test.ts / webhook.test.ts).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).Deno = {
  env: {
    get: vi.fn((key: string) => {
      // Per-test overrides (testEnv) win over the baseline vars below.
      if (key in testEnv) return testEnv[key];
      const vars: Record<string, string | undefined> = {
        SUPABASE_URL: 'https://test.supabase.co',
        SUPABASE_ANON_KEY: 'anon_key',
        SUPABASE_SERVICE_ROLE_KEY: 'service_key',
        SMS_PROVIDER: 'console',
      };
      return vars[key];
    }),
  },
  serve: vi.fn(),
};

// Tests can flip these before (re)importing — read inside the env mock.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const testEnv: Record<string, string | undefined> = ((globalThis as any).__otpTestEnv ??= {});

// ── Supabase mock ────────────────────────────────────────────────────
// otp-send calls exactly one RPC (otp_create_request); otp-verify calls
// otp_verify_request + admin generateLink. Both clients come from the
// same createClient factory.
const rpcResults: Record<string, unknown> = {
  otp_create_request: { ok: true, code: '926873', log_id: 42, request_id: 'req-1', expires_in: 300 },
  otp_verify_request: { ok: true },
};
const rpc = vi.fn().mockImplementation(async (name: string) => {
  const r = rpcResults[name];
  if (r && typeof r === 'object' && 'error' in (r as Record<string, unknown>) && (r as { error?: string }).error) {
    return { data: r, error: null };
  }
  return { data: r, error: null };
});
const generateLink = vi.fn().mockResolvedValue({
  data: { properties: { hashed_token: 'tok_hash_123', verification_type: 'magiclink' }, user: { id: 'u1' } },
  error: null,
});

const mockSupabase = {
  auth: { admin: { generateLink } },
  rpc,
  // otp-verify reads the profile to decide the needs_details step.
  from: vi.fn().mockReturnValue({
    select: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        maybeSingle: vi.fn().mockResolvedValue({ data: { full_name: null }, error: null }),
      }),
    }),
  }),
};

vi.mock('https://esm.sh/@supabase/supabase-js@2.45.0', () => ({
  createClient: () => mockSupabase,
}));

// ── fetch mock (SMS provider adapter) ────────────────────────────────
const fetchMock = vi.fn();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).__realFetch = undefined;

async function makeReq(body: unknown, headers: Record<string, string> = {}) {
  return new Request('https://test.co/functions/v1/otp-send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

// Both modules are imported ONCE (vitest caches dynamic imports), and their
// Deno.serve handlers are captured here — beforeEach must not clear them.
let sendHandler: (r: Request) => Promise<Response>;
let verifyHandler: (r: Request) => Promise<Response>;

async function callSend(body: unknown, headers?: Record<string, string>) {
  const r = await sendHandler(await makeReq(body, headers));
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
}

async function callVerify(body: unknown, headers?: Record<string, string>) {
  const r = await verifyHandler(await makeReq(body, headers));
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
}

describe('Phone-OTP edge functions', () => {
  beforeAll(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).fetch = fetchMock;
    await import('../../../supabase/functions/otp-send/index.ts');
    await import('../../../supabase/functions/otp-verify/index.ts');
    const calls = (Deno.serve as unknown as { mock: { calls: unknown[][] } }).mock.calls;
    // Import order above determines registration order: send first, verify second.
    sendHandler = calls[0][0] as (r: Request) => Promise<Response>;
    verifyHandler = calls[1][0] as (r: Request) => Promise<Response>;
  });

  beforeEach(() => {
    vi.clearAllMocks();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).fetch = fetchMock;
    testEnv.SMS_PROVIDER = 'console';
    testEnv.SMS_GATEWAY_USER = undefined;
    testEnv.SMS_GATEWAY_PASSWORD = undefined;
    testEnv.SMS_GATEWAY_DEVICE_ID = undefined;
    testEnv.SMS_GATEWAY_URL = undefined;
    testEnv.SMS_GATEWAY_POLL_MS = '1'; // fast polls in tests
    rpcResults.otp_create_request = { ok: true, code: '926873', log_id: 42, request_id: 'req-1', expires_in: 300 };
    rpcResults.otp_verify_request = { ok: true };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (Deno.serve as any).mockClear();
  });

  afterEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).fetch = fetchMock;
  });

  describe('otp-send', () => {
    it('issues a code and NEVER exposes it in the response', async () => {
      // Phone-only auth: the raw code leaves the function only via the SMS
      // adapter. No dev-code escape hatch exists anymore.
      const { status, body } = await callSend({ phone: '+919876543210' });
      expect(status).toBe(200);
      expect(body.ok).toBe(true);
      expect(body.expires_in).toBe(300);
      expect(body.dev_code).toBeUndefined(); // raw code must stay server-side
      expect(body.code).toBeUndefined();
      expect(rpc).toHaveBeenCalledWith('otp_create_request', expect.objectContaining({ _phone: '+919876543210' }));
      expect(rpc).toHaveBeenCalledWith('otp_mark_send_success', { _log_id: 42 });
    });

    it('rejects a malformed phone before touching the DB', async () => {
      const { status, body } = await callSend({ phone: '12345' });
      expect(status).toBe(400);
      expect((body as { error: string }).error).toMatch(/valid phone number/i);
      expect(rpc).not.toHaveBeenCalled();
    });

    it('maps RPC rate-limit errors to 429', async () => {
      rpcResults.otp_create_request = { error: 'Too many codes requested. Please wait a minute.' };
      const { status, body } = await callSend({ phone: '+919876543210' });
      expect(status).toBe(429);
      expect((body as { error: string }).error).toMatch(/wait a minute/i);
    });

    it('maps other RPC in-band errors to 400', async () => {
      rpcResults.otp_create_request = { error: 'Too many codes requested. Please try again in a few minutes.' };
      const { status } = await callSend({ phone: '+919876543210' });
      expect(status).toBe(429); // "Too many" is also a rate limit
      rpcResults.otp_create_request = { error: 'Invalid phone number' };
      const r2 = await callSend({ phone: '+919876543210' });
      expect(r2.status).toBe(400);
    });

    it('exposes the code ONLY server-side — never in the response (phone-only auth)', async () => {
      // The historical OTP_DEV_EXPOSE_CODE flag is gone; even with it set
      // (stale env) the response must not carry the code.
      testEnv.OTP_DEV_EXPOSE_CODE = 'true';
      const { status, body } = await callSend({ phone: '+919876543210' });
      expect(status).toBe(200);
      expect(body.dev_code).toBeUndefined();
      expect((body as { code?: string }).code).toBeUndefined();
      expect(body.ok).toBe(true);
    });

    it('responds immediately on provider failure and does NOT log success (relay is backgrounded)', async () => {
      // Latency contract (2026-09-25): the gateway ack-poll no longer blocks
      // the response — the code is issued, the caller gets 200 at once, and
      // the provider failure is logged in the background (cooldown still
      // applies because the log row stays success=false).
      testEnv.SMS_PROVIDER = 'sms-gateway';
      testEnv.SMS_GATEWAY_USER = 'user';
      testEnv.SMS_GATEWAY_PASSWORD = 'pass';
      fetchMock.mockImplementationOnce(async () => ({ ok: false, status: 401, text: async () => '{"message":"Unauthorized"}' }));
      const { status, body } = await callSend({ phone: '+919876543210' });
      expect(status).toBe(200);
      expect((body as { ok: boolean }).ok).toBe(true);
      expect(rpc).not.toHaveBeenCalledWith('otp_mark_send_success', expect.anything());
    });

    it('sends via android-sms-gateway cloud API with Basic auth, textMessage body, and delivery poll', async () => {
      testEnv.SMS_PROVIDER = 'sms-gateway';
      testEnv.SMS_GATEWAY_USER = 'user';
      testEnv.SMS_GATEWAY_PASSWORD = 'pass';
      fetchMock
        // POST /messages → 202 accepted (cloud API contract)
        .mockImplementationOnce(async () => ({ ok: true, status: 202, json: async () => ({ id: 'msg1', state: 'Pending' }) }))
        // GET /messages/{id} → Sent
        .mockImplementationOnce(async () => ({ ok: true, status: 200, json: async () => ({ id: 'msg1', state: 'Sent' }) }));
      const { status, body } = await callSend({ phone: '+919876543210' });
      expect(status).toBe(200);
      expect(body.ok).toBe(true);
      expect(fetchMock).toHaveBeenCalledWith(
        'https://api.sms-gate.app/3rdparty/v1/messages',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            Authorization: `Basic ${btoa('user:pass')}`,
            'Content-Type': 'application/json',
          }),
        }),
      );
      const payload = JSON.parse(fetchMock.mock.calls[0][1].body as string);
      // Current API shape (the flat `message` string is the deprecated form).
      // The code is split as three pairs: Indian carriers (TRAI DLT) reject
      // OTP-pattern SMS from personal SIMs — a bare 6-digit run fails at the
      // radio level (verified live on Jio 2026-09-05).
      expect(payload.textMessage).toEqual({
        text: expect.stringMatching(/^CafeBoost login code 92 68 73\. Valid 5 min\.$/),
      });
      expect(payload.phoneNumbers).toEqual(['+919876543210']);
      expect(payload.ttl).toBe(300);
      expect(payload.withDeliveryReport).toBe(true);
      expect(payload.deviceId).toBeUndefined(); // not pinned by default
    });

    it('pins the device when SMS_GATEWAY_DEVICE_ID is set', async () => {
      testEnv.SMS_PROVIDER = 'sms-gateway';
      testEnv.SMS_GATEWAY_USER = 'user';
      testEnv.SMS_GATEWAY_PASSWORD = 'pass';
      testEnv.SMS_GATEWAY_DEVICE_ID = 'dev123';
      fetchMock
        .mockImplementationOnce(async () => ({ ok: true, status: 202, json: async () => ({ id: 'msg1', state: 'Sent' }) }))
        .mockImplementationOnce(async () => ({ ok: true, status: 200, json: async () => ({ id: 'msg1', state: 'Sent' }) }));
      await callSend({ phone: '+919876543210' });
      const payload = JSON.parse(fetchMock.mock.calls[0][1].body as string);
      expect(payload.deviceId).toBe('dev123');
    });

    it('responds immediately on a fast device-side failure (permission/airplane/etc.) — failure logged, no success mark', async () => {
      // A 202 only means "queued on the phone". Verified live: the Android
      // app missing SEND_SMS permission fails the status poll this way.
      // Under the latency contract the response no longer blocks on the
      // poll — the caller got 200 at once; the background relay logs the
      // failure and never marks success (cooldown still applies).
      testEnv.SMS_PROVIDER = 'sms-gateway';
      testEnv.SMS_GATEWAY_USER = 'user';
      testEnv.SMS_GATEWAY_PASSWORD = 'pass';
      fetchMock
        .mockImplementationOnce(async () => ({ ok: true, status: 202, json: async () => ({ id: 'msg1', state: 'Pending' }) }))
        .mockImplementationOnce(async () => ({
          ok: true, status: 200,
          json: async () => ({ id: 'msg1', state: 'Failed', recipients: [{ state: 'Failed', error: 'uid 10402 does not have android.permission.SEND_SMS' }] }),
        }));
      const { status, body } = await callSend({ phone: '+919876543210' });
      expect(status).toBe(200);
      expect((body as { ok?: boolean }).ok).toBe(true);
      expect(rpc).not.toHaveBeenCalledWith('otp_mark_send_success', expect.anything());
    });

    it('accepts when the message is still in flight after the poll budget', async () => {
      // Slow phone: queued-but-not-yet-sent is NOT a failure — the SMS may
      // still land; treat as accepted and stop polling.
      testEnv.SMS_PROVIDER = 'sms-gateway';
      testEnv.SMS_GATEWAY_USER = 'user';
      testEnv.SMS_GATEWAY_PASSWORD = 'pass';
      fetchMock
        .mockImplementationOnce(async () => ({ ok: true, status: 202, json: async () => ({ id: 'msg1', state: 'Pending' }) }))
        .mockImplementation(async () => ({ ok: true, status: 200, json: async () => ({ id: 'msg1', state: 'Pending' }) }));
      const { status } = await callSend({ phone: '+919876543210' });
      expect(status).toBe(200);
      expect(rpc).toHaveBeenCalledWith('otp_mark_send_success', { _log_id: 42 });
    });

    it('targets a LAN local-server base URL (README /message form tolerated)', async () => {
      testEnv.SMS_PROVIDER = 'sms-gateway';
      testEnv.SMS_GATEWAY_USER = 'user';
      testEnv.SMS_GATEWAY_PASSWORD = 'pass';
      testEnv.SMS_GATEWAY_URL = 'http://192.168.1.50:8080/message';
      fetchMock
        .mockImplementationOnce(async () => ({ ok: true, status: 202, json: async () => ({ id: 'msg1', state: 'Sent' }) }))
        .mockImplementationOnce(async () => ({ ok: true, status: 200, json: async () => ({ id: 'msg1', state: 'Sent' }) }));
      const { status } = await callSend({ phone: '+919876543210' });
      expect(status).toBe(200);
      // /message suffix stripped → canonical /messages used
      expect(fetchMock.mock.calls[0][0]).toBe('http://192.168.1.50:8080/messages');
    });

    it('rejects non-POST methods', async () => {
      const r = await sendHandler(new Request('https://test.co', { method: 'GET' }));
      expect(r.status).toBe(405);
    });
  });

  describe('otp-verify', () => {
    it('returns token_hash + needs_details on first login, passing gotrue\'s SIGNUP token type through', async () => {
      // Brand-new phone: generateLink creates the user and returns a
      // signup-type token. Verifying it as "magiclink" gets 403 — the
      // edge function must forward the actual verification_type.
      generateLink.mockResolvedValueOnce({
        data: { properties: { hashed_token: 'tok_hash_123', verification_type: 'signup' }, user: { id: 'u1' } },
      });
      const { status, body } = await callVerify({ phone: '+919876543210', code: '926873' });
      expect(status).toBe(200);
      expect(body.token_hash).toBe('tok_hash_123');
      expect(body.verification_type).toBe('signup');
      expect(body.needs_details).toBe(true); // mocked profile has no full_name
      expect(rpc).toHaveBeenCalledWith('otp_verify_request', { _phone: '+919876543210', _code: '926873' });
      expect(generateLink).toHaveBeenCalledWith({
        type: 'magiclink',
        email: '919876543210@otp.cafeboost.app',
        options: { data: { role: 'customer', full_name: '+919876543210', phone: '+919876543210' } },
      });
    });

    it('passes the MAGICLINK token type through for existing users', async () => {
      const { status, body } = await callVerify({ phone: '+919876543210', code: '926873' });
      expect(status).toBe(200);
      expect(body.verification_type).toBe('magiclink'); // mock default = existing user
    });

    it('responds 502 when generateLink returns an unexpected token type', async () => {
      // Defensive: any type other than signup/magiclink cannot be verified
      // by the client — fail loudly rather than hand out a dead token.
      generateLink.mockResolvedValueOnce({
        data: { properties: { hashed_token: 'tok_hash_123', verification_type: 'recovery' }, user: { id: 'u1' } },
      });
      const { status, body } = await callVerify({ phone: '+919876543210', code: '926873' });
      expect(status).toBe(502);
      expect((body as { error: string }).error).toMatch(/new code/i);
    });

    it('skips the details step for a completed profile', async () => {
      // Profile with a real name (not the phone placeholder) → no details step.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (mockSupabase.from().select().eq().maybeSingle as any).mockResolvedValueOnce({
        data: { full_name: 'Jane Doe' },
        error: null,
      });
      const { status, body } = await callVerify({ phone: '+919876543210', code: '926873' });
      expect(status).toBe(200);
      expect(body.needs_details).toBe(false);
    });

    it('propagates in-band RPC errors (wrong code) as 400', async () => {
      rpcResults.otp_verify_request = { error: 'Invalid code. 4 attempts left.' };
      const { status, body } = await callVerify({ phone: '+919876543210', code: '000000' });
      expect(status).toBe(400);
      expect((body as { error: string }).error).toMatch(/Invalid code/i);
      expect(generateLink).not.toHaveBeenCalled(); // no session bootstrapping on bad code
    });

    it('rejects malformed code before the RPC', async () => {
      const { status } = await callVerify({ phone: '+919876543210', code: '12' });
      expect(status).toBe(400);
      expect(rpc).not.toHaveBeenCalled();
    });

    it('normalizes the spaced SMS format ("55 12 90") before the RPC', async () => {
      // The SMS template splits the code into pairs (carrier workaround);
      // Android autofill may hand the user the spaced string verbatim.
      const { status } = await callVerify({ phone: '+919876543210', code: '55 12 90' });
      expect(status).toBe(200);
      expect(rpc).toHaveBeenCalledWith('otp_verify_request', { _phone: '+919876543210', _code: '551290' });
    });

    it('responds 502 when generateLink fails (code consumed, user told to retry)', async () => {
      generateLink.mockResolvedValueOnce({ data: null, error: { message: 'gotrue exploded' } });
      const { status, body } = await callVerify({ phone: '+919876543210', code: '926873' });
      expect(status).toBe(502);
      expect((body as { error: string }).error).toMatch(/new code/i);
    });
  });
});
