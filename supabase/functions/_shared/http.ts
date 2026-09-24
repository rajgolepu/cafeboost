// ═══════════════════════════════════════════════════════════════════════
// Shared HTTP helpers for edge functions (bundled at deploy time).
//
// CORS policy: strict origin allowlist. Server-to-server callers (Razorpay
// webhooks, DB triggers via pg_net) send no Origin header and are unaffected
// by CORS. Browser callers must come from one of the origins below; anything
// else falls back to the production origin (never '*').
//
// Extra origins (custom domains) can be added at deploy time via the
// ALLOWED_EXTRA_ORIGINS env var (comma-separated).
// ═══════════════════════════════════════════════════════════════════════

const DEFAULT_ORIGINS = [
  "https://cafeboost.vercel.app",
  "https://cafeboost.golepu.in",
  "https://cafeboost-staged.vercel.app",
  "http://localhost:5173",
  "http://localhost:8080",
];

export function allowedOrigins(): string[] {
  const extra = (Deno.env.get("ALLOWED_EXTRA_ORIGINS") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return [...DEFAULT_ORIGINS, ...extra];
}

export function corsHeaders(origin: string | null): Record<string, string> {
  const list = allowedOrigins();
  const allowed = origin && list.includes(origin) ? origin : list[0];
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type, baggage, sentry-trace",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}

export function json(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), "Content-Type": "application/json" },
  });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}
