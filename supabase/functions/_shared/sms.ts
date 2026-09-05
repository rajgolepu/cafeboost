// ═══════════════════════════════════════════════════════════════════════
// Shared SMS sender adapter for OTP delivery.
//
// Selected by SMS_PROVIDER env var:
//   - "console"   (default): dev mode — the code is logged to the edge
//     function's server log only. It is NEVER returned in the HTTP
//     response unless OTP_DEV_EXPOSE_CODE=true (local testing only).
//   - "sms-gateway": capcom6/android-sms-gateway — an Android phone with a
//     real SIM acting as the SMS gateway. Two modes:
//       LAN:  SMS_GATEWAY_URL=http://<phone-ip>:8080/message
//             (works from LOCALLY served edge functions on the same LAN)
//       Cloud: SMS_GATEWAY_URL unset → https://api.sms-gate.app/3rdparty/v1/messages
//             (works from hosted functions; creds from the app's Cloud
//              Server section, Basic auth)
//     Credentials: SMS_GATEWAY_USER / SMS_GATEWAY_PASSWORD (shown in the
//     app; Basic auth over the LAN link or HTTPS cloud link).
//
// Production adapters (MSG91 / Twilio REST) slot in here later as
// additional SMS_PROVIDER cases — nothing outside this file changes.
// ═══════════════════════════════════════════════════════════════════════

export interface SmsSendResult {
  sent: boolean;
  provider: string;
  error?: string;
}

export type SmsProvider = "console" | "sms-gateway";

export function smsProvider(): SmsProvider {
  const p = Deno.env.get("SMS_PROVIDER") ?? "console";
  return p === "sms-gateway" ? "sms-gateway" : "console";
}

export async function sendSms(phone: string, text: string): Promise<SmsSendResult> {
  const provider = smsProvider();
  if (provider === "sms-gateway") return sendViaSmsGateway(phone, text);
  // Console/dev: deliver only to the server log. The raw code never leaves
  // the server side unless OTP_DEV_EXPOSE_CODE=true is explicitly set.
  console.log(`[sms:console] to=${phone} text="${text}"`);
  return { sent: true, provider };
}

async function sendViaSmsGateway(phone: string, text: string): Promise<SmsSendResult> {
  const provider = "sms-gateway";
  const user = Deno.env.get("SMS_GATEWAY_USER");
  const password = Deno.env.get("SMS_GATEWAY_PASSWORD");
  if (!user || !password) {
    return { sent: false, provider, error: "SMS gateway credentials not configured (SMS_GATEWAY_USER / SMS_GATEWAY_PASSWORD)" };
  }

  // Full URL is configurable so the same adapter covers the phone's LAN
  // local-server endpoint and the public cloud endpoint. Defaults to cloud.
  const url = Deno.env.get("SMS_GATEWAY_URL") ?? "https://api.sms-gate.app/3rdparty/v1/messages";

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${btoa(`${user}:${password}`)}`,
      },
      // `message` (not textMessage) is accepted by every gateway version
      // from the original local server to the current cloud API. ttl keeps
      // the gateway from delivering a code that has already expired.
      body: JSON.stringify({ message: text, phoneNumbers: [phone], ttl: 300 }),
    });
  } catch (err) {
    return { sent: false, provider, error: `gateway unreachable: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 200);
    return { sent: false, provider, error: `gateway HTTP ${res.status}: ${detail}` };
  }
  return { sent: true, provider };
}
