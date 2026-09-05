/**
 * Phone-OTP login client (customer PWA).
 *
 * Flow — the OTP code is the credential; the DB stores only salted hashes
 * (migration 20260905020000):
 *   1. requestOtp(phone)          → otp-send edge function → SMS (or dev log)
 *   2. verifyOtp(phone, code)     → otp-verify edge function → token_hash
 *   3. verifyOtp returns AFTER supabase.auth.verifyOtp(token_hash, magiclink)
 *      has established the session — caller just navigates.
 *
 * The service layer normalises the phone to E.164 (+91 for 10-digit Indian
 * numbers) so the UI can accept 98765 43210-style input.
 */

import { supabase } from "@/integrations/supabase/client";

export interface OtpRequestResult {
  ok: true;
  expiresIn: number;
  /** Present only when the server runs with OTP_DEV_EXPOSE_CODE=true
   *  (local dev / e2e without a real SMS provider). */
  devCode?: string;
}

export interface OtpVerifyResult {
  ok: true;
  /** True when this phone logged in for the first time (account created). */
  isNewUser: boolean;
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
  const data = await invokeFunction<{ ok?: boolean; expires_in?: number; dev_code?: string }>(
    "otp-send",
    { phone: normalized },
  );
  return {
    ok: true,
    expiresIn: data.expires_in ?? 300,
    devCode: data.dev_code, // present only with OTP_DEV_EXPOSE_CODE=true (local dev/e2e)
  };
}

export async function verifyOtp(phone: string, code: string): Promise<OtpVerifyResult> {
  const normalized = normalizePhone(phone);
  if (!normalized) throw new Error("Enter a valid phone number");
  // The SMS shows the code split as three pairs (carrier-scrubbing
  // workaround) — accept typed or autofilled "55 12 90" / "55-12-90".
  const digits = code.replace(/[^0-9]/g, "");
  if (!/^[0-9]{6}$/.test(digits)) throw new Error("Enter the 6-digit code from your SMS");
  const edge = await invokeFunction<{ token_hash: string }>("otp-verify", { phone: normalized, code: digits });

  // Bootstrap the session client-side — gotrue issues the JWT pair with
  // proper refresh rotation, same as email magic-link login.
  const { data, error } = await supabase.auth.verifyOtp({
    token_hash: edge.token_hash,
    type: "magiclink",
  });
  if (error) throw new Error(error.message);
  const isNewUser = data.user?.created_at
    ? new Date(data.user.created_at).getTime() > Date.now() - 5 * 60 * 1000
    : false;
  return { ok: true, isNewUser };
}
