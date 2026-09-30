// ═══════════════════════════════════════════════════════════════════════
// Edge Function: maintenance-tick
//
// Hosted-capable scheduler heartbeat. pg_cron's worker is DISABLED on
// hosted Supabase (repo law since migration 20260910000013), so every
// background job the platform needs runs from here, invoked on a schedule
// by .github/workflows/ops-cron.yml (15 min) or manually.
//
// Auth: X-Internal-Secret must equal the MAINTENANCE_SECRET function
// secret. No JWT, no CORS — server-to-server only.
//
// Per tick (each step independent; one failing never blocks the rest):
//   1. sweep_subscription_lifecycle   — dunning + trial expiry (was pg_cron)
//   2. run_data_retention             — purge append-only tables
//   3. check_webhook_silence          — webhook dead-man's switch
//   4. stale refund claims            — reconcile or release leaked
//      claim_refund_amount reservations (the edge process died mid-refund)
//   5. ops-alert digest               — one email per tick covering alerts
//      that never got an immediate email
// ═══════════════════════════════════════════════════════════════════════
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { timeoutSignal } from "../_shared/http.ts";
import { keysForCafe } from "../_shared/razorpayKeys.ts";
import { alertOps } from "../_shared/opsAlert.ts";

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

interface StaleClaim {
  order_id: string;
  cafe_id: string;
  payment_id: string;
  claimed_amount: number;
  claimed_at: string;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405, headers: { "Content-Type": "application/json" },
    });
  }

  const expected = Deno.env.get("MAINTENANCE_SECRET") ?? "";
  const provided = req.headers.get("X-Internal-Secret") ?? "";
  if (expected.length === 0 || !timingSafeEqual(provided, expected)) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401, headers: { "Content-Type": "application/json" },
    });
  }

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  const summary: Record<string, unknown> = {};

  // 1. Subscription lifecycle (dunning, trial expiry) — never ran on hosted
  //    when it was pg_cron-only.
  try {
    const { data, error } = await admin.rpc("sweep_subscription_lifecycle");
    summary.subscription_sweep = error ? { error: error.message } : data;
  } catch (e) {
    summary.subscription_sweep = { error: String(e) };
  }

  // 2. Retention.
  try {
    const { data, error } = await admin.rpc("run_data_retention");
    summary.retention = error ? { error: error.message } : data;
  } catch (e) {
    summary.retention = { error: String(e) };
  }

  // 2b. Landing-stats snapshot refresh (keeps the public landing RPC cheap).
  try {
    const { data, error } = await admin.rpc("refresh_platform_stats_snapshot");
    summary.stats_snapshot = error ? { error: error.message } : "refreshed";
  } catch (e) {
    summary.stats_snapshot = { error: String(e) };
  }

  // 3. Webhook dead-man's switch.
  try {
    const { data, error } = await admin.rpc("check_webhook_silence");
    summary.webhook_silence_alerts = error ? { error: error.message } : data;
  } catch (e) {
    summary.webhook_silence_alerts = { error: String(e) };
  }

  // 4. Stale refund claims. The claiming edge process died between the
  //    reservation and release/finalise. Ask Razorpay what actually happened:
  //    refund exists (matched by amount) → record it; nothing moved → release.
  const claims = (await admin.rpc("list_stale_refund_claims", { p_stale_minutes: 15 }).then(
    (r: { data: StaleClaim[] | null; error: { message: string } | null }) =>
      r.error ? [] : (r.data ?? []),
  )) as StaleClaim[];
  summary.stale_claims_found = claims.length;
  const claimResults: Array<Record<string, unknown>> = [];
  for (const c of claims) {
    try {
      const keys = await keysForCafe(admin, c.cafe_id);
      if (!keys) {
        claimResults.push({ order: c.order_id, action: "skipped", reason: "no cafe keys" });
        continue;
      }
      const r = await fetch(
        `https://api.razorpay.com/v1/payments/${encodeURIComponent(c.payment_id)}/refunds`,
        { signal: timeoutSignal(10_000), headers: { Authorization: `Basic ${btoa(`${keys.keyId}:${keys.keySecret}`)}` } },
      );
      const body = (await r.json().catch(() => null)) as { items?: Array<{ id?: string; amount?: number }> } | null;
      if (!r.ok || !body) {
        claimResults.push({ order: c.order_id, action: "deferred", reason: `razorpay list ${r.status}` });
        continue;
      }
      const wantedPaise = Math.round(Number(c.claimed_amount) * 100);
      const match = (body.items ?? []).find((x) => x.amount === wantedPaise);
      if (match?.id) {
        // Money already left Razorpay — finalise with the reservation the
        // claim already made (record_payment_refund does NOT re-add).
        const { error: recErr } = await admin.rpc("record_payment_refund", {
          _order_id: c.order_id, _refund_id: match.id, _amount: c.claimed_amount,
        });
        if (recErr) {
          claimResults.push({ order: c.order_id, action: "record_failed", error: recErr.message });
          await alertOps(admin, {
            kind: "refund_reconcile_record_failed",
            severity: "error",
            cafeId: c.cafe_id,
            orderId: c.order_id,
            message: `Refund ${match.id} exists at Razorpay but could not be recorded on the order. Manual reconciliation needed.`,
            details: { claimed: c.claimed_amount, refund_id: match.id, error: recErr.message },
          });
        } else {
          claimResults.push({ order: c.order_id, action: "recorded", refund: match.id });
          await alertOps(admin, {
            kind: "refund_claim_reconciled",
            severity: "info",
            cafeId: c.cafe_id,
            orderId: c.order_id,
            message: `Stale refund claim reconciled: Razorpay refund ${match.id} recorded on the order.`,
            details: { claimed: c.claimed_amount, refund_id: match.id },
          });
        }
      } else {
        // No money moved — give the reservation back so the owner can retry.
        const { error: relErr } = await admin.rpc("release_refund_claim", {
          _order_id: c.order_id, _amount: c.claimed_amount,
        });
        if (relErr) {
          claimResults.push({ order: c.order_id, action: "release_failed", error: relErr.message });
        } else {
          claimResults.push({ order: c.order_id, action: "released" });
          await alertOps(admin, {
            kind: "refund_claim_released",
            severity: "warning",
            cafeId: c.cafe_id,
            orderId: c.order_id,
            message: "A stuck refund reservation was released (the refund process died before Razorpay moved money). The order is refundable again.",
            details: { claimed: c.claimed_amount, claimed_at: c.claimed_at },
          });
        }
      }
    } catch (e) {
      claimResults.push({ order: c.order_id, action: "error", error: String(e) });
    }
  }
  summary.stale_claim_results = claimResults;

  // 4b. Booking reminders: confirmed bookings starting within 24h whose
  //     customer has an email — one reminder each (reminder_sent_at marker).
  try {
    const { data: due, error: dueErr } = await admin.rpc("collect_booking_reminders", {
      p_window_hours: 24, p_limit: 50,
    });
    const rows = (dueErr ? [] : (due ?? [])) as Array<{
      booking_id: string; cafe_id: string; cafe_name: string; customer_name: string;
      customer_email: string; booking_date: string; booking_time: string; persons: number; status: string;
    }>;
    summary.booking_reminders_due = rows.length;
    let sent = 0;
    for (const b of rows) {
      try {
        const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/send-email`, {
          method: "POST",
          signal: timeoutSignal(10_000),
          headers: {
            Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            kind: "booking_reminder",
            to: b.customer_email,
            data: {
              cafe_name: b.cafe_name, booking_date: b.booking_date,
              booking_time: b.booking_time, persons: b.persons,
            },
          }),
        });
        if (r.ok) {
          await admin.rpc("mark_booking_reminder_sent", { p_booking_id: b.booking_id });
          sent += 1;
        } else {
          console.error("booking reminder email rejected", r.status, b.booking_id);
        }
      } catch (e) {
        console.error("booking reminder failed (will retry next tick)", b.booking_id, e);
      }
    }
    summary.booking_reminders_sent = sent;
  } catch (e) {
    summary.booking_reminders_error = String(e);
  }

  // 5. Digest: one email for every alert that never got an immediate one.
  try {
    const { data: pendingRows, error: pendingErr } = await admin
      .from("ops_alerts")
      .select("id, kind, severity, cafe_id, order_id, message, created_at")
      .is("notified_at", null)
      .limit(50);
    const rows = (pendingErr ? [] : (pendingRows ?? [])) as Array<Record<string, unknown>>;
    summary.digest_alerts = rows.length;
    if (rows.length > 0) {
      const apiKey = Deno.env.get("RESEND_API_KEY");
      const to = Deno.env.get("OPS_ALERT_EMAIL");
      const from = Deno.env.get("FROM_EMAIL") ?? "CafeBoost Ops <hello@cafeboost.app>";
      if (apiKey && to) {
        const list = rows
          .map((a) =>
            `<li>[${String(a.severity)}] ${String(a.kind)} — ${String(a.message)} <small>(${String(a.created_at)})</small></li>`)
          .join("");
        const sent = await fetch("https://api.resend.com/emails", {
          method: "POST",
          signal: timeoutSignal(10_000),
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            from,
            to,
            subject: `[CafeBoost] ${rows.length} unnotified ops alert${rows.length === 1 ? "" : "s"}`,
            html: `<ul>${list}</ul>`,
          }),
        }).then((r) => r.ok).catch(() => false);
        if (sent) {
          await admin
            .from("ops_alerts")
            .update({ notified_at: new Date().toISOString() })
            .in("id", rows.map((a) => String(a.id)));
        }
      }
    }
  } catch (e) {
    summary.digest_error = String(e);
  }

  return new Response(JSON.stringify({ ok: true, summary }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});
