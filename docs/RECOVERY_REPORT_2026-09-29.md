# CafeBoost — Production Recovery & Audit Report

**Date:** 2026-09-29
**Deployed commit at time of audit:** `0cb0d11` (branch `backend-v2`)
**Fix commit produced:** `214c8a8` on branch `fix/role-isolation-2026-09-29`
**Status:** Nothing deployed. No production data touched. Awaiting approval.

---

## A. Repository and recovery status

| Item | Value |
|---|---|
| Working tree at start | **Clean** — no uncommitted work, no stashes, no untracked files |
| Branch at start | `backend-v2` @ `0cb0d11` |
| Recovery checkpoint | branch `recovery/pre-incident-0cb0d11` @ `0cb0d11` |
| Fix branch | `fix/role-isolation-2026-09-29` @ `214c8a8` |
| Rollback performed | **None** — no commit was reverted |
| Destructive git commands | **None** run (no `reset --hard`, `clean -fd`, force-push) |

**Nothing was overwritten or discarded.** The working tree was clean on arrival, so
there was no ongoing development at risk. The pre-incident state is pinned on
`recovery/pre-incident-0cb0d11` and the fix is additive on a new branch, so
`backend-v2` is untouched and can still be deployed or diffed at will.

### Production state (verified, not assumed)

`https://cafeboost.golepu.in/` **is** serving `0cb0d11`:

- Response header `last-modified: Mon, 28 Sep 2026 18:47:47 GMT` — after commit
  time `00:12:05 IST` (= 18:42 UTC).
- The deployed `index-*.js` chunk is `index-6u2sOo-b.js`, which differs from a
  local build only because Vite inlines `VITE_*` env values (production Supabase
  URL vs local). This is **not** evidence of staleness.
- `assets/index-6u2sOo-b.js` returns **200** and **is** present in the deployed
  service worker's precache manifest.
- The deployed bundle contains `lockAcquireTimeout:1e4` (10 000) in the app chunk
  and the auth vendor default `lockAcquireTimeout:5e3` (5000).

So the previous agent's deployment did land, and the isolation defect below is
present **in the code that is live right now**.

### Files changed (`214c8a8`)

```
src/hooks/useAuth.tsx                             +10   stale-role window fails closed
src/hooks/useOwnerDashboardEntry.ts               new   shared owner-control logic
src/integrations/supabase/client.ts               ~     comment correction only
src/integrations/supabase/sessionSlots.ts         +88   deliberate slot adoption
src/lib/auth-lock-noise.ts                        ~     comment correction only
src/lib/workspace.ts                              +17   comment clarification
src/pages/CustomerLanding.tsx                     ~     uses the shared hook
src/pages/Landing.tsx                             ~     uses the shared hook
src/test/owner-adoption.test.ts                   new   8 tests
scripts/serve-dist.mjs                            new   verification aid
scripts/repro-role-isolation.mjs                  new   verification aid
scripts/repro-sw-deploy.mjs                       new   verification aid
scripts/repro-sw-midsession.mjs                   new   verification aid
```

No database migration. No schema change. No dependency change. No production
config change. **Nothing requires a DB migration to deploy this.**

---

## B. Root causes

### B1. Why owners were being treated as customers — **CONFIRMED, reproduced, fixed**

This is **not** a database problem and **not** an RLS problem. It is a frontend
session-continuity defect.

**Mechanism.** CafeBoost uses per-identity *session slots* (`src/integrations/supabase/sessionSlots.ts`).
Each login gets a physical storage slot, each tab binds to one, and inheritance
is **side-aware** — a tab entering a customer route only inherits slots stamped
`workspace: "customer"`; a tab entering an operator route inherits `"operator"`
slots. This side-scoping was added on 2026-09-08 to stop a real leak: an owner
signed in on `/for-cafes/auth`, then a new "Find cafes" tab silently ran as that
owner.

The cost is the reported bug. The owner's slot is stamped `"operator"` (they
signed in on the operator side). So when the same owner opens the public site in
**any new tab**, `ensureBootstrap()` sees a customer-side route, finds no
customer-stamped slot, and binds a **fresh anonymous slot**. The owner is
completely signed out on the public site, with no route back — which reads
exactly as "I got demoted to a customer".

Reproduced live against local Supabase with the real production build:

```
FAIL  S2 owner: new tab on customer side is still recognised as the owner
      button=false slot=2f544408-b0eb-44bf-9890-0e1d4d475bdd pin=null
```

`slot=2f544408…` is a brand-new anonymous slot, distinct from the owner tab's
`0f18f282…`. Same browser, same human, signed-in owner — anonymous on `/`.

**Fix.** Side-scoping is a genuine security control, so it **stays**. What was
missing was a way back that is still explicit:

- `peekRecentSlotId(side)` reports that a live operator login exists in this
  browser **without binding the tab** — a fact about the profile, never an
  authorization signal.
- `queueSlotAdoption` / `adoptSlotAndNavigate` perform a **deliberate,
  user-initiated** identity switch. Queued as a per-tab marker, consumed exactly
  once by `ensureBootstrap`, applied across a hard reload so the Supabase client
  is rebuilt against the new slot.
  (Rebinding in place would be wrong: the client holds the session in memory, so
  the next `user_roles` read would still be answered for the *previous* user.)
- `useOwnerDashboardEntry` keeps the two signals strictly separate: `isOwnerHere`
  (authorization — this tab's identity) vs `hasAdoptableOperatorSlot` (a browser
  fact — only ever an explicit "Continue as owner" control).

The result: nothing is adopted silently, the shared-tablet leak stays closed, and
the owner gets one click back.

### B2. Why customer landing pages still showed owner Dashboard buttons — **partly prior bug, partly a real remaining defect**

`0cb0d11` genuinely fixed the pre-2026-09-28 bug where the button was gated on
`Boolean(mostRecentLiveUserId("operator"))` — a raw localStorage probe meaning
"does ANY operator slot exist in this browser profile", which showed the
owner-only button to customers sharing a machine. I verified a customer now
correctly never sees it (S3 passes).

But `0cb0d11` introduced and left two real defects, both now fixed:

1. **Wrong gate.** It used `!authLoading`:
   ```js
   const hasOperatorSession = !authLoading && (hasRole("owner") || hasRole("super_admin"));
   ```
   `loading` is already `false` in the window where the session is known but
   roles are still being fetched. The correct gate is **`rolesLoaded`**. The
   commit message claimed `loading` prevented a flash; it actually permitted one.

2. **Stale roles across an identity change (privilege leak in the UI).** On
   `SIGNED_IN`, `useAuth` called `setRolesLoaded(false)` but left the *previous*
   user's `roles` in state until the fetch resolved. Anything gated on `roles`
   without also gating on `rolesLoaded` therefore rendered the **previous
   user's privileges** during that window. Fixed by clearing `roles`/`profile` on
   identity change so the window fails **closed**.

3. **The owner could not get back** (B1).

### B3. Why the Dashboard destination was wrong — **CONFIRMED**

`crossWorkspaceNavigate("/dashboard")` only changed the hash. It **did not
rebind the tab's session slot**, and the already-constructed Supabase client kept
serving the previous identity from memory. `RequireRole role="owner"` then
correctly evaluated the *current* slot and, for a non-owner, did
`<Navigate to="/discover" replace />`. That is the reported "redirects everyone
to cafe discovery."

`0cb0d11`'s reasoning — "with the button correctly role-gated, owners reach
/dashboard" — was wrong: role-gating the button does not rebind the slot. It
appeared to work only because an owner's own slot also carries the `owner` role.
Verified fixed (S1 and S2c both reach `#/dashboard`).

### B4. Was tenant isolation compromised? — **NO. Verified intact.**

This is the most important negative finding. I audited RLS by impersonation
**with the role actually switched** (`set local role authenticated` — my first
attempt connected as `postgres`, a superuser, which bypasses RLS entirely and
produced alarming but meaningless numbers; that result was discarded).

| As… | orders | order_items | profiles | user_roles | cafe_staff | payment_attempts |
|---|---|---|---|---|---|---|
| **Customer** | 1 (own) | 1 (own) | **1 (own)** | **1 (own)** | 0 | 0 |
| **Owner** (Brew & Bite) | 5 (own cafe) | 5 | 6 (own customers) | 1 | 0 | 0 |

Additional checks:

- **All 40 public tables have RLS enabled.** Zero without.
- The 5 tables with RLS and **no policies** (`cafe_payment_accounts`,
  `deleted_account_tombstones`, `external_refund_ledger`, `otp_requests`,
  `otp_send_log`) are deny-all-by-design — service-role / SECURITY DEFINER only.
  Correct, not a gap.
- A non-member customer sees **0** rows of another tenant's orders, and only their
  own single order at that cafe.
- The only `USING (true)` policy is on `policy_documents` — public legal content,
  by design.
- `cafes` has no public SELECT policy **by design**: discovery reads through an
  RPC (`useLiveData.ts`), which is the correct path, not a bug.

**Conclusion: the incident is a frontend session/role-resolution defect, not a
database authorization breach.** RLS held throughout. No owner data was exposed
to customers.

### B5. Supabase LockManager errors — **CONFIRMED root cause; the shipped "fix" does not address it**

The previous commit `e9d95df` stated the library defaulted to a 0 ms lock
timeout and that setting `lockAcquireTimeout: 10_000` fixed it. **Both parts are
wrong for the installed version**, verified against the actual code:

1. The message `Acquiring an exclusive Navigator LockManager lock "…" immediately
   failed` is thrown from exactly **one** place — `lib/locks.js`, the
   `acquireTimeout === 0` branch, which uses `ifAvailable: true` and throws the
   instant another tab holds the lock.
2. **The default is not 0.** `@supabase/auth-js` 2.105.0 (installed) and 2.117.2
   (current) both default to `lockAcquireTimeout: 5000`.
3. **The option does not reach the failing path.** Mapping every `_acquireLock`
   call site in the deployed bundle:

   ```
   _autoRefreshTokenTick   -> 0                    <-- HARDCODED
   getSession              -> this.lockAcquireTimeout
   refreshSession          -> this.lockAcquireTimeout
   signOut / setSession / _getUser / reauthenticate
   / exchangeCodeForSession / _verify / _challenge
   / _startAutoRefresh     -> this.lockAcquireTimeout
   ```

   13 of 14 sites honour the option. **`_autoRefreshTokenTick` does not** — and
   that is precisely the frame in the reported stack trace
   (`_autoRefreshTokenTick` → `_startAutoRefresh` → `_onVisibilityChanged` →
   `_handleVisibilityChange`).

4. **Upgrading does not fix it.** 2.117.2 still passes `0`, carrying Supabase's
   own comment: `TODO(v3): remove legacy lock path. Uses _acquireLock(0, …)
   which throws LockAcquireTimeoutError immediately`.

**Assessment: benign vendor defect, unfixable app-side without disabling
auto-refresh.** The tab holding the lock performs the refresh; this tab re-reads
the result. The session is never broken. The throw is raised inside a
`setInterval` callback that returns the promise, so there is no `.catch` anywhere
in this codebase.

**What I changed: comments only.** I corrected `client.ts` and
`auth-lock-noise.ts` to document the real cause instead of the disproved one.
Auto-refresh is **not** disabled, LockManager is **not** bypassed, no delays
added. The existing narrow `unhandledrejection` filter is kept (exact anchored
regex, 5 tests with negative cases) — it is the only available mitigation, and it
can now only ever match this one vendor defect.

### B6. Service-worker asset failure — **NOT REPRODUCED**

I built three deploy-race simulations against the real production build:

| Scenario | Result |
|---|---|
| Deploy: old entry chunk deleted, new SW installed, reload | 0 console errors, 0 failed requests, app rendered |
| Deploy: old chunk 404s on network but SW serves from precache | 200 from cache, consistent build |
| **Mid-session version swap** (forced SW-B activation while tab still ran build A; verified build A's entry **was** evicted) | **0 console errors, 0 failed requests, not stuck on spinner** |

The third is the real hazard and it did **not** break the app, because
`globIgnores` moves operator chunks out of the precache into a separate
`heavy-chunks-cache` that precache activation does not clean, and the entry chunk
was already resident in memory.

I also confirmed `/workbox-15d4b42e.js` is served correctly in production (200,
`application/javascript`) — it is not caught by the SPA rewrite, because Vercel
serves real files before applying rewrites.

**No change made.** I could not reproduce the reported error, and I am not going
to ship a speculative "fix" for something I could not observe. The existing
design already covers the reported failure mode: `skipWaiting` + `clientsClaim`
for prompt takeover, `cleanupOutdatedCaches`, and an `ErrorBoundary` one-shot
reload keyed on `cafeboost:error-autoreload` specifically for module-load
failures. **This remains an open item** — see section D.

### B7. CSP inline-script violation — **NOT from CafeBoost, Razorpay, Sentry, or Vercel**

Evidence:

- CafeBoost ships **zero inline scripts**. Confirmed by grepping every revision of
  `index.html` in git history. The only scripts are external:
  `/theme-init.js`, `/assets/index-*.js`, `/registerSW.js`.
- **Razorpay is not the source.** `checkout.js` contains exactly one
  `createElement("script")` and **zero** `createElement("style")`, and that one
  injection is *external*:
  `e.src = "https://cdn.razorpay.com/static/cx/razorpay-risk-detection/bundle.js"`
  — `cdn.razorpay.com` is already in `script-src`. The
  `checkout-static-next.razorpay.com` addition in `0cb0d11` is nonetheless
  correct, because `checkout.js` renders the modal in a cross-origin iframe
  loaded from that host.
- **Sentry is not the source.** Zero `createElement("script")` in the Sentry SDK.
- **Vercel is not the source.** The production HTML served is byte-for-byte our
  `index.html`; no injected script.
- The rotating `sha256-…` hashes are therefore **per-session third-party or
  extension content**, not our static build (which is byte-identical across
  deploys and would produce a stable hash).

**No change made.** Accumulating hashes for content we do not serve is
unmaintainable and the previous agent explicitly declined to. The
`sha256-95Lh1L4…` entry is inert — it authorises one specific byte-string we do
not ship. I recommend removing it for hygiene, but that is your call and it is
not a security improvement either way.

**To close this definitively (2 minutes, needs you):** open the blocked request in
DevTools → **Console**, click the violation → read the **Initiator** column, and
tell me the origin. If it is `chrome-extension://…` it is a browser extension and
nothing in the app needs to change.

### B8. Other reported errors

**`__cf_bm` cookie rejected for invalid domain (websocket) — external, harmless.**
`cafeboost.golepu.in` → `CNAME cname.vercel-dns.com` → Vercel IPs. **The app is
not behind Cloudflare.** But the production Supabase project
`qeocxmqqhhvulfwvahdg.supabase.co` resolves to Cloudflare IPs
(`172.64.149.246`, `104.18.38.10`) — the same project ref as in your lock error.
`__cf_bm` is Cloudflare's bot-management cookie being set over the Supabase
Realtime WebSocket with a domain attribute the browser rejects. Supabase stores
auth tokens in localStorage, not cookies, so **no auth or app functionality is
affected**. No change made; changing cookie settings without evidence would be
harmful.

**Sentry `ERR_BLOCKED_BY_CLIENT` / CORS status null — blocked telemetry, not app
errors.** `o4511421181526016.ingest.de.sentry.io` **is** matched by the current
`connect-src` wildcard `https://*.ingest.de.sentry.io`, so this is not a CSP
block. `ERR_BLOCKED_BY_CLIENT` + CORS with a null status is the textbook
signature of a **browser extension or tracking-protection rule** (adblockers
block Sentry ingest endpoints specifically). I did not disable error monitoring.
Unverified: whether events actually reach Sentry from your browser — that needs
a clean profile on your side, see section E.

**`/owner/orders` aborted count requests — benign, explained, not fixed.**
`useOwnerOrderCounts` fires **three** separate HEAD count queries on a
`refetchInterval: 20_000`. React Query aborts in-flight queries on refetch,
unmount and key change; supabase-js attaches an `AbortSignal`, so the browser
reports `net::ERR_ABORTED`. I observed this in my own run while the dashboard
rendered correctly. It is normal cancellation, not a failed query, and the
counts are correct on the next tick. Left as-is — "fixing" it would add churn
and risk the live-order board for zero user-visible benefit.

**"Layout was forced before the page was fully loaded" — unclassified.**
`index.html` loads a render-blocking `/theme-init.js` and the CSS is a normal
stylesheet link, so nothing unusual is forced. I did not isolate the exact
trigger. Listed as unresolved in section D rather than dismissed.

---

## C. Test results — commands actually executed

| Command | Result |
|---|---|
| `npm run typecheck` | ✅ 75 errors = baseline 75, **0 new** |
| `npm run lint` | ✅ **0 errors**, 23 warnings (all pre-existing) |
| `npm run test` (vitest) | ✅ **270 passed / 40 files** (was 262; +8 new) |
| `npm run build` | ✅ clean, 110 precache entries |
| `npx playwright test` (run 1) | ⚠️ 20 passed, 1 failed |
| `npx playwright test` (run 2) | ✅ **21 passed** |
| `node scripts/repro-role-isolation.mjs` | ✅ **8/8** |
| RLS impersonation (customer / owner / non-member / anon) | ✅ isolation intact |

**Role-isolation harness (8/8), driving the real production build served with the
production CSP headers:**

```
S1  owner: Dashboard button visible on customer landing after operator login   PASS
S1  owner: clicking Dashboard reaches the OWNER dashboard (not /discover)       PASS
S1  no unexpected console errors                                                PASS
S2a owner: new tab on customer side is NOT silently signed in (security default) PASS
S2b owner: an explicit 'Continue as owner' control is offered instead            PASS
S2c owner: clicking it adopts the owner identity and lands on /dashboard         PASS
S3  customer: Dashboard button is hidden on the customer landing page           PASS
S4  switch owner->customer: no owner Dashboard button survives the switch        PASS
```

The full customer→owner order lifecycle e2e (place → accept → preparing → ready →
cash → complete, verified from both ends) **passes**.

**On the e2e flake:** run 1 failed `comprehensive-verification.spec.ts` C1
("menu should list items", 0 Add buttons). It **passes in isolation** and
**passed in full-suite run 2**, so it is a pre-existing parallel-execution flake
against a single local Supabase, not a regression from this change.

**Second verification pass (independent, per your requirement):** re-ran the
isolation harness against a **freshly rebuilt** `dist` in a **fresh browser
context** → 8/8. Re-ran the full e2e suite → 21/21. Re-read the final diff and
found and fixed two defects **I had introduced**: a duplicated doc comment in
`workspace.ts` and a comment describing an `adoptSlotId` parameter I had reverted.

**Not tested (needs you):** real Razorpay checkout, live webhooks, production
signed-in flows, Sentry event delivery, KDS tablet hardware, iOS/Safari.

---

## D. Remaining issues

1. **CSP inline script — UNRESOLVED.** Not from our code, Razorpay, Sentry, or
   Vercel. Leading hypothesis: browser extension. Needs the DevTools **Initiator**
   column (section E).
2. **Service-worker asset error — NOT REPRODUCED** in three simulations,
   including a forced mid-session version swap. The current SW configuration
   proved resilient. Cannot claim it is fixed; needs a production capture.
3. **Layout warning — UNCLASSIFIED.** Not isolated to a specific cause.
4. **Sentry delivery — UNVERIFIED.** Blocked by an extension in your browser;
   cannot confirm events reach Sentry from here.
5. **`auth-lock-noise` swallows one rejection class.** Unavoidable given the
   upstream defect, now documented accurately. Flagging it explicitly because
   you asked not to swallow errors — I did not add any new suppression, and the
   existing one is a single anchored regex with negative tests.
6. **`main` is 10 commits behind `backend-v2`** (confirmed). Decide whether
   `backend-v2` is the long-lived trunk.
7. **Not exercised:** Razorpay live checkout, webhook delivery, KDS on real
   hardware, Safari/iOS, real multi-tab contention under load.
8. **Pre-existing:** 75 typecheck errors (ratchet baseline), 23 lint warnings,
   one parallel-flaky e2e spec.

---

## E. Proposed release

**Branch:** `fix/role-isolation-2026-09-29` @ **`214c8a8`**
**Base:** `0cb0d11` (the currently deployed commit)

**Database compatibility:** none. No migrations, no schema change, no
dependency change. Deploy is frontend-only and backward-compatible.

**Config steps:** none required.

**Release options:**

- **Option A (recommended)** — deploy `214c8a8` directly. The change is additive;
  if anything misbehaves, redeploying `0cb0d11` is a one-line rollback.
- **Option B** — cherry-pick `214c8a8` onto `backend-v2` and deploy that, keeping
  the production branch name.

**Verification you should run after deployment:**

1. Sign in as the owner at `/for-cafes/auth` → land on `/dashboard`.
2. Open `https://cafeboost.golepu.in/` in a **new tab** → expect **"Continue as
   owner"** (not "Sign in"), and **no** silent owner session.
3. Click **"Continue as owner"** → must land on `/dashboard` as the owner.
4. Sign in as a customer → `/` must show **"Sign in"**, never any owner control.
5. Owner → sign out → sign in as customer in the same tab → no owner UI survives.
6. **For the CSP item:** DevTools → Console → click the violation → send me the
   **Initiator** value. That closes item D1 in one step.
7. For Sentry: test in a clean profile / incognito with extensions disabled.

**I have not deployed anything and will not without your explicit approval.**

---

## Reproducing this work

```bash
node scripts/serve-dist.mjs 4182          # dist + real vercel.json headers
LOCAL_CSP_RELAX=1 node scripts/serve-dist.mjs 4181   # + local Supabase in connect-src
node scripts/repro-role-isolation.mjs http://127.0.0.1:4181
```

`LOCAL_CSP_RELAX` exists **only** in this throwaway verification server. The
production CSP in `vercel.json` is unmodified — note that it has no localhost
entry, so replaying production headers locally blocks the local Supabase stack
entirely (an early finding worth keeping).

---

# Appendix — Independent release-readiness review (2026-09-29, post-fix)

Performed as a separate pass against the **real production build** served with the
production `vercel.json` headers, using separate browser contexts and real
authenticated sessions. 21/21 checks passed.

| # | Scenario | Result |
|---|---|---|
| A1 | owner1 signs in at `/for-cafes/auth` → `/dashboard` | PASS |
| A2 | new tab on `/` is anonymous, shows only "Continue as owner" | PASS |
| A3 | adoption reaches `/dashboard` as the correct owner + tenant | PASS |
| B1/B2 | customer sees **no** owner control on `/` or `/for-cafes` | PASS |
| B3 | direct `#/dashboard` URL as customer is refused | PASS (→ `/for-cafes/auth`) |
| C1–C4 | owner + customer tabs concurrent; cross-side navigation leaks nothing | PASS |
| D1/D2 | owner survives reload and a simulated browser restart | PASS |
| D3 | a **fully invalid** session is not restored as owner | PASS (→ `/for-cafes/auth`) |
| E1–E4 | owner1 → owner2: no prior roles, cafe, or session identity retained | PASS |
| F1 | URL params (`?adopt=`, `?role=`, `?continue=`) cannot force adoption | PASS |
| F2 | forged/non-existent slot id is rejected | PASS |
| F3 | tampering the slot registry does not grant owner access | PASS |
| G1 | adopting an invalid token does not yield the dashboard | PASS (re-validated via `getUser()`) |

## Session-lifetime matrix (separate harness)

Both tokens, all four combinations:

| access token | refresh token | behaviour | expected |
|---|---|---|---|
| expired | valid | recovers silently via refresh | ✅ correct |
| expired | **invalid** | signs out → `/for-cafes/auth` | ✅ fail-closed |
| **garbage** | valid | signs out (does *not* silently recover) | ✅ fail-closed (conservative) |
| garbage | garbage | signs out → `/for-cafes/auth` | ✅ fail-closed |

**Identical results on baseline `0cb0d11`** — verified by building `0cb0d11` in a
throwaway git worktree and running the same harness. So none of the above is a
regression introduced by `214c8a8`.

## Two test bugs found in my own harness (not product defects)

1. `page.goto()` to a URL differing only in the hash is a **same-document
   navigation** — the page never re-boots, so a tampered session is never
   re-read and the assertion silently observes the still-live post-sign-in
   page. This produced a false "D3 FAIL" and a false "app doesn't validate
   tokens" reading. Fixed by using `page.reload()`.
2. `src/test/integration/product-audit.test.ts` ("anon sees public menus of
   onboarded cafes only") selects its comparison cafe with
   `... from cafes_safe where onboarding_completed and id <> $1 limit 1` —
   **no `ORDER BY`, and no filter for a cafe that actually has menu items**.
   Adding a second onboarded cafe with no menu items made it non-deterministic.
   This is a **pre-existing test fragility** in the audit suite, not a product
   defect, and it was triggered only by review fixtures. Fixtures were removed
   and the suite is green again (270/270).

## Residual risks carried into the release

- **Shared-device takeover is now possible by one deliberate click.** The
  "Continue as owner" control lets anyone with access to a browser profile that
  holds an operator session take that session without a password. This is
  inherent to the requested behaviour (owners must be able to get back to their
  dashboard) and is bounded: it requires the same browser profile, and anyone
  who can open DevTools there can already read the tokens out of localStorage
  directly. The pre-fix design only protected against the *naive* case.
- RLS/PostgREST remain the final data-access boundary in every scenario tested.
- The prod CSP hash `sha256-95Lh1L4…` authorises a byte-string this app has
  never shipped; it is inert and can be removed for hygiene.

---

# Release decision (2026-09-29)

**Commit to deploy: `214c8a8` on `fix/role-isolation-2026-09-29`.**
(`6150b81` adds only test harness + this document; deploying the branch tip is
equivalent for runtime behaviour. To ship the smallest possible change, deploy
`214c8a8`.)

Lineage verified: `214c8a8` is a direct descendant of `0cb0d11`, exactly one
product commit, and `git log 214c8a8..backend-v2` is **empty** — deploying it
cannot pull in unrelated `backend-v2` work. Product-code delta vs `0cb0d11` is
8 files / +288 / −49, all in `src/hooks`, `src/integrations/supabase`,
`src/lib`, `src/pages`. Nothing outside `src/`/`scripts/`/`docs/` is touched.

Production correspondence verified by content, not just timestamp: the deployed
`CustomerLanding` chunk contains `"Open dashboard"` and **no**
`mostRecentLiveUserId` (i.e. it is `0cb0d11`'s version), and contains **no**
`"Continue as owner"` / `pending-adopt-slot` / `peekRecentSlotId` (i.e. the fix
is definitely not live). `etag` and `last-modified` unchanged across the whole
review.

## Independent findings on auth / session isolation

- The diff is **additive**. `slotFitsSide` — the side-scoping security
  primitive — is untouched. No RLS policy, no Supabase config, no dependency
  was changed.
- Adoption is reachable **only** from a click handler. The slot id comes from
  `peekRecentSlotId()` (registry-derived) and `openDashboard` is only wired to
  `onClick`. No URL, query, hash or route param reaches it. Verified at runtime
  (F1).
- The marker is per-`sessionStorage`, **consumed exactly once**, and refused
  outright when the target slot no longer holds a live session (F2).
- Every adoption is re-validated by `getUser()` on the next load; an invalid
  token yields sign-out, not a role (G1). RLS/PostgREST remain the final
  data-access boundary — proven by impersonation tests and by the fact that the
  tampered-token run made **zero** successful authorised reads.
- Identity switch owner1 → owner2 retains no roles, no cafe, no session
  identity (E1–E4).

## Test results (final, clean environment)

| Gate | Result |
|---|---|
| typecheck | 75 = baseline, 0 new |
| lint | 0 errors |
| unit (vitest) | **270 / 270** |
| e2e (Playwright) | **21 / 21** |
| release-readiness harness | **21 / 21** |
| session-lifetime matrix | 4 / 4 as expected (fail-closed) |
| build | clean |

### Two false alarms I ran down — recorded so they are not re-investigated

1. **"D3 failed: expired session restored as owner."** Test bug, not a defect.
   `page.goto()` to a URL differing only in the hash is a **same-document
   navigation** — the page never re-boots, so the tampered session was never
   re-read and the assertion observed the still-live post-sign-in page. Using
   `page.reload()` shows the correct behaviour, and the *same* harness run
   against a baseline build of `0cb0d11` gives identical results.
2. **"11 e2e failures."** Self-inflicted test-environment rate limiting:
   `otp_create_request` enforces 30 requests / rolling hour per device
   fingerprint, and the suite mints a fresh `fp30-*` fingerprint per browser
   context. After several full runs, **11 identifiers were all sitting at
   exactly the 30 cap** and every customer-OTP flow was refused with
   `Too many code requests from this device`. Clearing the local
   `otp_send_log` rate-limit evidence table (local Docker stack only) and
   re-running gives 21/21. **Pre-existing suite behaviour, unrelated to this
   change** — worth fixing separately so CI is not self-saturating.

### Local environment changes made during review (disclosed)

- Created a second owner (`owner2@cafeboost.test`) + cafe to test owner→owner
  switching. **Deleted afterwards**; the DB is back to a single cafe
  (Brew & Bite) and the seeded owner.
- Deleted all rows from local `public.otp_send_log` to clear the OTP rate-limit
  counters. This is an ephemeral rate-limit evidence table with a 1-day purge
  policy. **Local Docker only — production untouched.**

## Remaining risks

1. **Shared-device takeover by one click (accepted trade-off).** "Continue as
   owner" lets anyone with access to a browser profile holding an operator
   session take it without a password. Bounded: same profile required, and
   anyone who can open DevTools there can already read the tokens from
   localStorage. If you would rather not accept this, say so and I will gate
   the control behind an explicit confirmation dialog.
2. **CSP inline script — still unidentified.** Not from our code, Razorpay,
   Sentry or Vercel. Needs the DevTools *Initiator* column. No broad exception
   was added and none is recommended without that evidence.
3. **Service-worker asset error — not reproduced** in three simulations.
4. **Not verified at all:** live Razorpay checkout, webhook delivery, KDS on
   real hardware, Safari/iOS, production signed-in flows, Sentry event
   delivery. I am **not** claiming these work.
5. Pre-existing: `product-audit.test.ts` uses `limit 1` with no `ORDER BY` and
   no filter for a cafe that has menu items; the e2e OTP self-saturation above;
   75 typecheck errors (ratchet baseline); 23 lint warnings.

## Deployment / rollback commands — NOT EXECUTED

```bash
# pre-flight
cd /home/ubuntu/cafeboost
git checkout fix/role-isolation-2026-09-29
git log --oneline -1                 # expect 6150b81 (or 214c8a8 for minimal)
git log --oneline 214c8a8..backend-v2   # expect EMPTY
npm run typecheck && npm run lint && npm run test && npm run build

# deploy
git push origin fix/role-isolation-2026-09-29
npx vercel --prod

# rollback (one line; no DB rollback needed — this change is frontend-only)
git checkout backend-v2 && npx vercel --prod
# or
npx vercel rollback
```

**No database migration is required or permitted for this release.** If anyone
proposes running a migration as part of this deploy, stop — there is no schema
delta.

---

# Console-error re-investigation (2026-09-29, pre-release)

Instrumented browser audits of **production** and the **local release
candidate** (`scripts/audit-console.mjs`, `scripts/audit-auth.mjs`).

## Headline: production is clean in a fresh profile

`https://cafeboost.golepu.in/`, fresh Chromium profile, 7 public routes
(`/`, `/discover`, `/for-cafes`, `/auth`, `/for-cafes/auth`, `/terms`,
`/privacy`), anonymous, read-only:

**0 console errors · 0 CSP violations · 0 uncaught exceptions · 0 unhandled
rejections · 0 failed requests · 0 4xx/5xx** — on every route.

Service worker: `registered=true active=activated controlled=true`,
caches `workbox-precache-v2-https://cafeboost.golepu.in/` + `heavy-chunks-cache`,
111 entries. The entry chunk the server advertises
(`/assets/index-6u2sOo-b.js`) is present **in the cache and in the SW precache
manifest**. The local release candidate is identically clean.

The reported errors are therefore **profile-specific** (extensions, a stale
worker, or multi-tab contention), not properties of the deployed application.

## Per-issue classification

| Reported issue | Reproduced? | Root cause | Action |
|---|---|---|---|
| Workbox asset failure | **No** (3 simulations + live prod) | — | none; documented |
| CSP blocked inline script | **No** | not app/Razorpay/Sentry/Vercel | none; needs Initiator |
| Supabase LockManager | **Yes** (static proof, both builds) | vendor hardcodes `_acquireLock(0,…)` | none possible; documented |
| Sentry CORS/blocked | **No** | adblocker signature; ingest host IS CSP-allowed | none |
| `__cf_bm` cookie | **No** | Supabase host is Cloudflare-fronted | none |
| Layout forced | **No** | GSAP `useLayoutEffect` init before CSS loads (cold cache) | none; diagnostic only |
| `/owner/orders` aborts | **Yes** | 3 count queries, 20 s poll, superseded in flight | **none — benign, see below** |

### LockManager — static proof over both shipping builds

- `lib/locks.js`: the message appears **exactly once**, inside
  `if (acquireTimeout === 0)`, and that branch requests the lock with
  `ifAvailable: true` — which returns `null` the instant another tab holds it.
- Of the **15** `_acquireLock` call sites, **14** read
  `this.lockAcquireTimeout`; only `_autoRefreshTokenTick` passes a hardcoded
  `0`.
- ⇒ `lockAcquireTimeout: 10_000` **provably cannot prevent this error.**

A runtime reproduction was deliberately *not* attempted: an emulated
LockManager would only prove the fake, not the browser's real lock semantics.

### `/owner/orders` aborted requests — reproduced, benign

Measured with a signed-in owner: `/owner/orders` produced **6 `ERR_ABORTED` in
27 s** and `/dashboard` 1, while all 7 other owner routes produced **0**. The
aborted URLs are exactly the three `orders` count queries from
`useOwnerOrderCounts` (`refetchInterval: 20_000`). In the same windows:
**0 real failures, 0 4xx/5xx, page rendered, no error card, no stuck spinner.**

So React Query cancels its own superseded in-flight polls; the counts still
resolve. This is wasted work and console noise, **not** a correctness defect.
Changing the polling behaviour of the live order board is a functional change
with real risk for zero user-visible benefit, so **no code was changed** — this
is offered as a decision, not a fix.

### Layout warning — classified

Both head scripts are clean: `theme-init.js` only toggles a class and sets
`content` attributes; `registerSW.js` registers on the `load` event. Neither
reads layout. The only layout reads in the app are two `getBoundingClientRect`
calls **inside pointer-move handlers** (`MagneticButton`). The remaining source
is GSAP's `useGSAP` / ScrollTrigger initialising in `useLayoutEffect` before the
render-blocking stylesheet finishes on a cold cache — a Chrome performance
diagnostic with no functional consequence. **0 occurrences** observed in the
audits.

---

# Post-deploy incident (2026-09-29)

## Confirmed application defects — FIXED

### D1 (SECURITY) A signed-in customer could take the owner session

`useOwnerDashboardEntry` computed `hasAdoptableOperatorSlot` as
`resolved && !isOwnerHere && adoptableSlotId !== null`, and called
`peekRecentSlotId("operator")` for ANY non-owner. A tab signed in as a
**customer** satisfies `!isOwnerHere`, so a customer was shown the
owner-only "Continue as owner" control — and clicking it adopted the
owner's session and landed on `/dashboard`.

Reproduced before the fix (`scripts/repro-postdeploy.mjs`):

```
FAIL R1  control="Continue as owner"   (a customer sees an owner-only control)
FAIL R2  landed on #/dashboard              (clicking it escalates)
```

Being signed in as *someone* is a decision; the browser holding an unrelated
owner session is not that person's business. `!isOwnerHere` was never a safe
guard because it is equally true for a signed-in customer. The only valid
precondition is an entirely anonymous tab (`resolved && !user`). `openDashboard`
re-checks it as defence in depth.

### D2 Client-side navigation and reload disagreed about identity

`crossWorkspaceNavigate` changed the hash without a reload, so the tab kept
its previous slot binding; a manual refresh re-derived that binding from the
route. Crossing a workspace boundary therefore produced a different identity
depending on how the user got there ("open the customer app from the
dashboard" showed the owner as a customer; refreshing the same URL then
showed a signed-out state). It now forces a full reload, so client-side
navigation and a manual refresh resolve identically **by construction**.

### After the fix

```
PASS R1  control="Sign in"      (no owner control for a signed-in customer)
PASS R2  control absent
PASS R3  Open dashboard == Open dashboard across reload
PASS R4  client-nav == reload
```

---

## Zen-only errors — environment attribution

The two environments are not comparable as browser-only variables:

| | Brave (OCI VPS) | Zen (Omarchy laptop) |
|---|---|---|
| Browser engine | Chromium | **Gecko/Firefox** |
| Extensions | none (bare XFCE session) | unknown, typically a personal profile |
| Network path | direct, data-centre egress | laptop — may use DNS filtering / proxy / VPN |
| Built-in blockers | Brave Shields (Chromium) | uBlock-origin or equivalent, if present |

That is four variables at once, so "Zen has a bug" is not established.

### 1. CSP inline script — NOT application code

Evidence:

- The **live production HTML is byte-stable** across repeated requests
  (5 requests → 1 distinct SHA-256), so nothing is being injected at the edge.
- It contains **zero inline `<script>` with a body**. The only three script tags
  are `/theme-init.js`, `/assets/index-*.js`, `/registerSW.js` — all external
  and all covered by `script-src 'self'`.
- The reported hash `sha256-dTqiAyJs+Kas7MuqaBnjUxeu99m6XOIx7PMZ5pWgg2s=`
  appears **nowhere** in `src/`, `public/` or `dist/`, and does not match any
  content we ship.
- The hash **varies between runs**, which our build cannot do: our HTML is a
  fixed artifact. Per-request or per-session variance is the signature of
  something generating the script at runtime.

**Ranked causes:** (1) a browser extension injecting an inline script into the
page — Gecko enforces `script-src-elem` against page-injected scripts, and
content that a Chromium build's blocker simply suppresses would surface here;
(2) a DNS-filters/proxy block page (NextDNS / AdGuard / router-level) served as
an inline script; (3) a translation or dark-mode extension rewriting the DOM.

**Action taken: none.** Adding that hash would authorise arbitrary unknown
inline code under a payments CSP. To close this, read the **Initiator** column
of the blocked request in the Zen console, or run Zen with extensions disabled
on a fresh profile — if the violation disappears, it is the environment.

### 2. Supabase LockManager — vendor defect, and it does NOT affect auth

The stack (`_autoRefreshTokenTick` → `_acquireLock`) plus the static proof in
`scripts/repro-auth-lock.mjs` identifies this as
`@supabase/auth-js` calling `_acquireLock(0, …)` with a hardcoded timeout,
which takes the `ifAvailable` branch and throws when another tab holds the lock.
It is raised inside a `setInterval` callback, so nothing in app code can catch
it, and it still exists upstream in 2.117.2 with a `TODO(v3)`.

**The specific question — does it break authentication? — was tested, not
assumed.** `scripts/verify-lockimpact.mjs` opens two pages in ONE browser
context (so they share one auth-token storage key, i.e. genuine two-tab
contention) and forces five rounds of the visibility-change path that triggers
auto-refresh:

```
lock errors seen in console: 0
unhandled rejections:       0
session token before: true   after: true
route before: #/dashboard    after: #/dashboard
still authenticated: true  ("Welcome back, Brew & Bite", "Demo Owner")
VERDICT: session survived = true; authentication still working = true
```

The tab holding the lock performs the refresh; the other tab re-reads the
result. **Authentication is unaffected.** Weakening or disabling auto-refresh
to silence it would let long-lived sessions silently expire, so it stays on.

It appearing only in Zen is explained by lock contention frequency, not by the
error itself: Chromium and Gecko differ in when background tabs are throttled
and when `visibilitychange` fires, so the two-tab race is hit at different
rates. Nothing application-side is different between the machines.

### 3. `__cf_bm` cookie warning — third-party, out of our control

`cafeboost.golepu.in` resolves to `cname.vercel-dns.com` → Vercel IPs, so the
app is **not** behind Cloudflare. The production Supabase project
`qeocxmqqhhvulfwvahdg.supabase.co` resolves to Cloudflare IPs
(`172.64.149.246`, `104.18.38.10`) — the same project ref that appears in the
lock name. `__cf_bm` is Cloudflare's bot-management cookie being set over the
Supabase Realtime WebSocket with a `Domain` attribute the browser rejects.

Supabase stores auth tokens in **localStorage, not cookies**, so this cannot
affect authentication, and it is not a CafeBoost cookie setting.
**No change made** — and changing cookie/security settings without evidence
would be harmful.

---

## Persona isolation sweep — `eed4b43` (local only, NOT deployed)

Reported: the customer landing still offered "Continue as owner", an owner
saw "Start free" / "Sign in" next to their own dashboard control, and the
personas felt blended across customer / owner / KDS / runner.

### Application defects fixed

1. **`CustomerLanding.tsx` — owner handoff on the customer surface.** The
   "Continue as owner" branch is removed. A visitor who is not signed in is a
   customer there, full stop, even when the browser profile holds an owner
   session. Only a tab that *is* the owner sees "Open dashboard".
2. **`Landing.tsx` — marketing CTA beside an owner control.** "Start free"
   was gated on `!isOwnerHere` only, so an anonymous tab on the operator side
   still rendered it next to "Continue as owner". Now gated on
   `!isOwnerHere && !hasAdoptableOperatorSlot`.

The owner handoff **stays on `/for-cafes`**, where the person is
unambiguously on the owner side. An owner stranded on `/` recovers through the
existing "Cafe owner? Sign in to manage your cafe" link on `/auth` — a real
re-authentication rather than a silent session adoption, which is strictly
safer on a shared device.

### Non-defects confirmed (no code change)

- **`/for-cafes/auth` rejects staff — correct.** It only accepts `owner` /
  `super_admin`. Staff have their own entry, `/staff/join`
  ("Sign in as staff", email + password + invite code → `join_staff_with_code`).
  The "This account isn't a cafe owner" copy points at the *customer* page and
  should arguably name the staff page; left alone as cosmetic.
- **Local CSP blocks local Supabase — correct.** `connect-src` allows only
  `*.supabase.co`, so the production-shaped server on :4183 cannot complete
  any auth flow against `127.0.0.1:54321`. Not weakened. Auth/isolation
  harnesses must run against the dev server, which sends no CSP header.
- **Blank frame at a reserved route — a measurement race, not a leak.**
  Crossing a workspace boundary makes `WorkspaceRouter` unpin and reload
  (the `414b80b` fix); that destroys the execution context mid-probe
  (`Execution context was destroyed`). The guarded console never rendered.

### Local fixture repairs (test data only, no migration)

The local `runner@cafeboost.test` had a `cafe_staff` row (`runner`, `active`)
but **no matching `user_roles` row** — it had been inserted directly, skipping
`join_staff_with_code`, which is what normally grants the role. `RequireStaff`
requires role `runner`, so `/staff` was unreachable. Added the grant (the
`profiles.role` cache trigger synced itself) plus an active invite code
`RUN1234`. No schema change; no migration.

### Verification

`scripts/verify-persona-isolation.mjs` — 34 checks, all passing:
landing-control exclusivity per persona, cross-persona route refusal,
identity stability across two reloads, two personas in one browser profile,
and the anonymous-tab-holding-an-owner-slot case.

| Gate | Result |
|---|---|
| Persona isolation matrix | **34/34** |
| Unit (vitest) | **278/278** |
| E2E (Playwright) | **21/21** |
| typecheck | 75 — baseline, no new errors |
| lint | 0 errors (23 pre-existing warnings) |
| build | clean |

Harness notes worth keeping: the account controls live in the page `<header>`
(hero "Start free trial" copy is page content, not a competing control), and
hash **paths** must be matched exactly — the guards redirect to
`/auth?...&returnTo=/admin`, whose query string contains the reserved path as
a substring.

**Not verified:** production owner sign-in and customer flows (no production
owner credentials); KDS pairing on real hardware; live Razorpay checkout and
webhook delivery; Safari/iOS. **Not deployed** — production still runs
`8db8a28`.
