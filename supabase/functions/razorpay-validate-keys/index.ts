// ═══════════════════════════════════════════════════════════════════════
// Edge Function: razorpay-validate-keys
//
// Purpose:
//   Called by the owner Settings → Payments screen BEFORE saving a
//   per-cafe Razorpay account. Performs a LIVE credentials check against
//   the Razorpay API so a cafe can never go live with keys that "look
//   right" but don't authenticate (found 2026-09-24: set_cafe_payment_
//   account accepted any non-empty key id + 20-char secret — garbage
//   values flipped online_payments_enabled and broke customer checkout).
//
//   Response: { valid, mode: "test"|"live", key_id } — mode is parsed from
//   the key-id prefix so the UI can warn before real money is involved.
//
//   Stateless: never writes anything. The caller's keys are checked, not
//   stored; saving still goes through set_cafe_payment_account (which
//   independently format-validates — defense in depth).
// ═══════════════════════════════════════════════════════════════════════
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { corsHeaders, json, timeoutSignal } from "../_shared/http.ts";

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(origin) });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405, origin);

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: userRes } = await supabase.auth.getUser();
    const user = userRes?.user;
    if (!user) return json({ error: "Not signed in" }, 401, origin);

    const body = await req.json().catch(() => null);
    const keyId = typeof body?.key_id === "string" ? body.key_id.trim() : "";
    const keySecret = typeof body?.key_secret === "string" ? body.key_secret : "";
    if (!/^rzp_(test|live)_[A-Za-z0-9]+$/.test(keyId)) {
      return json({
        valid: false,
        error: "Razorpay key ids look like rzp_test_… or rzp_live_… — check you copied the Key Id (not the secret).",
      }, 200, origin);
    }
    if (keySecret.length < 20) {
      return json({
        valid: false,
        error: "That key secret looks too short — check you copied the full secret.",
      }, 200, origin);
    }

    // LIVE credentials check: a cheap authenticated read. 200 = the pair
    // works; 401 = Razorpay rejected the pair. Never echo the secret.
    const res = await fetch("https://api.razorpay.com/v1/payments?count=1", {
      headers: { Authorization: `Basic ${btoa(`${keyId}:${keySecret}`)}` },
      signal: timeoutSignal(10_000),
    });
    if (res.status === 401) {
      return json({
        valid: false,
        error: "Razorpay rejected this key pair (401). Check that the secret matches this key id and belongs to the same account.",
      }, 200, origin);
    }
    if (!res.ok) {
      const detail = await res.json().catch(() => null);
      return json({
        valid: false,
        error: `Razorpay check failed (${res.status})${detail?.error?.description ? `: ${detail.error.description}` : ""}`,
      }, 200, origin);
    }

    return json({
      valid: true,
      mode: keyId.startsWith("rzp_live_") ? "live" : "test",
      key_id: keyId,
    }, 200, origin);
  } catch (e) {
    console.error("razorpay-validate-keys error:", e);
    return json({ error: "Could not verify keys right now" }, 500, origin);
  }
});
