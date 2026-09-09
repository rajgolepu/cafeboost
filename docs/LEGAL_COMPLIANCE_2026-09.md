# CafeBoost — Indian Legal & Regulatory Compliance Assessment

**Date:** 7–8 September 2026 · **Author:** engineering (sprint task #7)
**Scope:** DPDP Act 2023 + DPDP Rules 2025, GST, Consumer Protection
(E-Commerce) Rules 2020, FSSAI — as they apply to CafeBoost's actual
product and data flows.

> **Status disclaimer (read first).** This is an engineering applicability
> assessment, not legal advice. It maps what the product does to the
> obligations we could verify against primary sources, and labels anything
> uncertain as **Needs professional/legal confirmation**. Modifying code
> does not make CafeBoost "legally compliant"; several items below require
> a qualified Indian lawyer and decisions only the owner can make (entity
> structure, registrations, contracts, disclosures of real names/addresses).

---

## 0. Source-status legend

| Label | Meaning |
|---|---|
| **[V]** | Verified against the primary/official source in this sprint (text read by the agent) |
| **[V-prev]** | Verified in a previous session (authoritative text read then; key points re-checked now) |
| **[P]** | Professional/secondary source — NOT verified against the gazette/act text this session |
| **[U]** | Uncited — needs verification before being relied on |

**What was actually read this sprint:**

- **DPDP Rules 2025 — official gazette (Extraordinary Part II Sec. 3(i),
  14 Nov 2025)**, MeitY PDF, extracted in full `[V]`:
  - Rule 1(2): Rules 1, 2, 17–21 in force on publication.
  - Rule 1(3): **Rule 4 (consent managers) commences 1 year after
    publication (≈14 Nov 2026).**
  - Rule 1(4): **Rules 3, 5–16, 22, 23 commence 18 months after
    publication (≈13 May 2027).** This is the single most important date
    in this document: the operational detail (itemized notices, security
    safeguards, breach notification timelines, retention schedules,
    children's consent mechanics, SDF duties) is NOT yet enforceable.
  - Rule 3: notice contents — itemized description of personal data,
    specified purposes, and means to withdraw consent with ease comparable
    to giving it, exercise rights, and lodge grievances.
  - Rule 6: security safeguards (encryption/masking/tokenization,
    1-year logs, processor contracts).
  - Rule 7: breach notification — principals without delay; Board initial
    without delay + detailed within 72 hours.
  - Rule 8: retention/erasure per Schedules; 48-hour advance notice
    before erasure; ≥1-year retention minimums.
  - Rule 9: publish contact person details.
  - Rule 10: children — verifiable parental consent via Digital Locker.
  - Rule 13: Significant Data Fiduciary duties (DPIA + annual audit).
  - Rule 15: cross-border transfers per Central Government requirements.
  - Rule 14(3): grievance response within a period not exceeding 90 days.
- **DPDP Act 2023 commencement (13 Nov 2025 / 13 Nov 2026 / 13 May 2027
  phased)** and children = under 18 `[V-prev]` (Act text + Wikipedia
  summary cross-checked earlier session).
- **GST e-commerce provisions (CGST s.9(5), s.52 TCS, Notifications
  76/2020 and 17/2022)** and **Consumer Protection (E-Commerce) Rules
  2020 + 2021 amendment (FSSAI licence display etc.)**: **NOT verifiable
  this sprint** — every official portal (CBIC, consumeraffairs.nic.in,
  indiacode, eGazette) and most secondary sources returned 403/404/DNS
  failures from this network. The section below states the provisions as
  generally understood `[P]` and marks every specific number **[U]**.
  **A lawyer must confirm before any filing or disclosure relies on it.**

---

## 1. CafeBoost's actual data flows (facts, from code)

What CafeBoost (platform) actually holds and does — this is the "as-is"
that every obligation is mapped against:

- **Customers:** phone number (login credential via OTP), optional
  name/email/birthday, orders, order items, bookings, loyalty memberships,
  push subscriptions, table-session memberships. No advertising, no
  profiling, no data sale. Synthetic login emails
  (`<digits>@otp.cafeboost.app`) exist as auth plumbing only.
- **Cafe owners/staff:** email login, cafe profile (name/address/phone/
  GSTIN/tax rate), menu data, staff accounts, subscription + billing
  events.
- **Payments:** Razorpay. **Per-cafe accounts (2026-09-10): each cafe that
  offers online payment has its own Razorpay account
  (`cafe_payment_accounts`, owner-configured in Settings → Payments,
  secrets write-only, never returned by any API). Food money settles cafe ↔
  customer directly; the platform account is used ONLY for SaaS
  subscriptions. Cafes without a configured account offer Pay-at-Counter
  only. A double-payment guard auto-refunds an online payment when the
  counter collected cash first.**
- **Retention:** OTP security logs purged after 1 day (in `otp_create_request`).
  Invoices/orders retained indefinitely by default; `cafes.data_retention_days`
  exists (default 365) but is a per-cafe setting, not a platform erasure job.
- **Subprocessors (evident from code/config):** Supabase (DB/auth/edge),
  Razorpay (payments), Resend (transactional email), android-sms-gateway
  (OTP SMS via the owner's SIM; production intent is a DLT-registered
  provider like MSG91/Twilio), Vercel (hosting), Sentry (error
  monitoring, scrubbed).

---

## 2. DPDP Act 2023 + Rules 2025 — applicability map

CafeBoost = **Data Fiduciary** (determines purpose/means of processing
customer PII). Cafe owners are also Data Principals (their accounts/
billing data). Customers of cafes are Data Principals whose data CafeBoost
processes on the cafe's behalf (both CafeBoost and cafes are fiduciaries;
the cafe is a fiduciary for order/purpose decisions it controls).

**Timeline reality (as of Sep 2026):** Act provisions commenced in phases
from 13 Nov 2025; Rules operational detail mostly from ≈13 May 2027.
Penalties (up to ₹50 crore per instance for breach-response failures per
the Act as passed) are incentive to be early, but the launch-critical
surface is the Act-level architecture: notice, consent, withdrawal,
correction, erasure, grievance, breach response.

| # | Obligation (Act s. / Rule) | Category | Status / what exists |
|---|---|---|---|
| 1 | Notice to Data Principal (s.5; Rule 3 itemized description + purposes) | **Implemented** | `/privacy` page: itemized "data we collect and why" list covering phone, name/email/birthday, orders/bookings/loyalty, push subscription, security logs — written to the Rule 3 shape now so no rewrite at May 2027 commencement. `[V]` |
| 2 | Consent + withdrawal as easy as giving (s.6) | **Implemented (product), consent now RECORDED** | Signup records explicit acceptance of the current Terms + Privacy versions (`user_consents` table, `record_consent` RPC, version + surface + timestamp; materially-updated versions flagged `requires_reacceptance` trigger an in-app re-acceptance sheet exactly once). Withdrawal = "Withdraw consent" button on `/privacy` → tracked request. Consent-manager interoperability (Rule 4) commences ≈Nov 2026 — not required before then. |
| 3 | Right to correction/completion (s.12) | **Implemented** | Profile is customer-editable (`/app/profile`); correction requests tracked in `privacy_requests`. |
| 4 | Right to erasure (s.12) | **Implemented (request path), professional confirmation for tax retention** | "Erase my data" request lands in super-admin queue; page honestly discloses completed-order/invoice retention may be legally required. **[P/U]** Exact GST retention periods for invoices — confirm with accountant. |
| 5 | Right to access/port data (s.11) | **Implemented** | `export_my_data()` RPC + one-tap "Download my data" (Profile + /privacy). Returns machine-readable JSON of profile/orders/items/bookings/loyalty. |
| 6 | Grievance redressal (s.13(4); Rule 14(3) ≤90 days) | **Implemented** | "File a grievance" button + email channel; requests queue in admin with workflow. We commit to 30 days internally (tighter than the 90-day cap). Note Rule 14(3) is in the May-2027 tranche — we're early. |
| 7 | Publish Data Protection officer/contact (s.5(1)(b); Rule 9) | **Implemented (placeholder contact), owner decision needed** | Contact email published on /privacy. Rule 9 wants details incl. of the person answering — needs the owner's real business identity (see §5 blockers). |
| 8 | Breach notification (s.8(4); Rule 7 without-delay + Board 72h) | **Partially implemented — needs runbook** | No breach is known; the capability is a documented procedure, not code. **Needs implementation (process doc + who notifies + templates).** Rule 7 is May-2027 tranche. |
| 9 | Security safeguards (s.8(5); Rule 6 encryption/masking, 1-yr logs, processor contracts) | **Partially implemented** | Encryption in transit/at rest (Supabase defaults), role-scoped access, RLS tenancy, OTP logs purged daily (that's a minimization choice, not the 1-year operational-log retention). **Processor contracts with Supabase/Razorpay/Resend/SMS provider — Needs implementation** (DPA/processor terms review — owner + lawyer). |
| 10 | Children's data (s.9; Rule 10 verifiable parental consent) | **Not applicable (position) + implemented safeguards** | Product is not directed at under-18s; no behavioural tracking/ads to children; /privacy states we don't knowingly collect children's data and will erase on notice. No age-gate exists (phone-OTP login doesn't verify age). **Needs professional/legal confirmation** whether a QSR ordering app needs an age gate or whether the "not directed at children" position suffices. |
| 11 | Retention limitation (s.8(1); Rule 8 Schedules) | **Needs implementation (mostly future-conditional)** | OTP logs 1 day ✔. Orders/invoices retained indefinitely — appropriate pre-launch, but Rule 8 erasure schedules (May 2027) will need a per-customer erasure job honoring tax retention. Tracked as future work. |
| 12 | Cross-border transfer (s.16; Rule 15) | **Future-conditional / Needs professional confirmation** | Data hosted on Supabase cloud (region choice matters — currently Singapore region for prod `[needs verification]`). Rule 15 allows blacklisting-style restrictions, not blanket whitelisting; as understood `[P]` no current barrier for Supabase SG hosting of Indian customer data. Confirm at May 2027 with counsel. |
| 13 | Significant Data Fiduciary duties (s.10; Rule 13 DPIA+audit) | **Not applicable (currently)** | SDF designation is by government notification based on volume/sensitivity. At launch scale CafeBoost won't qualify. Revisit if designated. |
| 14 | Data localization | **Not applicable (as understood)** | DPDP 2023 (unlike the withdrawn 2019 bill) has no general localization mandate `[V-prev]`. |
| 15 | Consent managers interoperability (Rule 4) | **Not applicable (yet)** | Commences ≈Nov 2026; no obligation on CafeBoost until ecosystem exists. |

### DPDP summary
**Launch-blocking: none of the technical obligations — the product now has
notice, withdrawal, correction, erasure-request, export, and grievance
flows, all live-verified.** What remains is owner/legal work: real entity
name/address/contact on the privacy page, breach runbook, processor
contracts, and the tax-retention answer for erasure (§5).

---

## 3. GST — applicability analysis (mostly [P]/[U] — lawyer required)

Two distinct supplies:

**(a) CafeBoost SaaS subscriptions (to cafes).** CafeBoost (the company/
proprietorship) sells software services to cafe owners. Standard GST on
B2B SaaS: 18% on SaaS services `[P/U]`, GST registration required once
aggregate turnover crosses the ₹20 lakh (services; ₹10 lakh special
states) threshold `[P/U]` — below threshold, registration is optional but
B2B customers cannot claim ITC from an unregistered vendor, so registering
voluntarily is common for SaaS. **Owner decision + CA confirmation.**

**(b) Food orders through the platform (the hard one).** RESOLVED IN CODE
2026-09-10 (backend-v2 migration 14): **food payments now run ONLY through
each cafe's own Razorpay account** — `cafe_payment_accounts` (owner-configured,
write-only secrets); the platform-key fallback for food money was removed
from the edge resolvers. A cafe without a configured account offers
Pay-at-Counter only (customer UI + edge function both enforce it). CafeBoost
never touches food money. This is the "Route out" recommended below, now
implemented — the cafe is the merchant of record for its food sales and
CafeBoost is only a SaaS vendor to the cafe.

Remaining [P/U] as generally understood (CA sign-off still required):

- **s.9(5)**: where the platform collects payment, the ECO can be liable for
  GST on restaurant service supplied through it. With per-cafe accounts the
  platform does NOT collect food money — materially weaker ECO exposure.
- **s.52 TCS**: TCS applies to ECOs facilitating taxable supplies. On the
  per-cafe model CafeBoost does not collect the consideration — **confirm
  with a CA that no TCS/GSTR-8 obligation follows** the SaaS-only position.
- **Do not file anything based on this section without CA confirmation.**

**What exists in the product:** GSTIN + tax-rate capture per cafe
(owner Settings), proper GST invoice rendering with CGST/SGST split and
sequential invoice numbering per cafe (`cafe_invoice_sequences`), "Tax
Invoice" vs "Receipt" based on GSTIN presence `[V]` (verified in code).
Invoice serial-format/e-invoicing threshold compliance `[U]` — CA item.

| GST item | Category |
|---|---|
| Per-cafe GSTIN/tax-rate capture + split invoice rendering | **Implemented** |
| Per-cafe payment accounts (cafe = merchant of record for food money) | **Implemented (2026-09-10)** — closes the ECO payment-collection exposure |
| Platform's own GST registration (SaaS revenue) | **Needs owner decision + CA** |
| Residual ECO analysis (TCS/GSTR-8 applicability of the SaaS-only position) | **Needs professional/legal confirmation** |

---

## 4. Consumer Protection (E-Commerce) Rules 2020 (+ 2021 amendment)

As generally understood `[P/U]` (could not verify the rule text this
sprint — official portals unreachable): the Rules apply to e-commerce
entities and marketplaces **with no small-entity exemption**; key duties
include entity disclosures (legal name, principal address, contact),
pre-purchase seller details on marketplaces, a grievance officer with
acknowledgment ~48h and resolution ~1 month, no platform cancellation
charges, and (2021 amendment) food-delivery platforms displaying
FSSAI licence/hygiene ratings/delivery timelines. With the per-cafe
payment model (implemented 2026-09-10) CafeBoost does not collect food
money, which supports the "software used by the cafe" position —
**whether that fully removes marketplace-entity duties still needs
lawyer confirmation.**

| Item | Category |
|---|---|
| Terms of use clarifying cafe-is-seller | **Implemented** (`/terms`) |
| Entity disclosures (legal name, address, contact) | **Needs implementation (owner info required)** — pages currently say "CafeBoost" generically; real registered identity must go on /terms + /privacy |
| Grievance officer appointment + timelines | **Needs implementation (process + named person)** — request queue exists; publishing the named officer with 48h-ack/30-day promise needs the owner's person |
| Marketplace seller (cafe) details on storefront | **Future-conditional** — depends on ECO analysis; cafes already display name/address/phone via `cafes_safe` where set |
| FSSAI licence display (2021 food-delivery duties) | **Future-conditional** — cafes table has no FSSAI field; add when ECO position clarified |

---

## 5. FSSAI

Cafes/restaurants need their own FSSAI registration/licence (basic
registration for small FBOs, state/central licence by turnover) `[P/U]`.
**CafeBoost the software platform does not prepare food and should not
need an FSSAI licence itself** — but the 2021 E-Commerce Rules duties
(listed above) require platforms facilitating food orders to display the
cafe's FSSAI licence. Category: **Not applicable (platform licence) /
Needs implementation (display cafe licence when ECO position settled).**

---

## 6. Blockers & decisions for the owner (the "needs you" list)

1. **Business identity:** registered entity name, address, and the
   contact person/email that must appear on /privacy + /terms (DPDP
   notice + E-Commerce entity disclosure). Current placeholder:
   "CafeBoost / hello@cafeboost.app".
2. **GST engagement:** engage a CA. The payments-model fork is RESOLVED in
   code (per-cafe accounts, platform never touches food money — see §1/§3).
   Remaining for the CA: (a) platform GST registration timing for SaaS
   revenue, (b) confirm the SaaS-only position carries no residual TCS/
   GSTR-8 obligation.
3. **Processor contracts:** DPDP processor terms with Supabase, Razorpay,
   Resend, SMS provider, Vercel, Sentry (standard vendor DPAs mostly
   exist — collect + review).
4. **Breach runbook:** who decides "likely harm", who notifies principals
   and the Board, message templates, 72h clock. 30-minute doc once
   you name the person.
5. **SMS sender for OTP:** personal-SIM android-sms-gateway is not a
   production-grade channel (and carriers scrub OTP patterns); DLT-
   registered sender needed before real launch volume.
6. **Erasure vs tax retention:** get the accountant's answer for how
   long completed-order/invoice rows must be retained (drives what
   "erase my data" can actually delete).

---

## 7. What was shipped this sprint (2026-09-07/08)

Commit 8a2ba8a + 9787d5a (branch `feat/production-hardening`):

- `src/pages/Privacy.tsx`, `src/pages/Terms.tsx`,
  `src/components/LegalPageShell.tsx` + routes + footer links.
- `privacy_requests` table + RLS + admin queue (start/resolve/reject) in
  `/admin/settings`; snapshot columns for requester identity.
- `export_my_data()` SECURITY DEFINER RPC, crash-safe ACL shape,
  caller-pinned; wired to Profile + /privacy one-tap download.
- Integration suite `src/test/integration/dpdp-privacy.test.ts` (5
  tests: ACL shape, anon in-band reject, caller pinning, RLS isolation
  matrix, cross-user submit rejection). 139/139 tests green.
- Live-verified end to end: page render, request submit → DB row →
  admin queue → resolve persists, export download, anon rejection.

## 8. Shipped 2026-09-10 (branch `backend-v2`, consent + per-cafe payments)

- `policy_documents` + `user_consents` (migration 14): signup records the
  exact accepted versions; `pending_reacceptance()` surfaces materially
  updated versions (`requires_reacceptance=true`) as a one-time in-app
  sheet — never a nag on every visit.
- Minimal consent UI (`ConsentCheckbox`) on customer signup (details step)
  and owner signup (step 2): "I agree to the Terms & Conditions and Privacy
  Policy" with clickable links to the full documents; submit is disabled
  until checked. No legal text dumped into the forms.
- Per-cafe payments (migration 14 + edge changes): `cafes.online_payments_enabled`
  trigger-synced from `cafe_payment_accounts`; food-money resolvers are
  per-cafe ONLY; customer UI shows Pay-at-Counter only for unconfigured
  cafes; `set_cafe_payment_account` hardened (row lock, secret-length
  sanity, audit rows in `security_audit_log`); double-payment auto-refund
  when counter cash and an online payment race.
- Terms v1.1 / Privacy updated: per-cafe payment wording, consent-record
  disclosure. Policy version 1 seeded (`2026-09-10`).

**Explicitly NOT claimed:** legal compliance. The §6 owner/legal items are
open (entity identity, CA confirmation of the GST position, processor
contracts, breach runbook, DLT SMS sender, erasure-vs-tax-retention answer).
