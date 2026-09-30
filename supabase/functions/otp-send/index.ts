// ═══════════════════════════════════════════════════════════════════════
// Edge Function: otp-send
//
// Purpose:
//   Issue a login OTP for a phone number (customer "Sign in with mobile").
//   Calls the service-role RPC otp_create_request() which enforces the
//   rate limits (1 send / 60s per phone, 3 successes / 15 min per phone,
//   8 requests / hour per device fingerprint) and stores only a salted
//   hash of the code. The raw code comes back in-band and is relayed via
//   the swappable SMS adapter (_shared/sms.ts):
//     - SMS_PROVIDER=console     → code goes to the server log only (dev)
//     - SMS_PROVIDER=sms-gateway → real SMS via the Android gateway rig
//     - future: msg91 / twilio   → production
//
// Request (POST, no auth — verify_jwt is off in config.toml; the RPC is
// granted to service_role only, so callers cannot mint codes directly):
//   { "phone": "+919876543210" }
//
// Response: 200 { "ok": true, "expires_in": 300, "provider": "..." }
//           429 { "error": "..." }  (rate limited — do NOT reveal codes)
//           4xx { "error": "..." }
//
// The raw code is NEVER returned in the HTTP response — it leaves this
// function only via the SMS adapter. (The historical OTP_DEV_EXPOSE_CODE
// debug flag was removed when customer auth went phone-only; for automated
// tests, read the code from the edge-runtime server log when running the
// console provider, or from the real SMS on the gateway rig.)
// ═══════════════════════════════════════════════════════════════════════

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { corsHeaders, json } from "../_shared/http.ts";
import { sendSms, smsProvider } from "../_shared/sms.ts";

/** E.164 with a sane overall cap (RPC re-validates). */
const PHONE_RE = /^\+[1-9][0-9]{7,14}$/;

/** Best-effort device fingerprint: hash of caller IP + user-agent. */
async function requestIdentifier(req: Request): Promise<string> {
  // x-real-ip only: it is written by the gateway and not client-controlled.
  // x-forwarded-for's FIRST entry is caller-spoofable (any client can prepend
  // an IP and rotate "devices" past the per-device cap — 2026-09-26 audit,
  // P2-3), so when the gateway header is absent ALL such callers share the
  // single "unknown" bucket. Conservative by design: the per-phone cap still
  // holds independently, and the platform-wide budget (20260930000005) caps
  // total spend.
  const ip = req.headers.get("x-real-ip") ?? "unknown";
  const ua = req.headers.get("user-agent") ?? "unknown";
  const bytes = new TextEncoder().encode(`${ip}|${ua}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function isRateLimitError(message: string): boolean {
  return /Too many|just sent|wait a minute/i.test(message);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req.headers.get("origin")) });

  try {
    if (req.method !== "POST") {
      return json({ error: "Method not allowed" }, 405, req.headers.get("origin"));
    }

    const body = await req.json().catch(() => null);
    const phone = typeof body?.phone === "string" ? body.phone.trim() : "";
    if (!PHONE_RE.test(phone)) {
      return json({ error: "Enter a valid phone number with country code, e.g. +919876543210" }, 400, req.headers.get("origin"));
    }

    const identifier = await requestIdentifier(req);
    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    // The RPC validates, rate-limits, logs the attempt, and returns the
    // raw code in-band (it already superseded any older unconsumed code).
    const { data: created, error: rpcError } = await admin.rpc("otp_create_request", {
      _phone: phone,
      _identifier: identifier,
    });
    if (rpcError) {
      console.error("otp_create_request rpc error:", rpcError.message);
      return json({ error: "Could not send code. Please try again." }, 500, req.headers.get("origin"));
    }
    const result = created as { error?: string; ok?: boolean; code?: string; log_id?: number; expires_in?: number };
    if (result?.error || !result?.ok || !result.code) {
      const message = result?.error ?? "Could not send code";
      // Rate-limit errors get their own status so the client can show a
      // countdown without revealing whether the number exists (it always
      // "exists" — phone OTP creates the account on first login).
      return json({ error: message }, isRateLimitError(message) ? 429 : 400, req.headers.get("origin"));
    }

    // Relay the code via the configured provider.
    //
    // Template matters: Indian carriers (TRAI DLT scrubbing) reject
    // OTP-pattern SMS sent from a personal SIM — a plain 6-digit run plus
    // words like "verification code" fails at the radio level
    // (RESULT_ERROR_GENERIC_FAILURE). Splitting the code as "55 12 90"
    // with neutral wording is delivered reliably (verified live against
    // Jio, 2026-09-05). Do NOT reintroduce a bare 6-digit run or the
    // words "code"/"verification" adjacent to it.
    // Latency fix (2026-09-25, owner report: "phone otp flow got a bit slow"):
    // the gateway ack-poll (up to 1200ms × 3) was blocking the response, and
    // that ack only means the Android device *sent* the SMS — carrier
    // arrival takes another few seconds regardless. Issue the code, respond
    // immediately, and relay the SMS + mark success in the background. A
    // provider failure is logged (the log row stays success=false so the
    // cooldown still applies) — the user taps Resend when the code doesn't
    // arrive.
    const done = (async () => {
      const sms = await sendSms(
        phone,
        `CafeBoost login code ${result.code.slice(0, 2)} ${result.code.slice(2, 4)} ${result.code.slice(4, 6)}. Valid 5 min.`,
      );
      if (!sms.sent) {
        console.error(`otp-send provider failure (${sms.provider}):`, sms.error);
        return;
      }
      if (result.log_id) {
        // PostgrestBuilder is thenable but not a real Promise — wrap in
        // Promise.resolve to get .catch semantics.
        await Promise.resolve(
          admin.rpc("otp_mark_send_success", { _log_id: result.log_id }),
        ).catch((err: Error) => console.error("otp_mark_send_success failed (non-fatal):", err.message));
      }
    })();

    // Outside the Supabase runtime (local `functions serve`) there is no
    // waitUntil — keep the old blocking behavior so delivery failures still
    // surface to the caller.
    if (typeof EdgeRuntime !== "undefined" && "waitUntil" in EdgeRuntime) {
      EdgeRuntime.waitUntil(done);
    } else {
      await done;
    }

    return json(
      { ok: true, expires_in: result.expires_in ?? 300, provider: smsProvider() },
      200,
      req.headers.get("origin"),
    );
  } catch (err) {
    console.error("otp-send unexpected error:", err);
    return json({ error: "Something went wrong" }, 500, req.headers.get("origin"));
  }
});
