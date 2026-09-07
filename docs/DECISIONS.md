# Decision Register — Non-Obvious Decisions & Gotchas

> Part of the developer docs site. ADRs for decisions whose *reasoning*
> is not recoverable from the code, newest first. Older ADRs (multi-env,
> pre-commit hooks) live in [ARCHITECTURE.md](../ARCHITECTURE.md).
> Each entry: Context → Decision → Why it's non-obvious → What breaks if
> reverted.

## DR-009 · 2026-09-07 — Per-identity session slots (multi-tab auth)

**Context:** supabase-js (2.105.0) broadcasts every auth event to all
tabs and `_saveSession` blindly overwrites one physical storage key. An
owner signed in on tab 1 and a customer login on tab 2 corrupted the
owner session — reported as a security/data-integrity bug during pilot
testing.

**Decision:** per-identity storage slots (`cafeboost:slot:<uuid>`),
per-tab slot binding in sessionStorage, fresh-slot allocation on
different-user sign-in, dead-slot ids never reused, and a
foreign-identity guard in `onAuthStateChange` that ignores events whose
user id doesn't match the tab's slot anchor.

**Non-obvious:** `listenToBroadcastChannel: false` is NOT honored by
the client — the option exists but the channel is created
unconditionally (GoTrueClient.ts:445). Patching around the library was
considered and rejected (upgrade-hostile); the storage adapter is the
supported seam (its contract is just getItem/setItem/removeItem).

**Breaks if reverted:** silent cross-tab identity overwrite returns —
worse than the bug report suggests, because a *stale* slot binding can
survive a reload, so an owner can order as a customer without noticing.

## DR-008 · 2026-09-05 — Phone-OTP with a synthetic gotrue email

**Context:** customers needed phone login; gotrue's native phone auth
requires Twilio/MessageBird. The owner's SMS channel is an
android-sms-gateway rig, later to be swapped for a DLT-registered
provider.

**Decision:** custom OTP functions (`otp-send`/`otp-verify`) writing
hashed codes to `otp_requests`, then session bootstrap via
`admin.generateLink(magiclink)` on a deterministic synthetic email
`<digits>@otp.cafeboost.app`.

**Non-obvious:** gotrue issues a **SIGNUP**-type token the first time
the synthetic user is created and MAGICLINK afterwards; verifying with
the wrong type 403s "Email link is invalid or has expired". Manual
testing masks this because the second attempt (user now exists)
succeeds. `otp-verify` passes the real `verification_type` through.

**Breaks if reverted:** hardcoding the verify type breaks every
first-ever login while passing every manual retest.

## DR-007 · 2026-09-05 — Crash-safe function ACL pattern

**Context:** the bundled Supabase Postgres 17.6 (aarch64) SEGFAULTS the
whole cluster when a role with NO entry in a function's `proacl`
executes it. PostgREST exposes every RPC to `anon`, so a REVOKE-only
function is a one-request database-crash DoS.

**Decision:** every browser-reachable function: `GRANT EXECUTE TO anon,
authenticated` + in-body guard rejecting non-user roles.

**Non-obvious:** the failure is a SEGFAULT of the backend process, not
a permission error — the API returns connection reset, logs point at
nothing, and every connection dies. Documented in AGENTS.md and pinned
by `p0-crash-safety.test.ts`.

**Breaks if reverted:** any anon request to the reverted RPC crashes
the entire database for everyone.

## DR-006 · 2026-09-05 — SMS OTP template splits the code

**Context:** live Jio testing showed bare 6-digit "verification code"
SMS from a personal SIM fails at the radio level
(`RESULT_ERROR_GENERIC_FAILURE`) while plain text from the same SIM
delivers. Indian carriers scrub OTP-pattern SMS from non-DLT senders.

**Decision:** template sends the code as "XX XX XX" with neutral
wording; `otp-verify` and the UI normalize spaces out before hashing.

**Non-obvious:** this is a carrier-side policy, invisible in any local
test — delivery failures only appear on real Indian networks.

**Breaks if reverted:** OTPs silently never arrive for real users;
local/e2e tests keep passing (they mint codes via RPC).

## DR-005 · 2026-09-06 — Edge-function env needs full stop/start

**Context:** `supabase start` loads `supabase/functions/.env` into the
edge-runtime container; `docker restart` does NOT re-read it.

**Decision:** treat any change to function env as requiring a full
`supabase stop && supabase start` cycle.

## DR-004 · 2026-09-05 — In-band errors for log-then-fail flows

**Context:** `RAISE` inside a plpgsql function rolls back EVERYTHING the
function did — including the attempt/audit log INSERT that was supposed
to record the failure.

**Decision:** functions that log attempts (KDS pairing, OTP, refunds)
return `{"error": ...}` objects instead of raising, so the log row
commits.

**Non-obvious:** the audit trail for a brute-force attempt only exists
if the failure path commits — a guard that RAISEs destroys its own
evidence.

## DR-003 · 2026-09-07 — Refund claim/finalize as two RPCs

**Decision:** `claim_refund_amount` reserves (`FOR UPDATE`, bumps
`refunded_amount`) atomically before the Razorpay call;
`record_payment_refund` finalizes. Concurrency, cap checks, and
authorization all happen in the claim.

**Breaks if reverted:** two staff refunds in flight double-spend the
order balance (reproduced pre-fix).

## DR-002 · 2026-09-07 — Push topic is a hash, not the route

**Context:** web-push `topic` must be URL-safe-base64 ≤32 chars; using
`payload.url` (e.g. `/app/orders`) throws
"Unsupported characters set…" and kills the push.

**Decision:** `topicFor(seed)` = FNV-1a hash → short base36 string.
Discovered via a local web-push repro before it could break production.

## DR-001 · 2026-09-07 — Menus policy anchored on `cafes_safe`

**Context:** dropping the anon full-row `cafes` SELECT policy (it leaked
`kds_pairing_code` + owner id) broke anon menu browsing — policy
subqueries execute with the caller's role, and anon can't read `cafes`.

**Decision:** the `menu_items` public-read policy uses
`EXISTS (... FROM public.cafes_safe cs ...)`, which anon CAN read.

**Non-obvious:** RLS policy subqueries do NOT run as the policy owner —
they run as the session role. "Fixed a leak, broke the menus" is the
signature of this gotcha.

## DR-000 · 2026-09-08 — Privacy-requests identity is snapshotted

**Context:** `privacy_requests.user_id` FK targets `auth.users(id)`, so
PostgREST cannot resolve a `profiles` embed (no FK to profiles) — the
admin queue query 500s with "Could not find a relationship".

**Decision:** denormalized `customer_name`/`customer_phone` snapshot
columns written at submit time. Bonus: the identity at request time is
exactly what an audit trail wants, even if the profile changes later.
