// ═══════════════════════════════════════════════════════════════════════
// Shared: server-side ops alerts (migration 20260930000005).
//
// The platform's money-path failures used to be console.error-only — nobody
// watches edge-function logs. alertOps() records the failure in ops_alerts
// (visible to the super admin) and, for errors, emails the on-call address
// via the same Resend account send-email uses. It NEVER throws: alerting
// must not break the request it is reporting on.
//
// Emails are best-effort: the ops_alerts row is the durable record; the
// maintenance-tick digest also re-notifies any alert that never got emailed.
// ═══════════════════════════════════════════════════════════════════════

import { timeoutSignal } from "./http.ts";

type SupabaseLike = {
  from: (table: string) => {
    select: (cols: string) => {
      eq: (col: string, val: unknown) => {
        gte: (col: string, val: unknown) => {
          maybeSingle: () => PromiseLike<{ data: unknown }>;
        };
      };
    };
    insert: (row: Record<string, unknown>) => PromiseLike<{ error: unknown }>;
  };
};

export interface OpsAlert {
  kind: string;
  severity?: "info" | "warning" | "error";
  cafeId?: string | null;
  orderId?: string | null;
  message: string;
  details?: Record<string, unknown>;
  /** Skip if an unresolved alert with the same dedupe key exists in this window. Default 12. */
  dedupeHours?: number;
}

/** The durable record + best-effort email. Resolves always; logs failures. */
export async function alertOps(
  admin: SupabaseLike,
  alert: OpsAlert,
): Promise<void> {
  const severity = alert.severity ?? "error";
  const dedupeHours = alert.dedupeHours ?? 12;
  const dedupeKey = `${alert.kind}|${alert.cafeId ?? "-"}|${alert.orderId ?? "-"}`;
  try {
    // Light dedupe: Razorpay retries the same event up to ~6 times; without
    // this, one stuck refund produces a mailbox of identical emails.
    if (dedupeHours > 0) {
      const since = new Date(Date.now() - dedupeHours * 3600_000).toISOString();
      const { data: existing } = await admin
        .from("ops_alerts")
        .select("id")
        .eq("dedupe_key", dedupeKey)
        .gte("created_at", since)
        .maybeSingle();
      if (existing) return;
    }

    const { error } = await admin.from("ops_alerts").insert({
      kind: alert.kind,
      severity,
      cafe_id: alert.cafeId ?? null,
      order_id: alert.orderId ?? null,
      message: alert.message,
      details: alert.details ?? null,
      dedupe_key: dedupeKey,
    });
    if (error) {
      console.error("ops_alert insert failed:", error);
      return;
    }
  } catch (e) {
    console.error("alertOps insert failed:", e);
    return;
  }

  if (severity !== "error") return;
  await emailOps(alert, dedupeKey);
}

/** Best-effort immediate email for error-severity alerts. */
async function emailOps(alert: OpsAlert, dedupeKey: string): Promise<void> {
  const apiKey = Deno.env.get("RESEND_API_KEY");
  const to = Deno.env.get("OPS_ALERT_EMAIL");
  const from = Deno.env.get("FROM_EMAIL") ?? "CafeBoost Ops <hello@cafeboost.app>";
  if (!apiKey || !to) return; // digest in maintenance-tick will cover it

  try {
    await fetch("https://api.resend.com/emails", {
      method: "POST",
      signal: timeoutSignal(5_000),
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to,
        subject: `[CafeBoost ${alert.severity ?? "error"}] ${alert.kind}`,
        html:
          `<p><strong>${escapeHtml(alert.message)}</strong></p>` +
          `<p>kind: ${escapeHtml(alert.kind)}<br/>` +
          `cafe: ${escapeHtml(alert.cafeId ?? "-")}<br/>` +
          `order: ${escapeHtml(alert.orderId ?? "-")}<br/>` +
          `dedupe: ${escapeHtml(dedupeKey)}</p>` +
          (alert.details
            ? `<pre>${escapeHtml(JSON.stringify(alert.details, null, 2))}</pre>`
            : ""),
      }),
    });
  } catch (e) {
    console.error("ops alert email failed (row is durable in ops_alerts):", e);
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] || c));
}
