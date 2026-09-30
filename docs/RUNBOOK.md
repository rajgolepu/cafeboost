# Production Runbook

> Operational reference for the deployed system. If this file and reality
> disagree, fix this file. **Last verified:** 2026-09-30.

## Production stack

| Piece | Where | Notes |
|---|---|---|
| Web app (PWA) | Vercel project `cafeboost` (team `golepus-projects`) | Auto-deploys on push to `main` (CI runs first) |
| Custom domains | `cafeboost.vercel.app` + `cafeboost.golepu.in` | **`cafeboost.vercel.app` is the Razorpay-approved website** — live checkout origin |
| Backend | Supabase cloud project `qeocxmqqhhvulfwvahdg` ("Cafeboost", Mumbai) | DB, Auth, Realtime, Edge Functions |
| Razorpay (food money) | Each cafe's OWN account | Keys stored write-only in `cafe_payment_accounts`; platform NEVER holds food money |
| Razorpay (SaaS fees) | Platform account `GOLEPU RAJ KUMAR` | Live keys in edge-function secrets; subscriptions always platform-billed |
| OTP SMS | Owner's Android phone via android-sms-gateway | `SMS_PROVIDER=sms-gateway` in function secrets |

## Deploy

```bash
git push origin main          # CI (lint, typecheck, unit, DB suite, money-path E2E) → Vercel auto-deploy
```

Rollback: Vercel dashboard → Deployments → previous production deployment →
**Promote to Production** (or `npx vercel rollback`). The Supabase schema is
not touched by app deploys.

Edge functions are NOT auto-deployed by pushes. After changing
`supabase/functions/**`:

```bash
npx supabase functions deploy --use-api   # all functions, linked project
```

## Verify after a deploy

1. CI green (all jobs, including `e2e-money-path`).
2. `curl -s -o /dev/null -w "%{http_code}" https://cafeboost.vercel.app` → 200.
3. Nightly smoke workflow (`.github/workflows/nightly-smoke.yml`) — site up,
   every edge function answers (gateway-404 = function missing), webhook
   rejects unsigned payloads. Also runnable manually via workflow_dispatch.
4. One real test-mode payment from a cafe with test keys if functions changed.

## Per-cafe onboarding (online payments)

1. Cafe owner registers `https://cafeboost.vercel.app` as their website in
   their Razorpay dashboard (approval can take 24-48h — Razorpay blocks
   live checkouts from unregistered origins; test mode is unaffected).
2. Owner creates a webhook in their dashboard →
   `https://qeocxmqqhhvulfwvahdg.supabase.co/functions/v1/razorpay-webhook`
   (events: payment.captured, payment.failed, refund.processed) and copies
   the signing secret.
3. Owner pastes key id + key secret + webhook secret into CafeBoost →
   Settings → Payments. Keys are verified live before saving and are
   write-only afterwards. The `online_payments_enabled` trigger flips
   automatically.

## Secrets inventory

- **Edge-function secrets** (`npx supabase secrets list`): `RAZORPAY_KEY_ID/_SECRET`
  (platform, LIVE), `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_SUBSCRIPTION_WEBHOOK_SECRET`
  (rotated 2026-09-30; same values live in the two Razorpay dashboard webhooks),
  `SMS_GATEWAY_*`, `SMS_PROVIDER`, `VAPID_*`, `PUSH_INTERNAL_SECRET`, `SITE_URL`.
- **Per-cafe secrets** live ONLY in `cafe_payment_accounts` (write-only; never
  returned by any RPC).
- **CI repo secrets**: `RAZORPAY_TEST_KEY_ID/SECRET` (test mode) arm the
  wire-shape contract test and the money-path E2E.

## Money-path invariants (do not break)

- Webhooks re-fetch payment/refund state from Razorpay's REST API before
  acting; HMAC only proves "which cafe", never "did money move". REST
  responses are TOP-LEVEL entities (`body.id`, `body.entity`) — the wrapped
  `payload.payment.entity` shape exists only in webhook bodies.
- Same-payment replays are idempotent (`record_payment_capture` →
  `already_paid`); a DIFFERENT payment id on a paid order auto-refunds.
- Refunds are ledger-first (`external_refund_ledger`, one row per refund id).
- Subscription gating is DB-enforced (`can_accept_orders` /
  `can_accept_bookings`); `profiles.role` is a display cache, never
  authorization.

## Known state / pending

- Plan prices are ₹1/mo and Smart Sip's menu is ₹1 (real-money testing).
  To restore: update `subscription_plans` **and null `razorpay_plan_id`**
  (create-subscription reuses an already-minted Razorpay plan and would keep
  charging the old amount), plus restore menu prices.
- Smart Sip's subscription is `cancelled` (owner cancelled the test mandate
  from their UPI app) — re-subscribing from Billing reactivates.
- Apex `golepu.in` still points at GoDaddy parking; Razorpay rejected its
  website registration for the same reason. Point the apex at Vercel first,
  then re-submit, if the golepu.in origin is wanted later.
- 67 pre-existing strict-mode type errors (ratcheted, no known runtime
  impact); CI money-path E2E is the behavioral safety net.
