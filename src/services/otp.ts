/**
 * Phone-OTP login client (customer PWA) — phone-only auth.
 *
 * Flow — the OTP code is the credential; the DB stores only salted hashes
 * (migration 20260905020000; rate limits in 20260905040000):
 *   1. requestOtp(phone)          → otp-send edge function → real SMS
 *   2. verifyOtp(phone, code)     → otp-verify edge function → token_hash
 *      + verification_type (signup on first login, magiclink after) —
 *      supabase.auth.verifyOtp(token_hash) establishes the session
 *   3. If the response says needsDetails, the caller collects name /
 *      optional email + birthday and calls saveDetails() (own-profile
 *      RLS update).
 *
 * The service layer normalises the phone to E.164 (+91 for 10-digit Indian
 * numbers) and the code ("55 12 90" spaced form, per the carrier-safe SMS
 * template) so the UI can accept natural input.
 */

import { supabase } from "@/integrations/supabase/client";

export interface OtpRequestResult {
  ok: true;
  expiresIn: number;
}

export interface OtpVerifyResult {
  ok: true;
  /** True when this phone has never completed their profile (name etc.) —
   *  caller must run the details step. */
  needsDetails: boolean;
}

/** 10-digit Indian mobile → +91xxxxxxxxxx; otherwise require full E.164. */
export function normalizePhone(input: string): string | null {
  const digits = input.replace(/[\s\-()]/g, "");
  if (/^[6-9][0-9]{9}$/.test(digits)) return `+91${digits}`;
  if (/^\+[1-9][0-9]{7,14}$/.test(digits)) return digits;
  return null;
}

async function invokeFunction<T>(name: string, body: Record<string, unknown>): Promise<T> {
  // Not supabase.functions.invoke: the OTP endpoints are pre-auth by design
  // (verify_jwt=false) and invoke() needlessly attaches/clears session
  // headers. A plain fetch keeps the request identical whether or not a
  // guest session exists in this tab.
  const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/${name}`;
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
      apikey: key,
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok || data?.error) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function requestOtp(phone: string): Promise<OtpRequestResult> {
  const normalized = normalizePhone(phone);
  if (!normalized) throw new Error("Enter a valid phone number (10-digit mobile, or with country code)");
  const data = await invokeFunction<{ ok?: boolean; expires_in?: number }>(
    "otp-send",
    { phone: normalized },
  );
  return { ok: true, expiresIn: data.expires_in ?? 300 };
}

export async function verifyOtp(phone: string, code: string): Promise<OtpVerifyResult> {
  const normalized = normalizePhone(phone);
  if (!normalized) throw new Error("Enter a valid phone number");
  // The SMS shows the code split as three pairs (carrier-scrubbing
  // workaround) — accept typed or autofilled "55 12 90" / "55-12-90".
  const digits = code.replace(/[^0-9]/g, "");
  if (!/^[0-9]{6}$/.test(digits)) throw new Error("Enter the 6-digit code from your SMS");
  const edge = await invokeFunction<{
    token_hash: string;
    verification_type?: string;
    needs_details?: boolean;
  }>("otp-verify", {
    phone: normalized,
    code: digits,
  });

  // gotrue issues a signup-type token for first-ever logins (generateLink
  // just created the account) and a magiclink token afterwards — the verify
  // call must match, or gotrue rejects it as an expired link.
  const tokenType =
    edge.verification_type === "signup" || edge.verification_type === "magiclink"
      ? edge.verification_type
      : "magiclink";

  // Bootstrap the session client-side — gotrue issues the JWT pair with
  // proper refresh rotation, same as email magic-link login.
  const { data, error } = await supabase.auth.verifyOtp({
    token_hash: edge.token_hash,
    type: tokenType,
  });
  if (error) throw new Error(error.message);
  return { ok: true, needsDetails: edge.needs_details === true };
}

export interface OtpDetails {
  fullName: string;
  email?: string;
  birthday?: string;
}

/** First-login profile completion (name required; email/DOB optional).
 *  Runs with the just-established user session under the "Own profile"
 *  RLS policy — no privileged RPC needed. */
export async function saveDetails(details: OtpDetails): Promise<void> {
  const name = details.fullName.trim();
  if (!name) throw new Error("Enter your name");
  const { data: { session } } = await supabase.auth.getSession();
  const userId = session?.user?.id;
  if (!userId) throw new Error("Session not established");
  const update: Record<string, string | null> = { full_name: name };
  if (details.email?.trim()) update.email = details.email.trim();
  if (details.birthday) update.birthday = details.birthday;
  const { error } = await supabase.from("profiles").update(update).eq("user_id", userId);
  if (error) throw new Error(error.message);
}
