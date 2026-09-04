# CafeBoost — Fresh-Database E2E Audit (2026-09-04)

> Method: `supabase db reset` (all 68 migrations applied to an empty DB),
> then every core flow driven through the live browser with brand-new
> accounts — no pre-seeded data, no carry-over state. Each finding was
> either fixed on the spot (with verification) or is logged below for a
> decision. Companion docs: PRODUCT_MAP.md, LAUNCH_READINESS.md (B1–B8).

## Flows verified end-to-end (all ✓)

1. **Owner onboarding** — signup → 2-step cafe creation (Brew & Bite,
   Mumbai) → dashboard with trial banner + 4-step setup checklist →
   3 menu items → Go live. B1 verified again live: new cafe has T1–T4
   seeded, "Review your tables" step present.
2. **Customer ordering** — cafe public page → Order now → signup with
   returnTo honored → menu with category filters → Cappuccino ×2 (₹360)
   → Pay Cash at Counter → order #479ABA placed with tracking timeline.
3. **KDS (B5 live proof)** — pairing code from Settings → tablet paired →
   placed order visible under "New tickets" with UNPAID badge → Accept →
   Start prep → Ready for runner, all from the tablet with no login.
4. **Owner order completion** — Live Board shows COLLECT CASH → Collect
   ₹360 Cash → Complete. DB ripple-check: order paid/completed, 36
   loyalty points auto-credited, exactly 1 customer_visit for the session
   (B4 live), loyalty_transactions row written.
5. **Staff** — invite link generated (max-uses 1) → runner account created
   via invite → runner queue → clock-in (shift row created, breaks 0m).
6. **Booking** — booker page renders 4/4 tables with BEST FIT + HOT
   badges; today's past slots now disabled (B10 fix, verified at 23:40
   IST where every slot of the day had passed — correct behavior).
   Slot-availability RPC verified directly (4 tables/slot).
7. **Landing as anonymous visitor** — live stats correct (1 live cafe,
   2 orders, 1 city), featured cafe from DB, no stale state.

## Findings (fixed this session)

- **B9 · Stale KDS token rendered a broken board.** After a DB wipe (or
  remote unpair), the tablet kept a dead token in localStorage and showed
  an empty cafe name + phantom "No orders" columns forever. Fixed: the
  board query error now clears the token, shows "This display is no
  longer paired. Pair it again." and returns to the pairing screen.
  Verified live on the actual stale token.
- **B10 · Past time slots were selectable for today.** At 23:40 IST,
  08:00 could be picked and submitted, then rejected server-side with
  "Pick a future time" — the only feedback AFTER filling the whole form.
  Fixed: slots within the server's 30-min lead time are disabled
  upfront (same affordance as full slots: line-through, not-allowed,
  tooltip), auto-select never lands on a past slot, and submit stays
  disabled until a valid time is chosen. Verified live.
- **B11 · /app/book dead-ended without a cafe.** Navigating to Book
  without an active cafe rendered an empty shell (header + bottom nav
  only). Menu/Cart/Favorites/Home already used the NoCafeSelected
  picker; Book rendered `null`. Fixed: Book now shows the same
  cafe-picker card. Verified live (picked Brew & Bite from it).
- **Landing mockup said "Popular at Aurora"** — hardcoded demo cafe name
  while the real featured cafe was Brew & Bite. Fixed: the iPhone
  mockup label now uses the first live cafe ("Popular at Brew & Bite"),
  falling back to "your cafe" when the platform is empty.

## Findings (logged, not fixed — need a decision)

- **L1 · Empty-dashboard wall.** A brand-new owner sees 7+ analytics
  sections all saying "No … yet" before their first order. Not wrong,
  but overwhelming. Suggest collapsing empty chart sections into a
  single "Your analytics start with your first order" card until data
  exists.
- **L2 · Booking form silently requires opening_hours.** If the owner
  never sets opening hours, get_available_slots returns no slots and
  the customer just sees every time disabled — no explanation, and the
  checklist doesn't include opening hours. Suggest: (a) add opening
  hours to the go-live checklist, or (b) default new cafes to a sane
  9:00–21:00 every-day schedule.
- **L3 · Date field is a raw YYYY-MM-DD text input** on the booking form
  (native date picker in most browsers, but no min-date guard typed
  manually). Low priority; native `min` attribute would help.
- **L4 · db.test.ts + supabase-js under vitest/jsdom** still fails its
  connectivity probe with `Expected signal ("AbortSignal {}") to be an
  instance of AbortSignal` and skips (never a false green — it skips
  loudly). Known Node/jsdom quirk; the pg-based suites carry the real
  DB coverage. Fix eventually by injecting a proper AbortSignal polyfill
  in the test setup.
- **L5 · Delete-cascade orphan check on auth.users**: the audit inserts
  test users directly into auth.users; production Supabase forbids that
  (service role only). Harmless locally; if we ever port the suite to
  run against staging, swap to admin-API user creation.

## Self-sufficiency fixes to the audit suite itself

- The audit previously relied on leftover cafes ("Raj Resto"/"Aurora
  Coffee") from older sessions for its cross-tenant checks — on the
  wiped DB those tests failed. It now creates its own second onboarded
  tenant (owner + cafe + menu item) in beforeAll and cleans it up, so
  `supabase db reset && npm test` is green from nothing. Also fixed a
  `$2`-with-one-parameter bug in that setup insert that silently
  skipped the whole suite.

## Reproduce

```bash
npx supabase db reset --local   # wipes + reapplies all 68 migrations
npm run dev                      # :8080
npm run test                     # 59/59 incl. all integration suites
```

## Gates at commit time

typecheck ✓ · lint 0 errors (16 warnings, pre-existing) · 59/59 tests ✓
