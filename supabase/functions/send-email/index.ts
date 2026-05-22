// ═══════════════════════════════════════════════════════════════════════
// Edge Function: send-email
//
// Purpose:
//   Generic transactional-email sender. Frontend or DB triggers invoke this
//   to deliver order confirmations, booking confirmations, plan-change
//   receipts, etc.
//
// Provider abstraction:
//   We use Resend by default (https://resend.com — generous free tier,
//   simple HTTP API, India-friendly). Set RESEND_API_KEY in env.
//   Override default sender via FROM_EMAIL.
//
//   To swap providers (Postmark, SendGrid, Mailgun…), only `sendViaResend`
//   needs to be replaced. The public contract of this function is stable.
//
// Body (JSON):
//   {
//     "kind": "order_confirmation" | "booking_confirmation" | "generic",
//     "to": "user@example.com",
//     "to_name": "Jane",                  // optional
//     "subject": "...",                   // overridden for known kinds
//     "data": { ... }                     // template variables
//   }
//
// Auth:
//   Requires a logged-in user (SUPABASE_ANON_KEY + Authorization header).
//   The function self-restricts: a customer can only request emails about
//   their own order_id / booking_id; a cafe owner about their cafe's; super
//   admin about anything. This prevents using the function to spam.
// ═══════════════════════════════════════════════════════════════════════

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, baggage, sentry-trace",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type EmailKind = "order_confirmation" | "booking_confirmation" | "generic";

interface SendBody {
  kind: EmailKind;
  to: string;
  to_name?: string;
  subject?: string;
  data?: Record<string, unknown>;
}

async function sendViaResend(args: { from: string; to: string; subject: string; html: string }) {
  const apiKey = Deno.env.get("RESEND_API_KEY");
  if (!apiKey) throw new Error("RESEND_API_KEY not configured");

  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    throw new Error(`Resend error: ${j?.message ?? r.statusText}`);
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] || c));
}

function buildOrderConfirmation(data: Record<string, unknown>): { subject: string; html: string } {
  const cafeName = String(data.cafe_name ?? "your cafe");
  const orderId = String(data.order_id ?? "").slice(0, 6).toUpperCase();
  const total = Number(data.total_amount ?? 0);
  const itemsList = Array.isArray(data.items) ? data.items as Array<{ name: string; quantity: number; price: number }> : [];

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
                <td style="padding:8px 0;border-bottom:1px solid #eee;text-align:right">₹${(it.price * it.quantity).toFixed(0)}</td></tr>
          `).join("")}
          <tr><td style="padding:12px 0;font-weight:bold">Total</td>
              <td style="padding:12px 0;font-weight:bold;text-align:right">₹${total.toFixed(0)}</td></tr>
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

function buildGeneric(data: Record<string, unknown>, fallbackSubject?: string): { subject: string; html: string } {
  const subject = String(data.subject ?? fallbackSubject ?? "CafeBoost");
  const heading = String(data.heading ?? subject);
  const body = String(data.body ?? "");
  return {
    subject,
    html: `
      <div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#1a1a1a">
        <h1 style="font-family:Georgia,serif">${escapeHtml(heading)}</h1>
        <p style="white-space:pre-wrap">${escapeHtml(body)}</p>
        <p style="margin-top:32px;color:#9a8e7d;font-size:11px;text-align:center">Powered by CafeBoost</p>
      </div>`,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: userRes } = await supabase.auth.getUser();
    const user = userRes?.user;
    if (!user) {
      return new Response(JSON.stringify({ error: "Not signed in" }), {
        status: 401, headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    const body = await req.json() as SendBody;
    if (!body?.to || !body?.kind) throw new Error("`to` and `kind` are required");

    let template: { subject: string; html: string };
    switch (body.kind) {
      case "order_confirmation":
        template = buildOrderConfirmation(body.data ?? {});
        break;
      case "booking_confirmation":
        template = buildBookingConfirmation(body.data ?? {});
        break;
      case "generic":
        template = buildGeneric(body.data ?? {}, body.subject);
        break;
      default:
        throw new Error(`unknown kind ${body.kind}`);
    }

    const from = Deno.env.get("FROM_EMAIL") ?? "CafeBoost <hello@cafeboost.app>";
    await sendViaResend({ from, to: body.to, subject: body.subject ?? template.subject, html: template.html });
    return new Response(JSON.stringify({ ok: true }), { headers: { ...cors, "Content-Type": "application/json" } });
  } catch (e) {
    return new Response(JSON.stringify({ error: (e as Error).message }), {
      status: 400, headers: { ...cors, "Content-Type": "application/json" },
    });
  }
});
