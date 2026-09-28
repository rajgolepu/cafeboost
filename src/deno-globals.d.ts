/**
 * Ambient declarations for the Deno edge-function runtime.
 *
 * WHY THIS EXISTS (2026-09-28 audit)
 * ---------------------------------
 * The typecheck gate runs `tsc -p tsconfig.check.json`, which pulls in
 * `supabase/functions/**` transitively through the test suite. But every
 * edge-function file produced ONLY environmental noise:
 *
 *   - `TS2304: Cannot find name 'Deno'`          (60 occurrences)
 *   - `TS5097: import path can only end with .ts` (14)
 *   - `TS2307: Cannot find module 'https://esm.sh/...'` (11)
 *
 * Those 85 errors are indistinguishable, in the ratchet, from a REAL type
 * error. The gate is a count comparison, so the noise both (a) inflates the
 * baseline to 179 and (b) buries genuine defects.
 *
 * This was not theoretical: with `admin.rpc(...).catch(...)` reintroduced in
 * `razorpay-refund` — a P0 that stranded customer refund money — the
 * typecheck still reported "179 errors, no new type errors" and CI stayed
 * green. The bug was invisible to the gate.
 *
 * Declaring the small Deno surface the functions actually use
 * (`Deno.env.get`, `Deno.serve`) plus the pinned esm.sh module removes the
 * noise so real errors stand out. This does NOT typecheck Deno semantics
 * fully — it makes the existing gate honest about this codebase.
 *
 * NOTE: this file describes only what the functions use today. If a new
 * Deno API is introduced, add it here or the error will reappear.
 */

declare namespace Deno {
  /** Read an environment variable. Returns undefined when unset. */
  const env: {
    get(key: string): string | undefined;
    set(key: string, value: string): void;
    has(key: string): boolean;
    delete(key: string): void;
    toObject(): Record<string, string>;
  };

  /** The WHATWG Request/Response types are global in Deno, so `serve` is
   *  the only surface these handlers need. */
  const serve: (
    handler: (req: Request) => Response | Promise<Response>,
  ) => { finished: Promise<void>; shutdown(): Promise<void> };

  function exit(code?: number): never;
  function readTextFile(path: string | URL): Promise<string>;
}

/**
 * Supabase Edge Runtime host object. Present only on hosted/deployed edge
 * functions (`supabase functions serve` and local `supabase start` do not
 * provide it) — which is exactly why otp-send guards it with
 * `typeof EdgeRuntime !== "undefined"`. Declared so that guard typechecks.
 */
declare const EdgeRuntime: { waitUntil?: (promise: Promise<unknown>) => void };

/** Pinned edge-runtime dependency. The exact version is deliberate — it is
 *  what the edge runtime resolves at deploy time. */
declare module "https://esm.sh/@supabase/supabase-js@2.45.0" {
  // Re-export the real client types so `createClient` keeps its signatures.
  export * from "@supabase/supabase-js";
  import { createClient as _createClient } from "@supabase/supabase-js";
  export const createClient: typeof _createClient;
  export default { createClient: _createClient };
}
