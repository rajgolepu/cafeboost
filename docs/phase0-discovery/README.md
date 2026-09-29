# Phase 0 discovery — core happy path on the fixed local build (2026-09-29)

Manual, browser-driven verification of the customer → owner order happy path
against the local stack, run after the audit fixes in `abf3097` landed. This is
the sweep the recovery report's "Not verified: customer flows" note called for,
restricted to what a local stack can actually prove (no Razorpay, no production
credentials).

## Environment

- Local Supabase (docker, :54321) with the 13 v2 migrations + audit fixes
  applied; seeded demo tenant Brew & Bite (`demo@cafeboost.test`).
- Vite dev server `npm run dev:local` on :8080 (no CSP header — the
  production-shaped :4183 preview would block local Supabase by design).
- One browser profile, customer and owner personas.

## What was exercised (screenshots in `screenshots/`)

| # | Step | Evidence |
|---|------|----------|
| 1 | Customer landing renders, no owner controls on the surface | `01-customer-landing-desktop.png` |
| 2 | Order placed: #BCDE13, Iced Latte ₹220 + Cappuccino ₹180 → ₹420, stepper PLACED, Cancel available, payment PENDING (pay at counter) | `02-customer-order-placed.png` |
| 3 | Owner dashboard sees the order: Orders 1 (1 pending), Revenue ₹0 — correct, the order is still unpaid; free-trial banner intact | `03-owner-dashboard.png` |
| 4 | Order advanced PLACED → ACCEPTED → PREPARING → READY **live** on the customer's Orders page without a reload; Cancel correctly removed once the order was in flight | `04-customer-order-ready-realtime.png` |

## Findings

**Realtime works.** The customer page tracked the full status progression with
no manual refresh, which is the Supabase Realtime path the isolation fixes
touched most.

**The "PENDING" badge next to a READY stepper is correct, not a defect.** It
looked like a stale status badge; it is not one. The badge renders
*payment* status (`o.payment_status.toUpperCase()`, with UNPAID reserved for
cancelled-unpaid orders — `src/pages/app/Orders.tsx:414`), while the stepper
renders the order lifecycle. A pay-at-counter order is legitimately
`payment_status = pending` until the cafe marks it paid. DB final state for
#BCDE13 (`bcde13d1-…`): `status = completed`, `payment_status = paid`,
`payment_method = cash` — the order was driven all the way through, and the
₹420 arithmetic matches the line items (400 + tax).

**Owner counters are consistent.** Revenue ₹0 / Avg ticket ₹0 with "1 pending"
is the correct reading for an unpaid (pay-at-counter) order in the 7-day window
— revenue counts *paid* orders only.

## Gates at time of run (23:38–23:41, after `abf3097`)

| Gate | Result |
|------|--------|
| Unit (vitest) | 320/320 |
| Lint | 0 errors (23 pre-existing warnings) |
| Typecheck | ratchet 75 = 75 baseline, no new errors |
| Build | clean |

## Not covered here

KDS pairing on real hardware, live Razorpay checkout and webhook delivery,
bookings/loyalty/admin flows, push notifications, Safari/iOS. Production still
runs `8db8a28`; `abf3097` is local-only until deployed.
