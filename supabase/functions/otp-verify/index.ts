// ═══════════════════════════════════════════════════════════════════════
// Edge Function: otp-verify
//
// Purpose:
//   Complete a phone-OTP login: verify the code via the service-role RPC
//   otp_verify_request() (5 wrong attempts, 5-min expiry, single-use),
//   then bootstrap the auth session WITHOUT ever minting JWTs ourselves:
//
//     1. phone → deterministic synthetic email  <digits>@otp.cafeboost.app
//        (digits = phone without the leading '+'). phone → account is 1:1
//        and stable, on first login and every login after.
//     2. admin.auth.admin.generateLink({ type: "magiclink", email }) —
//        gotrue creates the user if missing and returns a hashed_token.
//        generateLink does NOT send any email; we are the delivery channel
//        (the code was already delivered by SMS in otp-send). NOTE: for a
//        brand-new user gotrue returns a SIGNUP token, not a magiclink one.
//     3. client calls supabase.auth.verifyOtp({ token_hash, type }) with
//        the verification_type returned below → gotrue issues a real session
//        with proper refresh-token rotation, identical to email magic-link
//        login.
//
//   Why not admin.createUser + admin.generateLink for the *user creation*:
//   generateLink(magiclink) already upserts — calling createUser first
//   would race duplicate signups and leak 422s.
//
// Security:
//   verify_jwt is OFF (config.toml) — pre-auth by design. The code itself
//   is the credential. handle_new_user() runs on user creation (profile
//   row with role=customer); profile.phone is set on first login below.
//
// Request  (POST): { "phone": "+919876543210", "code": "123456" }
// Response 200: { "ok": true, "token_hash": "...", "verification_type": "magiclink" }
//           400: { "error": "..." }   (bad/expired/reused code, etc.)
// ═══════════════════════════════════════════════════════════════════════

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { corsHeaders, json } from "../_shared/http.ts";

const PHONE_RE = /^\+[1-9][0-9]{7,14}$/;

/** Accepts "551290", "55 12 90", "55-12-90" — the SMS shows the code split
 *  as three pairs (carrier-scrubbing workaround) and Android SMS autofill
 *  may hand the user any of these forms. */
function normalizeCode(input: string): string {
  return input.replace(/[^0-9]/g, "");
}

/** Deterministic synthetic email for a phone number. */
function syntheticEmail(phone: string): string {
  // Phone is validated E.164 (+ and digits only) by then; strip '+'.
  return `${phone.slice(1)}@otp.cafeboost.app`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req.headers.get("origin")) });

  try {
    if (req.method !== "POST") {
      return json({ error: "Method not allowed" }, 405, req.headers.get("origin"));
    }

    const body = await req.json().catch(() => null);
    const phone = typeof body?.phone === "string" ? body.phone.trim() : "";
    const code = normalizeCode(typeof body?.code === "string" ? body.code : "");
    if (!PHONE_RE.test(phone)) {
      return json({ error: "Invalid phone number" }, 400, req.headers.get("origin"));
    }
    if (!/^[0-9]{6}$/.test(code)) {
      return json({ error: "Enter the 6-digit code from your SMS" }, 400, req.headers.get("origin"));
    }

    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    // 1. Verify the code (attempts/expiry/consume all inside the RPC).
    const { data: verified, error: rpcError } = await admin.rpc("otp_verify_request", {
      _phone: phone,
      _code: code,
    });
    if (rpcError) {
      console.error("otp_verify_request rpc error:", rpcError.message);
      return json({ error: "Could not verify. Please try again." }, 500, req.headers.get("origin"));
    }
    const v = verified as { error?: string; ok?: boolean };
    if (v?.error || !v?.ok) {
      return json({ error: v?.error ?? "Invalid code" }, 400, req.headers.get("origin"));
    }

    // 2. Bootstrap the gotrue user + hashed token (upsert; creates the
    //    account on first-ever login). Failure must not be rate-limit-
    //    related; retrying with the same code returns "already used" —
    //    the client just requests a fresh code, matching UX expectations.
    const email = syntheticEmail(phone);

    // Pre-hijack defense, take 2 (20260930000009): a password-bearing account
    // on this synthetic email is a possible attacker pre-seed. We do NOT
    // refuse — gotrue mints random passwords for every account it creates, so
    // refusing would lock out legitimate logins. Instead we proceed and
    // NEUTRALIZE below: rotate the password + revoke all sessions before the
    // victim's token is returned, so any attacker-known credential dies at
    // the moment the real owner claims the account.
    const { data: guardData, error: guardErr } = await admin.rpc(
      "otp_assert_otp_owned_account",
      { p_email: email },
    );
    const guard = guardData as { error?: string; has_password?: boolean; user_id?: string } | null;
    if (guardErr) {
      console.error("otp ownership guard rpc error:", guardErr.message);
      return json({ error: "Could not sign you in — please request a new code." }, 502, req.headers.get("origin"));
    }
    // Rotate BEFORE the token is minted: gotrue revokes outstanding tokens
    // when a password changes, so rotating after generateLink killed the
    // token we were about to return. Doing it here means the seeded
    // credential is dead before any new token exists.
    if (guard?.has_password === true) {
      console.warn("otp: password-bearing (possibly pre-seeded) account on synthetic domain — rotating credential", { phone_tail: phone.slice(-4) });
      if (!guard.user_id) {
        console.error("otp: has_password without user_id — cannot rotate");
        return json({ error: "Could not sign you in — please request a new code." }, 502, req.headers.get("origin"));
      }
      const { error: rotateErr } = await admin.auth.admin.updateUserById(
        guard.user_id,
        { password: crypto.randomUUID() + crypto.randomUUID() },
      );
      if (rotateErr) {
        console.error("otp password rotation failed:", rotateErr.message);
        return json({ error: "Could not sign you in — please request a new code." }, 502, req.headers.get("origin"));
      }
    }

    const { data: link, error: linkError } = await admin.auth.admin.generateLink({
      type: "magiclink",
      email,
      options: {
        // Raw user metadata consumed by the handle_new_user trigger:
        // role=customer + a readable placeholder name (they can change
        // it in Profile settings; Auth.tsx's email-signup flow asks for
        // it, an SMS flow can't).
        data: { role: "customer", phone },
      },
    });
    if (linkError || !link?.properties?.hashed_token) {
      console.error("generateLink failed:", linkError?.message);
      return json({ error: "Could not sign you in — please request a new code." }, 502, req.headers.get("origin"));
    }

    // gotrue issues a SIGNUP token when generateLink creates the user
    // (first-ever login for this phone) and a MAGICLINK token for existing
    // users. The client must call verifyOtp with the matching type —
    // verifying a signup token as magiclink (or vice versa) is rejected
    // with "Email link is invalid or has expired".
    const verificationType = link.properties.verification_type;
    if (verificationType !== "signup" && verificationType !== "magiclink") {
      console.error("unexpected verification_type from generateLink:", verificationType);
      return json({ error: "Could not sign you in — please request a new code." }, 502, req.headers.get("origin"));
    }

    // 3. profile row (role=customer, phone, synthetic email as name) is
    //    created by the on_auth_user_created trigger from the metadata
    //    above; the customer can edit their name in Profile settings.
    // Phone-only customer auth: first-time users complete their profile
    // (name / optional email / birthday) right after login. Tell the
    // client when that step is needed — profile incomplete = the trigger
    // wrote the phone number as the placeholder full_name.
    let needsDetails = false;
    const { data: profile } = await admin
      .from("profiles")
      .select("full_name")
      .eq("user_id", link.user?.id ?? "")
      .maybeSingle();
    if (!profile?.full_name || profile.full_name === phone) needsDetails = true;

    return json(
      {
        ok: true,
        token_hash: link.properties.hashed_token,
        verification_type: verificationType,
        needs_details: needsDetails,
      },
      200,
      req.headers.get("origin"),
    );
  } catch (err) {
    console.error("otp-verify unexpected error:", err);
    return json({ error: "Something went wrong" }, 500, req.headers.get("origin"));
  }
});
