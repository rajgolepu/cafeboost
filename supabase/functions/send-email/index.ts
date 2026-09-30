// ═══════════════════════════════════════════════════════════════════════
// Edge Function: send-email
//
// Purpose:
//   Transactional-email sender (order/booking confirmations) invoked by
//   trusted backend callers only — DB triggers via pg_net or other edge
//   functions. NOT callable by browsers: it used to accept any signed-in
//   user + arbitrary `to` + arbitrary content ("generic" kind), which made
//   it an open spam relay from the CafeBoost sender domain.
//
// Auth (either):
//   - Authorization: Bearer <SUPABASE_SERVICE_ROLE_KEY>
//   - Authorization: Bearer <EMAIL_INTERNAL_SECRET> (shared secret for
//     pg_net triggers, set via `supabase secrets set`)
//
// Provider: Resend (https://resend.com). Set RESEND_API_KEY in env.
//
// Body (JSON):
//   {
//     "kind": "order_confirmation" | "booking_confirmation",
//     "to": "user@example.com",
//     "data": { ... }   // template variables
//   }
// ═══════════════════════════════════════════════════════════════════════

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { timeoutSignal } from "../_shared/http.ts";

// Server-to-server only (pg_net / edge functions send no Origin header);
// CORS is irrelevant for non-browser callers, but keep a restrictive header
// so a browser page can never read responses from this endpoint.
const cors = {
  "Access-Control-Allow-Origin": "https://cafeboost.vercel.app",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type EmailKind = "order_confirmation" | "booking_confirmation" | "booking_reminder";

interface SendBody {
  kind: EmailKind;
  to: string;
  data?: Record<string, unknown>;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function sendViaResend(args: { from: string; to: string; subject: string; html: string }) {
  const apiKey = Deno.env.get("RESEND_API_KEY");
  if (!apiKey) throw new Error("email provider not configured");

  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
    signal: timeoutSignal(10_000),
  });
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    throw new Error(`email send failed: ${j?.message ?? r.statusText}`);
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] || c));
}

function money(n: number): string {
  return `₹${Number.isFinite(n) ? n.toFixed(2) : "0.00"}`;
}

function buildOrderConfirmation(data: Record<string, unknown>): { subject: string; html: string } {
  const cafeName = String(data.cafe_name ?? "your cafe");
  const orderId = String(data.order_id ?? "").slice(0, 6).toUpperCase();
  const total = Number(data.total_amount ?? 0);
  const itemsList = Array.isArray(data.items)
    ? (data.items as Array<{ name?: string; quantity?: number; price?: number }>).map((it) => ({
      name: String(it?.name ?? "item"), quantity: Number(it?.quantity ?? 1), price: Number(it?.price ?? 0),
    }))
    : [];

  return {
    subject: `Order received from ${cafeName}`,
    html: `
      <div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#1a1a1a">
        <div style="background:linear-gradient(135deg,#fae8d4,#f4d4ad);padding:32px;border-radius:16px;text-align:center">
          <h1 style="font-family:Georgia,serif;margin:0;font-size:28px">Thanks for your order ☕</h1>
          <p style="margin:8px 0 0;color:#7a6f5f">Order #${escapeHtml(orderId)} at ${escapeHtml(cafeName)}</p>
        </div>
        <table style="width:100%;margin-top:24px;border-collapse:collapse">
          ${itemsList.map((it) => `
            <tr><td style="padding:8px 0;border-bottom:1px solid #eee">${escapeHtml(it.name)} × ${it.quantity}</td>
                <td style="padding:8px 0;border-bottom:1px solid #eee;text-align:right">${money(it.price * it.quantity)}</td></tr>
          `).join("")}
          <tr><td style="padding:12px 0;font-weight:bold">Total</td>
              <td style="padding:12px 0;font-weight:bold;text-align:right">${money(total)}</td></tr>
        </table>
        <p style="margin-top:24px;color:#7a6f5f;font-size:13px">You'll get another email when your order is ready.</p>
        <p style="margin-top:32px;color:#9a8e7d;font-size:11px;text-align:center">Powered by CafeBoost</p>
      </div>`,
  };
}

function buildBookingConfirmation(data: Record<string, unknown>): { subject: string; html: string } {
  const cafeName = String(data.cafe_name ?? "your cafe");
  const date = String(data.booking_date ?? "");
  const time = String(data.booking_time ?? "");
  const persons = Number(data.persons ?? 1);
  const status = String(data.status ?? "pending");

  return {
    subject: `${status === "confirmed" ? "Booking confirmed" : "Booking received"} — ${cafeName}`,
    html: `
      <div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#1a1a1a">
        <div style="background:linear-gradient(135deg,#fae8d4,#f4d4ad);padding:32px;border-radius:16px;text-align:center">
          <h1 style="font-family:Georgia,serif;margin:0;font-size:28px">${status === "confirmed" ? "See you soon ☕" : "Booking received"}</h1>
          <p style="margin:8px 0 0;color:#7a6f5f">${escapeHtml(cafeName)}</p>
        </div>
        <div style="margin-top:24px;background:#fff;border:1px solid #eee;border-radius:12px;padding:16px">
          <p style="margin:0 0 4px;font-size:14px"><strong>Date:</strong> ${escapeHtml(date)}</p>
          <p style="margin:0 0 4px;font-size:14px"><strong>Time:</strong> ${escapeHtml(time)}</p>
          <p style="margin:0;font-size:14px"><strong>Party size:</strong> ${persons}</p>
        </div>
        <p style="margin-top:24px;color:#7a6f5f;font-size:13px">We'll email again if there's any change.</p>
        <p style="margin-top:32px;color:#9a8e7d;font-size:11px;text-align:center">Powered by CafeBoost</p>
      </div>`,
  };
}

function buildBookingReminder(data: Record<string, unknown>): { subject: string; html: string } {
  const cafeName = String(data.cafe_name ?? "the cafe");
  const date = String(data.booking_date ?? "");
  const time = String(data.booking_time ?? "");
  const persons = Number(data.persons ?? 1);

  return {
    subject: `Reminder: your table at ${cafeName} — ${date} ${time}`,
    html: `
      <div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#1a1a1a">
        <div style="background:linear-gradient(135deg,#fae8d4,#f4d4ad);padding:32px;border-radius:16px;text-align:center">
          <h1 style="font-family:Georgia,serif;margin:0;font-size:26px">See you tomorrow ☕</h1>
          <p style="margin:8px 0 0;color:#7a6f5f">${escapeHtml(cafeName)}</p>
        </div>
        <div style="margin-top:24px;background:#fff;border:1px solid #eee;border-radius:12px;padding:16px">
          <p style="margin:0 0 4px;font-size:14px"><strong>Date:</strong> ${escapeHtml(date)}</p>
          <p style="margin:0 0 4px;font-size:14px"><strong>Time:</strong> ${escapeHtml(time)}</p>
          <p style="margin:0;font-size:14px"><strong>Party size:</strong> ${persons}</p>
        </div>
        <p style="margin-top:24px;color:#7a6f5f;font-size:13px">Can't make it? Please let the cafe know so they can offer the table to someone else.</p>
        <p style="margin-top:32px;color:#9a8e7d;font-size:11px;text-align:center">Powered by CafeBoost</p>
      </div>`,
  };
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  try {
    // Trusted-caller gate: service_role key or shared internal secret only.
    // User JWTs (eyJ... Supabase access tokens) are explicitly rejected.
    const SR_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const EMAIL_SECRET = Deno.env.get("EMAIL_INTERNAL_SECRET") ?? "";
    const authHeader = req.headers.get("Authorization") ?? "";
    const token = authHeader.replace(/^Bearer\s+/i, "");
    const isInternal =
      (SR_KEY.length > 0 && timingSafeEqual(token, SR_KEY)) ||
      (EMAIL_SECRET.length > 0 && timingSafeEqual(token, EMAIL_SECRET));
    if (!isInternal) {
      return new Response(JSON.stringify({ error: "Not authorised" }), {
        status: 403, headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    const body = await req.json().catch(() => null) as SendBody | null;
    if (!body?.to || !EMAIL_RE.test(String(body.to)) || !body.kind) {
      throw new Error("valid `to` and `kind` are required");
    }

    let template: { subject: string; html: string };
    switch (body.kind) {
      case "order_confirmation":
        template = buildOrderConfirmation(body.data ?? {});
        break;
      case "booking_confirmation":
        template = buildBookingConfirmation(body.data ?? {});
        break;
      case "booking_reminder":
        template = buildBookingReminder(body.data ?? {});
        break;
      default:
        throw new Error("unknown kind");
    }

    const from = Deno.env.get("FROM_EMAIL") ?? "CafeBoost <hello@cafeboost.app>";
    await sendViaResend({ from, to: String(body.to), subject: template.subject, html: template.html });
    return new Response(JSON.stringify({ ok: true }), { headers: { ...cors, "Content-Type": "application/json" } });
  } catch (e) {
    console.error("send-email error:", e);
    return new Response(JSON.stringify({ error: "email could not be sent" }), {
      status: 400, headers: { ...cors, "Content-Type": "application/json" },
    });
  }
});
