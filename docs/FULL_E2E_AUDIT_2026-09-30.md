# Full E2E Audit — 2026-09-30

Completes the sweep started in `docs/phase0-discovery/` (happy-path discovery,
2026-09-30). This pass drove the **real UIs over the real money paths** on the
local stack (dev server :8080, local Supabase, cloudflared tunnel →
`*.trycloudflare.com` for Razorpay outbound webhooks), with live Razorpay
**test mode** (`rzp_test_ThLjKrW6NG7MUW`).

Branch: `fix/role-isolation-2026-09-29`. One production-relevant bug was found
and fixed during this sweep (P1, below). Every other flow behaved as designed,
including the audit hardening from `abf3097`.

## What was verified (browser E2E, live Razorpay test mode)

### Food payments — per-cafe account (the whole stack)
1. **Owner connects Razorpay** (Settings → Payments → Connect account): test
   keys verified live with Razorpay before save; toast confirms TEST mode.
   Reload shows "Currently connected · rzp_test_… · Webhook secret: set".
   Secrets write-only (`get_cafe_payment_account` never returns them).
2. **Trigger**: `sync_online_payments_flag` flipped `cafes.online_payments_enabled
   → t` for Brew & Bite only; Smart sip stays `f`.
3. **Customer surface**: Brew & Bite checkout offers "Pay with UPI" (+ Pay at
   Counter); Smart sip checkout offers **Pay at Counter only** — per-cafe
   isolation on the customer surface confirmed.
4. **Online payment E2E** (Brew & Bite, ₹540 + GST ₹27 = ₹567, Takeaway):
   `razorpay-create-order` (per-cafe keys) → Razorpay checkout modal (Test
   Mode badge, merchant "Brew & Bite") → UPI success `pay_ThxohQMgfePcbP` →
   client `razorpay-verify` → order `payment_status='paid'`, `method='upi'`,
   real Razorpay order/payment ids stored, `paid_at` set. Audit trail:
   `order.created` → `capture` → `client.verify`.
   - Note: Razorpay test mode rejects `4111…1111` as an **international** card
     on an INR account — UPI is the reliable simulated path in test mode.
5. **Webhooks through the tunnel** — see P1 below. After the fix, a faithful
   signed `payment.captured` replay of the real payment returned 200, recorded
   the `payment.captured` attempt row, and was **idempotent on the
   already-client-verified order** (same-payment replay → `already_paid`, no
   spurious auto-refund). A faithful `payment.failed` (the real card
   attempt `pay_ThxnyZLCZQwylR`, rejected as international) recorded correctly.
   A **bad-signature control was rejected 401**.
6. **Refund E2E** (owner-initiated, Payments dashboard → Refund on the ₹567
   order): real Razorpay refund `rfnd_ThxxxaSIB9tORs`; order →
   `refunded`/`cancelled`; `external_refund_ledger` exactly 1 row;
   loyalty points **-54 "Refund reversal"** in the same transaction;
   faithful `refund.processed` webhook → 200, ledger still exactly 1 row
   (idempotent). Admin GMV correctly dropped the refunded order.

### SaaS subscription (platform-billed)
7. Billing → Growth (₹2,499/mo) → `razorpay-create-subscription`
   **auto-minted** `plan_Thy3jcb1aMkjFr` from the plan row (write-back
   verified) → hosted Razorpay subscription checkout (sub_Thy3jp0YQi5v0D) →
   EMandate flow → **subscription active**, next due 30 Oct 2026.
8. Real platform webhooks processed via tunnel into `billing_events`:
   `subscription.created` → `subscription.activated` → `subscription.charged`
   (with payment + subscription refs). Admin Subscriptions/Breakdown show
   Trialing 1 / Active 1; MRR ₹2,499.
9. **Gating**: `can_accept_orders` and `can_accept_bookings` both true with
   the active subscription (DB-enforced, not just UI).

### Non-money flows
10. **KDS pairing**: owner generates one-time code (NARDGR) → KDS page pairs
    → Kanban board live ("New / Cooking / Ready for runner"), device labelled.
11. **Staff join**: invite link (runner, max 1 use) → open on a customer tab →
    "Staff access activated" → tab re-derived identity across the side
    boundary (customer → staff surface) — live exercise of the 414b80b fix.
12. **Bookings**: confirmed booking visible on the customer side (calendar
    export, modify/cancel controls) — booked from phase-0 discovery.
13. **Loyalty**: per-cafe balances (Brew & Bite 40 pts vs Smart sip 0),
    rewards catalog, ledger reconciles earned/earned/reversed to the balance.

### Admin
14. Super-admin sign-in, Platform Dashboard metrics reconcile exactly with
    the sweep's live data (MRR, cafes, GMV, subscription breakdown), and
    Billing events lists the three webhook rows with Razorpay refs.

## P1 found & fixed during this sweep (78d4acb)

**Every Razorpay webhook fail-closed with 500.** `fetchLivePayment` /
`fetchLiveRefund` in `razorpay-webhook` unwrapped `body.payment` /
`body.refund`, but Razorpay's **REST API returns the entity at the top
level** (that wrapper only exists in webhook payloads). Result: HMAC passed,
cafe resolved, live fetch succeeded — then the valid payment was discarded
and the function returned 500 "could not verify payment with Razorpay" for
**every** event, including Razorpay's own real deliveries (observed 500-loop
in the edge logs for `payment.failed`). Razorpay retries, gives up;
double-payment auto-refund and external refund reconciliation were dead code.

The unit test mocked the API with the same wrong wrapped shape — suite stayed
green while production behavior was broken. Fixed both the function
(top-level entity, shape-validated) and the mock (real shape), then verified
the full webhook paths E2E (see §5). Lesson recorded: mock the real wire
shape, not the code's expectation.

## Still untested (unchanged from phase-0 list, minus what this pass closed)

- KDS on real kitchen hardware; push notifications on device.
- Live (production-key) Razorpay money path; real DLT-registered SMS sender.
- Safari/iOS PWA install + payment sheet behavior.
- Loyalty **redemption** (balance 40 < cheapest reward 200 pts) — earn,
  reversal, catalog, and balance isolation are verified; redemption UI is not.

## Production deployment — 2026-09-30 (late)

All of the above is now **deployed to production** (same day, second sweep):

- `main` fast-forwarded to `48cc48d` (audit fixes + webhook P1 fix); CI green;
  Vercel production deploy Ready. Public site: **https://cafeboost.golepu.in**
  (apex `golepu.in` still on GoDaddy parking — optional DNS fix; bare
  `cafeboost-*.vercel.app` URLs stay behind Deployment Protection).
- All 12 edge functions redeployed to the cloud project (they predated the
  webhook P1 fix). Fail-closed probe verified.
- Razorpay (test mode): webhooks re-pointed from the dead tunnel URL to the
  prod function URLs; webhook secrets rotated on both sides.
- Production E2E (real accounts, cafeboost.golepu.in): owner sign-in, per-cafe
  key connect (test keys first), customer phone-OTP sign-in via the owner's
  SMS gateway, ₹20 UPI order paid end-to-end, `payment.captured` webhook
  landed in prod `payment_attempts` 16s before client verify (idempotent),
  plan prices minting path verified. SQL-verified on prod via dashboard.

## Live-money readiness — pending ONE external gate

Everything for real money is staged: live key pair generated and stored
(function secrets + Smart Sip account, live-verified), live food webhook
(4 events, secret rotated), live subscription webhook created (6 events),
plan prices set to ₹1 and Smart Sip menu at ₹1 for cheap verification.
A live ₹1 UPI payment attempt FAILED with a Razorpay **website-origin
mismatch**: the account's approved website was `cafeboost.vercel.app` (a dead
subdomain — not our project); the corrected submission to
`cafeboost.golepu.in` is **under Razorpay review (24-48h)**. Once approved:

1. Re-run the ₹1 food order at cafeboost.golepu.in → expect capture + webhook.
2. Owner Billing → Growth ₹1 → authorize mandate → verify `billing_events`
   (`subscription.created/activated/charged`) + `can_accept_orders`.
3. Optionally restore real prices (`subscription_plans`, menu) after sign-off.

Note: a failed live payment does NOT touch the DB ledger beyond the recorded
`payment.failed` attempt row; UPI failures auto-reverse at the bank.

## Gates at time of writing

- Unit: **320/320** (46 files) · Lint: **0 errors** (23 pre-existing warnings)
- Typecheck ratchet: **75 = baseline** · Build: **clean** (PWA precache 111)
