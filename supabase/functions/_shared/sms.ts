// ═══════════════════════════════════════════════════════════════════════
// Shared SMS sender adapter for OTP delivery.
//
// Selected by SMS_PROVIDER env var:
//   - "console"   (default): dev mode — the code is logged to the edge
//     function's server log only. It is NEVER returned in the HTTP
//     response.
//   - "sms-gateway": capcom6/android-sms-gateway — an Android phone with
//     a real SIM becomes the SMS gateway
//     (https://github.com/capcom6/android-sms-gateway).
//       Cloud: SMS_GATEWAY_URL unset → https://api.sms-gate.app/3rdparty/v1
//              (phone runs the app in Cloud Server mode; works from anywhere)
//       LAN:   SMS_GATEWAY_URL=http://<phone-lan-ip>:8080
//              (phone runs Local Server mode; same network as this server)
//     Credentials: SMS_GATEWAY_USER / SMS_GATEWAY_PASSWORD (shown in the
//     app; Basic auth). SMS_GATEWAY_DEVICE_ID optionally pins one specific
//     phone when several are registered on the account.
//
// The gateway accepts POST /messages with 202 and delivers asynchronously,
// so a "successful" response alone doesn't mean the phone sent anything.
// We poll GET /messages/{id} briefly (SMS_GATEWAY_POLL_MS, default 1200ms
// × 3 tries) for two outcomes: the device acknowledging the message
// ("Processed" — good enough; the send is imminent, the user should not
// wait for carrier confirmation) and fast failures (e.g. the Android app
// missing its SEND_SMS permission) which become a retryable 502 instead
// of an SMS that silently never arrives. Sent/Delivered exit the poll
// early too; still Pending when the budget runs out = accepted (device
// slow/offline — the message delivers within its TTL).
// SMS_GATEWAY_POLL_MS controls the post-accept poll (see below). Default
// in CLOUD mode: 0 (no poll) — the Android device itself polls the cloud
// API every ~30-60s, so a 3-round edge poll NEVER sees "Processed", it
// just adds 3.6s of dead latency to every OTP request (measured 2026-09-06:
// 5.3-7.0s total, ~3.6s of it the poll). Polling is only meaningful in LAN
// mode (SMS_GATEWAY_URL set) where the device answers instantly — there
// the default is 1200ms × 3 tries. Explicit SMS_GATEWAY_POLL_MS always wins.
//
// Production adapters (MSG91 / Twilio REST) slot in here later as
// additional SMS_PROVIDER cases — nothing outside this file changes.
// ═══════════════════════════════════════════════════════════════════════

export interface SmsSendResult {
  sent: boolean;
  provider: string;
  error?: string;
  /** Gateway message id — for correlating edge logs with delivery. */
  messageId?: string;
  /** Last observed gateway state ("accepted" when the poll didn't run). */
  state?: string;
}

export type SmsProvider = "console" | "sms-gateway";

const GATEWAY_DEFAULT_BASE = "https://api.sms-gate.app/3rdparty/v1";
const POLL_TRIES = 3;

/** States where the message's fate is decided — anything else is in flight. */
const TERMINAL_STATES = new Set(["sent", "delivered", "failed", "cancelled"]);
/** Device confirmed it took the message ("Processed") or its fate is
 *  decided — either way there is nothing more worth waiting for. */
const ACKED_STATES = new Set(["processed", ...TERMINAL_STATES]);

export function smsProvider(): SmsProvider {
  const raw = Deno.env.get("SMS_PROVIDER");
  if (raw === "sms-gateway") return "sms-gateway";
  if (raw === "console") return "console";

  // Unset or unrecognised SMS_PROVIDER used to silently fall back to
  // "console", which meant a missing env var in production produced no SMS
  // at all — every customer login silently failed while the edge logs
  // happily printed each OTP in cleartext. In a non-local runtime, refuse
  // loudly instead: a broken deploy should be obvious, not invisible.
  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const isLocal = /localhost|127\.0\.0\.1|kong:8000/.test(url);
  if (!isLocal) {
    throw new Error(
      "SMS_PROVIDER is not set (or is not \"sms-gateway\"/\"console\") in a non-local runtime. " +
      "Refusing to fall back to the console sink — customer OTP would never be delivered. " +
      "Set SMS_PROVIDER=sms-gateway (plus SMS_GATEWAY_URL / SMS_GATEWAY_TOKEN) via `supabase secrets set`.",
    );
  }
  return "console";
}

export async function sendSms(phone: string, text: string): Promise<SmsSendResult> {
  const provider = smsProvider();
  if (provider === "sms-gateway") return sendViaSmsGateway(phone, text);
  // Console/dev: deliver only to the server log. The raw code never leaves
  // the server side unless OTP_DEV_EXPOSE_CODE=true is explicitly set.
  console.log(`[sms:console] to=${phone} text="${text}"`);
  return { sent: true, provider };
}

function basicAuth(user: string, password: string): string {
  return `Basic ${btoa(`${user}:${password}`)}`;
}

/** Bare server base from a possibly-full endpoint URL — tolerant of both
 *  the canonical /messages path and the /message form used in the README
 *  examples, so a copied-pasted URL from the docs still works. */
function gatewayBase(): string {
  const raw = (Deno.env.get("SMS_GATEWAY_URL") ?? GATEWAY_DEFAULT_BASE)
    .replace(/\/+$/, "");
  return raw.replace(/\/messages?$/, "");
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** AbortSignal.timeout isn't available everywhere (missing in jsdom test
 *  envs) — degrade to no timeout rather than crash the send. */
function timeoutSignal(ms: number): AbortSignal | undefined {
  return typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
    ? AbortSignal.timeout(ms)
    : undefined;
}

interface GatewayMessage {
  id?: string;
  state?: string;
  recipients?: { state?: string; error?: string }[];
}

/** Poll the message until it reaches a terminal state or the retry budget
 *  runs out. Returns the terminal state, or null when still in flight. */
async function awaitTerminalState(
  base: string,
  auth: string,
  id: string,
  tries: number,
  intervalMs: number,
): Promise<{ state: string; detail?: string } | null> {
  for (let i = 0; i < tries; i++) {
    await sleep(intervalMs);
    try {
      const res = await fetch(`${base}/messages/${id}`, {
        headers: { Authorization: auth },
        signal: timeoutSignal(10_000),
      });
      if (!res.ok) continue; // transient status errors → keep polling
      const msg = (await res.json().catch(() => null)) as GatewayMessage | null;
      const state = (msg?.state ?? "").toLowerCase();
      if (ACKED_STATES.has(state)) {
        return { state, detail: msg?.recipients?.[0]?.error };
      }
    } catch {
      // A poll network error never fails the send itself — the gateway
      // already accepted the message; keep polling the remaining rounds.
    }
  }
  return null;
}

async function sendViaSmsGateway(phone: string, text: string): Promise<SmsSendResult> {
  const provider = "sms-gateway";
  const user = Deno.env.get("SMS_GATEWAY_USER");
  const password = Deno.env.get("SMS_GATEWAY_PASSWORD");
  if (!user || !password) {
    return { sent: false, provider, error: "SMS gateway credentials not configured (SMS_GATEWAY_USER / SMS_GATEWAY_PASSWORD)" };
  }
  const deviceId = Deno.env.get("SMS_GATEWAY_DEVICE_ID");
  const base = gatewayBase();
  const auth = basicAuth(user, password);

  // Current API shape (capcom6 swagger): textMessage object with a nested
  // text field — the flat `message` string is the deprecated legacy form.
  const body: Record<string, unknown> = {
    textMessage: { text },
    phoneNumbers: [phone],
    // Never outlive the 5-minute OTP expiry: a code the phone delivers
    // after expiry is useless and confusing.
    ttl: 300,
    withDeliveryReport: true,
  };
  if (deviceId) body.deviceId = deviceId;

  let res: Response;
  try {
    res = await fetch(`${base}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: auth },
      body: JSON.stringify(body),
      signal: timeoutSignal(15_000),
    });
  } catch (err) {
    return { sent: false, provider, error: `gateway unreachable: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 200);
    return { sent: false, provider, error: `gateway HTTP ${res.status}: ${detail}` };
  }
  const accepted = (await res.json().catch(() => null)) as GatewayMessage | null;

  // Poll only when meaningful (LAN mode = SMS_GATEWAY_URL set) or when
  // explicitly requested via SMS_GATEWAY_POLL_MS. Cloud mode defaults to
  // no poll: the device polls the cloud API on its own ~30-60s cadence,
  // and our 3.6s poll budget can never see the state change.
  const lanMode = Boolean(Deno.env.get("SMS_GATEWAY_URL"));
  const pollMs = Deno.env.get("SMS_GATEWAY_POLL_MS") !== undefined
    ? Number(Deno.env.get("SMS_GATEWAY_POLL_MS"))
    : (lanMode ? 1200 : 0);
  const terminal = accepted?.id && pollMs > 0
    ? await awaitTerminalState(base, auth, accepted.id, POLL_TRIES, pollMs)
    : null;

  if (terminal && (terminal.state === "failed" || terminal.state === "cancelled")) {
    return {
      sent: false,
      provider,
      error: `gateway ${terminal.state}${terminal.detail ? `: ${terminal.detail}` : ""}`,
      messageId: accepted?.id,
    };
  }
  return { sent: true, provider, messageId: accepted?.id, state: terminal?.state ?? "accepted" };
}
