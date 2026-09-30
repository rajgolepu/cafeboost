# CafeBoost — Business, Financial & Infrastructure Baseline

**Date:** 8 September 2026 · **Author:** engineering (sprint tasks #9 + #10)
**Purpose:** the single honest reference for the revenue model, pricing,
unit economics, infrastructure, and scaling pressure points — with every
number labeled so nobody mistakes an estimate for a fact.

> **Label key (used on every number):**
> - **[V]** Verified — read from live systems (DB, dashboards, config) this session
> - **[E]** Estimated — reasoned estimate, not from a bill or dashboard
> - **[A]** Assumption — planning input that must be validated
> - **[U]** Unknown — could not be determined this session; how to find out is noted
>
> **No number in this document is invented.** Where the honest answer is
> "we don't know yet", it says so.

---

## 1. Revenue model & pricing — VERIFIED

Source: live `subscription_plans` table (prod DB synced from the same
migrations) `[V]` and `platform_settings` `[V]`.

| Plan | Monthly (₹) | Yearly (₹) | What the plan row says |
|---|---|---|---|
| Starter | 999 | 9,990 | ≤500 customers, loyalty, basic bookings, email support, 1 location |
| Growth (default) | 2,499 | 24,990 | unlimited customers, QR ordering, email + push notifications, advanced analytics, priority support, 1 location |
| Roastery | 4,999 | 49,990 | ≤5 locations, custom branding, API access, dedicated manager |

Platform mechanics `[V]`: 14-day free trial with full Growth features
(`trial_days`); failed payments keep the cafe operating for
`past_due_grace_days` = 7; platform currency INR; default plan after
trial = Growth.

**Revenue streams (current reality):**
1. **SaaS subscriptions to cafes** — the only revenue line that exists
   in code today `[V]`. Razorpay subscription flow is built
   (`razorpay-create-subscription` + lifecycle webhook) but
   **real Razorpay keys are not yet configured** `[V — no live
   subscription has ever been paid]`. Revenue to date: **₹0 [V — no
   completed subscription payments exist]**.
2. **Payment margin on food orders** — NOT a revenue stream today.
   There is no platform fee/commission logic anywhere in the codebase
   `[V]`. (Also legally significant — see LEGAL_COMPLIANCE §3.)
3. **Future candidates (NOT commitments):** SMS/marketing add-ons,
   payment-margin, multi-location premium. Roadmap items only.

**Pricing sanity observations [E]:**
- Starter→Growth is a 2.5× jump whose main unlock is QR ordering —
  QR is the flagship feature, so Starter works as an anchor plan.
- Yearly discounts are "2 months free" (~17%) on all tiers — standard
  SaaS shape, defensible.
- "SMS marketing" is listed in Growth features but no SMS-marketing
  feature exists in the product yet — either build it, support it via
  push (which exists), or soften the claim before charging customers.
  **This is a real product-integrity gap [V — feature list vs code].**
  RESOLVED 2026-09-30: the plan table now advertises "email + push
  notifications" (both real). SMS remains OTP-only (single-SIM rig).

## 2. Unit economics — mostly ESTIMATES, inputs unknown

```
Gross margin per Growth cafe (monthly):
  Revenue           ₹2,499           [V — price]
  – Supabase share  ₹  0–~50         [E — see §3; usage-based, unknown tier]
  – SMS/OTP share   ₹  ~0–30         [E — see §3; depends on logins/verifies]
  – Email (Resend)  ₹  ~0–5          [E — free tier likely enough per cafe]
  – Payment fees    n/a today        [V — no commission charged]
  ≈ Gross margin    ~₹2,400+/month per cafe  [E]
```

**Key unknowns that change this materially:**
- Supabase tier (Free vs Pro) — **[U]**; owner must check the Supabase
  dashboard (Settings → Subscription). Free tier pauses after 7 days of
  inactivity, which would take the whole platform down; Pro is
  **$25/mo (~₹2,100)** as of writing `[E — public pricing page, verify]`.
- Whether one Supabase project serves all cafes (yes today, single
  project `[V]`) — costs are shared, margin improves with every cafe.
- SMS costs per login (OTP) at production volume — current rig is the
  owner's SIM (₹0 incremental) `[V]`; a DLT-registered sender
  (MSG91/Twilio) costs per-message at rates we haven't priced yet `[U]`.

**Break-even sketch [E/A]:** with ₹2,499 Growth cafes and fixed infra at
roughly Supabase Pro + Vercel Pro ≈ ₹3,500–4,500/month equivalent
`[E — ₹2,100 Supabase + Vercel $20 + misc]`, break-even is ~2 paying
cafes/month. This is a low-stress number; the real cost line to watch
is SMS if OTP volume grows.

## 3. Infrastructure inventory — VERIFIED where possible

| Component | What | Status |
|---|---|---|
| Frontend hosting | Vercel, project `cafeboost` (team prj_6YU0…) `[V]` | Live: https://cafeboost.golepu.in (200) `[V]`; **tier Unknown** — likely Hobby/Free until upgraded `[U]` |
| Database/Auth/Realtime/Edge | Supabase project `Cafeboost` ref `qeocxmqqhhvulfwvahdg` `[V]`, region **South Asia (Mumbai)** `[V]` | Prod DB wiped+migrated 2026-09-06, all migrations + seed applied `[V — deploy log]`; **plan tier Unknown** `[U]` |
| Staging project | `cafeboost-staging` ref `pyheurtjltwhoubdnsxa`, Tokyo `[V]` | Exists but not part of the active pipeline today `[V]` |
| Local dev | Docker Supabase via VPN IP `10.66.66.1:54321` `[V]` | Used for all sprint verification |
| Edge functions | 10 deployed to prod (`otp-send`, `otp-verify`, 6 Razorpay, `send-email`, `send-push`) `[V — deploy log 2026-09-06]` | SMS = android-sms-gateway (owner's vivo/Jio rig, Cloud Server mode) — currently unreachable `[V]` |
| Payments | Razorpay, single platform account `[V — env + code]` | Keys for subscription flow not yet configured `[V]` |
| Email | Resend API `[V — code]` | Configured; volume negligible |
| Error monitoring | Sentry `[V — code]` | Scrubbed via sentry-scrub |
| Domain | `cafeboost.app` used in synthetic OTP emails; production URL is `cafeboost.golepu.in` (Razorpay-approved 2026-09-30) `[V]` | Apex `golepu.in` parked — not part of the app `[V]` |

**Cost stack today [E]:** approximately **₹0–4,500/month** depending on
Supabase/Vercel tiers (both have free tiers that plausibly cover current
zero-traffic load) — precise figure **[U]** pending dashboard checks by
the owner (5 minutes: Supabase → Billing, Vercel → Usage).

## 4. Scaling pressure points (task #10) — engineering view

Ordered by "what breaks first":

1. **Single Postgres instance (shared by all tenants).** Every cafe's
   orders/queries hit one DB. Current load (1 cafe, 300 seeded orders)
   is trivial `[V]`. Soft ceiling: low thousands of concurrent users
   on provisioned compute before p95 latency pain `[E]`. Mitigations
   already in place: per-cafe RLS (index-friendly `cafe_id` filters),
   composite index `orders(cafe_id, created_at DESC)` added this sprint
   `[V]`, analytics in a materialized view not live aggregation
   `[V]`. Next step when needed: read replicas → then pgbouncer
   pooling (Supabase handles) → then tenant-sharding only if ever
   needed for a single-hot-tenant problem.
2. **Realtime fan-out.** Each KDS screen + owner dashboard subscribes
   to order changes. Realtime connections are per-client; hundreds of
   KDS tablets across cafes is fine, tens-of-thousands isn't
   `[E]`. Watch: Supabase Realtime connection limits per tier `[U]`.
3. **Edge function invocations.** OTP send/verify dominates (every
   login = 2 invocations + SMS). Included quotas are generous
   `[E]`; at scale this is the first line item that grows with
   customers rather than cafes.
4. **OTP SMS cost & deliverability.** The personal-SIM gateway is a
   prototype, not production infra — single point of failure
   (currently down) and carrier rate limits `[V]`. Production blocker
   for real volume: DLT-registered sender (MSG91/Twilio) `[V —
   documented in LEGAL_COMPLIANCE + AGENTS]`.
5. **One Razorpay account for all cafes' food money.** Not a
   performance issue — a structural one (refund/tenancy/legal).
   Recommended split to per-cafe accounts already documented
   `[V — LEGAL_COMPLIANCE §3]`.
6. **Frontend bundle.** Precache cut ~810KB this sprint; charts/QR
   scanner lazy + runtime-cached `[V]`. No further pressure at
   current scale.

**What does NOT pressure at this scale:** Vercel bandwidth (static
assets), Resend email, Sentry volume.

## 5. Owner's 5-minute checklist (turn U into V)

| Check | Where | Why |
|---|---|---|
| Supabase plan tier + pause risk | supabase.com/dashboard → Settings → Subscription | Free tier auto-pauses after 1 week inactivity = platform outage |
| Vercel plan tier | vercel.com → Usage | Bandwidth/build-minute ceilings |
| Actual monthly spend to date | both dashboards → Billing | Replace the ₹0–4,500 estimate with a real number |
| Razorpay account KYC status | razorpay.com dashboard | Subscriptions can't charge until KYC + keys |
| DLT/OTP sender pricing | MSG91/Twilio quotes | Replace the SMS cost estimate |

---

*Cross-references: revenue-model mechanics →
docs/ROADMAP.md; legal treatment of payments →
docs/LEGAL_COMPLIANCE_2026-09.md; technical deep-dive →
docs/ENGINEERING_REFERENCE.md.*
