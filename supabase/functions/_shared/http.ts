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

// 2026-09-30 launch: golepu.in is the ONLY production origin — it is the
// Razorpay-approved website and cafeboost.vercel.app 308-redirects to it
// (vercel.json), so no browser session executes app JS from the vercel host.
const PROD_ORIGINS = ["https://cafeboost.golepu.in"];

// The staging deployment is NOT a production origin. It shipped in this list
// until 2026-09-28, which meant a browser session on the staging host was
// trusted against the production edge functions. Staging adds itself below
// only when SUPABASE_URL actually points at a staging project.
const STAGING_ORIGINS = ["https://cafeboost-staged.vercel.app"];

// Localhost dev origins only when actually serving a local runtime — they
// must not ship in the production allowlist (2026-09-26 audit).
function defaultOrigins(): string[] {
  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const isLocal = /localhost|127\.0\.0\.1|kong:8000/.test(url);
  // A staging Supabase project is identified by its own URL, so staging gets
  // the staging origin — never a production project.
  const isStaging = /staged|staging/i.test(url) && !isLocal;
  const extra = isLocal ? ["http://localhost:5173", "http://localhost:8080"] : isStaging ? STAGING_ORIGINS : [];
  return [...PROD_ORIGINS, ...extra];
}

export function allowedOrigins(): string[] {
  const extra = (Deno.env.get("ALLOWED_EXTRA_ORIGINS") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return [...defaultOrigins(), ...extra];
}

export function corsHeaders(origin: string | null): Record<string, string> {
  const list = allowedOrigins();
  const allowed = origin && list.includes(origin) ? origin : list[0];
  return {
    "Access-Control-Allow-Origin": allowed,
    // Origin echo varies per request — caches must not serve one origin's
    // CORS response to another (2026-09-26 audit).
    "Vary": "Origin",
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

// ═══════════════════════════════════════════════════════════════════════
// Outbound-fetch timeout primitive (20260930000005 money-integrity round).
//
// AbortSignal.timeout() exists in Deno and modern Node but NOT in the jsdom
// environment the function unit tests run under — one missing global broke
// every mocked fetch. AbortController + setTimeout works in every runtime
// the repo touches (Deno, Node, jsdom), so all outbound timeouts go through
// this helper. The timer is unref-ed where possible so a pending timeout
// never keeps a runtime alive by itself.
// ═══════════════════════════════════════════════════════════════════════
export function timeoutSignal(ms: number): AbortSignal {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`outbound fetch timed out after ${ms}ms`)), ms);
  // Deno has Timer.unref? (no) — Node/jsdom do. Guarded so it works in both.
  const unref = (timer as unknown as { unref?: () => void }).unref;
  if (typeof unref === "function") unref.call(timer);
  return controller.signal;
}
