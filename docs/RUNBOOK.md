# Production Runbook

> Operational reference for the deployed system. If this file and reality
> disagree, fix this file. **Last verified:** 2026-09-30.

## Production stack

| Piece | Where | Notes |
|---|---|---|
| Web app (PWA) | Vercel project `cafeboost` (team `golepus-projects`) | Auto-deploys on push to `main` (CI runs first) |
| Custom domains | `cafeboost.golepu.in` (canonical) ← `cafeboost.vercel.app` | **`cafeboost.golepu.in` is the Razorpay-approved website** — live checkout origin; the vercel domain 308-redirects to it and no browser session runs app JS there |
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

Domain quirk (2026-09-30): Vercel auto-aliases `cafeboost.golepu.in` to every
new production deployment but may leave `cafeboost.vercel.app` pinned to an
older one (the deployment's own redirect rule claims that host). The pinned
deployment still 308s visitors to golepu.in, so this is cosmetic — but if the
redirect ever stops, re-pin manually:
`npx vercel alias set <latest-prod-deployment> cafeboost.vercel.app`.

Migrations AND edge functions ARE auto-deployed after CI succeeds on `main`
(`.github/workflows/deploy.yml` → `supabase db push` + `supabase functions
deploy`). Frontend deploys via Vercel Git Integration. To deploy functions
by hand (rare — e.g. a functions-only hotfix that must not wait for CI):

```bash
npx supabase functions deploy --use-api   # all functions, linked project
```

## Verify after a deploy

1. CI green (all jobs, including `e2e-money-path`).
2. `curl -s -o /dev/null -w "%{http_code}" https://cafeboost.golepu.in` → 200
   (and `curl -s -o /dev/null -w "%{http_code} %{redirect_url}" https://cafeboost.vercel.app` → 308 → golepu.in).
3. Nightly smoke workflow (`.github/workflows/nightly-smoke.yml`) — site up,
   every edge function answers (gateway-404 = function missing), webhook
   rejects unsigned payloads. Also runnable manually via workflow_dispatch.
4. One real test-mode payment from a cafe with test keys if functions changed.

## Per-cafe onboarding (online payments)

1. Cafe owner registers `https://cafeboost.golepu.in` as their website in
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

- **Model A pricing (2026-10-01)**: one active plan — `pro` "CafeBoost Pro"
  ₹499/mo, ₹4,999/yr (old tier rows kept for
  subscription history, deactivated). Free trial is 30 days
  (`platform_settings.trial_days`). Razorpay plans are minted lazily per
  billing period (`razorpay_plan_id` / `razorpay_yearly_plan_id`) — null
  them when changing prices or create-subscription reuses a minted plan at
  the old amount. Smart Sip menu ₹1 items were floored to ₹40 (owner can
  fine-tune in Menu UI).
- Smart Sip's subscription is `cancelled` (owner cancelled the test mandate
  from their UPI app) — re-subscribing from Billing reactivates at current
  pricing. Switching plan or billing period auto-cancels the previous live
  Razorpay mandate (subscription.superseded event) so nobody double-bills.
- **Unconfirmed orders**: an order whose customer never chose a payment
  method shows in owner Orders' "Unconfirmed" section only (no KDS card,
  no new-order chime). Nothing is auto-cancelled — a human cancels.
- Razorpay approved `cafeboost.golepu.in` as the business website
  (2026-09-30) — it is the only checkout origin; the apex `golepu.in` still
  points at GoDaddy parking and is not part of the app.
- 66 pre-existing strict-mode type errors (ratcheted, no known runtime
  impact); CI money-path E2E is the behavioral safety net.

## Ops maintenance (2026-09-30 readiness round)

Background jobs run through the **maintenance-tick** edge function — pg_cron's
worker is disabled on hosted Supabase, so nothing in the DB self-schedules:

- `.github/workflows/ops-cron.yml` POSTs it every 30 minutes.
- Per tick: subscription lifecycle sweep (dunning/trial expiry), data
  retention purge (payment_attempts 180d, activity_logs/notifications 90d,
  kds_pairing_attempts 30d, security_audit_log 365d), webhook dead-man's
  switch (online-paid cafe with zero webhook events in 48h → ops_alert),
  stale refund-claim reconciliation (release-or-record), landing-stats
  snapshot refresh, ops-alert digest email.

**Secrets it needs (set in BOTH places):**
- `MAINTENANCE_SECRET` function secret ←→ `SUPABASE_MAINTENANCE_SECRET`
  GitHub repo secret (they must match; the smoke/ops-cron workflows fail
  loudly if either is missing).
- `OPS_ALERT_EMAIL` (function secret) — where ops alerts + digests go.
- `RESEND_API_KEY` + `FROM_EMAIL="CafeBoost <noreply@golepu.in>"` — wired
  2026-10-01 (edge key "cafeboost-edge-functions", Sending access). Note
  Supabase **Auth** emails use a separate built-in SMTP config on the same
  Resend account (key "cafeboost", managed in dashboard → Auth → SMTP).
  Sender domain `golepu.in` verified in Resend; DKIM/SPF live in GoDaddy
  DNS (`resend._domainkey`, `send` MX/TXT, `rsend` CNAME).

**Alert surfaces:** money-path failures (auto-refund failed, refund record
failed), webhook silence, OTP budget exhaustion — written to `ops_alerts`
(super-admin readable) AND emailed immediately at error severity. Check
`ops_alerts` in Studio if a customer reports a money problem.

**Backup:** `scripts/backup-dump.sh` dumps the full cluster (auth schema
included, via the postgres:17 docker image — host pg_dump is v16) and
REHEARSES the restore into a scratch DB, comparing row counts. Run it before
major releases; copy `backups/*.dump` off-site. Managed PITR (paid plan) is
the second layer, not the only one.

**Load verified:** 50 concurrent order placements on one cafe complete in
~0.6s with a gapless GST invoice sequence (`lunch-rush-load.test.ts`).
Realtime concurrent-client ceiling and beyond-500-tab behavior remain
untested — load-test before any growth campaign.
