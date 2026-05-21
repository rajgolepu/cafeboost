# ☕ CafeBoost: Professional Cafe Operations & Engagement Platform

CafeBoost is an all-in-one B2B2C SaaS platform designed to modernize cafe operations. It bridges the gap between customer experience (Progressive Web App) and kitchen efficiency (Kitchen Display System), all powered by a robust, multi-tenant Supabase architecture.

## 🌟 Key Features

### For Cafe Owners
- **QR-Based Table Ordering:** Customers scan a QR code at their table to browse menu, order, and pay — no app download required.
- **Kitchen Display System (KDS):** Paired tablet in the kitchen showing live order tickets with Kanban layout (New/Cooking/Ready). No login needed — device pairing via code + PIN.
- **Real-Time Order Management:** Live order board with status workflow (placed → accepted → preparing → ready → completed), stuck-order alerts, and auto-accept on payment.
- **Table Bookings & Reservations:** Duration-based booking system with overlap detection, table assignment, and waitlist management.
- **Loyalty & Rewards:** Configurable points-per-rupee earn rate, reward redemption with staff approval codes, manual point adjustments.
- **Staff Management:** Invite links/QR for runners, shift tracking with clock-in/out, performance metrics (orders handled, revenue touched, avg prep time).
- **Analytics Dashboard:** Revenue/orders KPIs, peak hours, day-of-week patterns, staff performance, top-selling items, customer LTV.
- **Subscription Billing:** Three tiers (Starter/Growth/Roastery) with Razorpay integration, 14-day free trial, and database-enforced subscription gate.
- **GST-Compliant Invoicing:** Full tax invoices with CGST/SGST, GSTIN support, and invoice number generation.
- **Cash Drawer Management:** Open/close cash drawer, track cash collections against orders.

### For Customers
- **Browse & Order:** View menu, add to cart, place orders with UPI/card/cash payment options.
- **Live Order Tracking:** Real-time status updates with ETA countdown.
- **Table Reservations:** Book tables with time slot selection and party size.
- **Loyalty Rewards:** Earn points on every order, redeem for rewards with unique codes.
- **Favorites:** Save favorite menu items with personal notes for quick reorder.
- **Invoices:** Download GST-compliant invoices for any order.

### For Platform Admins
- **Super Admin Dashboard:** Platform-wide metrics (MRR, total cafes, signups, orders, GMV).
- **Cafe Management:** Browse all cafes, extend trials, pause/resume/cancel subscriptions.
- **Subscription Plans:** CRUD subscription plans with pricing and feature management.
- **Platform Settings:** Configure trial days, grace periods, support email, and more.

---

## 🏗️ Technical Architecture

| Layer | Technology | Purpose |
|-------|-----------|---------|
| Frontend | React 18 + Vite + TypeScript | SPA with lazy-loaded routes |
| UI | Tailwind CSS + Radix UI (shadcn/ui) | Component library |
| State | React Query + Context + useSyncExternalStore | Server state + client state |
| Backend | Supabase (PostgreSQL + Auth + Realtime + Edge Functions) | Full backend-as-a-service |
| Database | PostgreSQL 15 with RLS | Multi-tenant data isolation |
| Payments | Razorpay | B2C orders + B2B subscriptions |
| PWA | VitePWA + Workbox | Offline caching + push notifications |
| Monitoring | Sentry (EU region) | Error tracking + session replay |
| Deployment | Vercel (frontend) + GitHub Actions (DB + edge functions) | CI/CD |

### Architecture Principles
- **Thick Database:** Business logic lives in PostgreSQL via RPCs and RLS, not in React.
- **Multi-Tenant:** Every table has `cafe_id` with RLS policies scoping reads/writes to that cafe.
- **Privilege Manifest:** Blanket REVOKE + explicit GRANT per function (deny-by-default).
- **Atomic RPCs:** Orders and bookings go through server-side functions with FOR UPDATE locks.
- **Subscription Gate:** Database trigger prevents orders when subscription is expired/cancelled.

---

## 📚 Documentation

| Document | Audience | Purpose |
|----------|----------|---------|
| [FULL_AUDIT_REPORT.md](FULL_AUDIT_REPORT.md) | Everyone | Complete project audit — scores, issues, roadmap, architecture |
| [docs/HANDOFF.md](docs/HANDOFF.md) | AI Agents / Returning Developers | Latest session state — what's done, what's next, exact commit hashes |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Tech Leads | Architecture mandates, strategic roadmap, bootstrap runbook |
| [CLAUDE.md](CLAUDE.md) | Developers | Quick reference for commands, directory structure, architectural rules |
| [docs/ONBOARDING.md](docs/ONBOARDING.md) | New Contributors | Step-by-step local setup guide |
| [docs/COLLABORATION.md](docs/COLLABORATION.md) | Teams | Branch governance, environment configuration, CI/CD pipeline |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Engineers | Architecture Decision Records (ADRs) |
| [docs/schema/ARCHITECTURE.md](docs/schema/ARCHITECTURE.md) | Backend Engineers | Database domain map, authorization model, privilege manifest |
| [docs/schema/AGENT_GUIDE.md](docs/schema/AGENT_GUIDE.md) | AI Agents | Absolute rules for database modifications |

---

## 🚀 Quick Start

### Prerequisites
- Node.js v20+
- Docker Desktop (for local Supabase)
- Git

### Setup
```bash
# Clone
git clone https://github.com/golepu/cafeboost.git
cd cafeboost

# Install dependencies
npm ci

# Create local env file
cp .env.example .env.local
# Edit .env.local with your Supabase keys (see docs/ONBOARDING.md for details)

# Start local Supabase (Docker must be running)
npx supabase start

# Start dev server
npm run dev
```

### Common Commands
| Task | Command |
|------|---------|
| Dev Server | `npm run dev` |
| Type Check | `npm run typecheck` |
| Lint | `npm run lint` |
| Tests | `npm run test` |
| Build | `npm run build` |
| Start DB | `npx supabase start` |
| Reset DB | `npx supabase db reset` |
| Generate Types | `npm run supabase:generate-types` |

---

## 📁 Directory Structure

```
src/
├── components/          # Shared UI components + shadcn/ui primitives
│   ├── ui/             # shadcn/ui base components
│   ├── CustomerLayout.tsx
│   ├── OwnerLayout.tsx
│   ├── StaffLayout.tsx
│   ├── SuperAdminLayout.tsx
│   ├── FloatingCart.tsx
│   ├── PaymentDialog.tsx
│   ├── SubscriptionBanner.tsx
│   └── OnboardingChecklist.tsx
├── hooks/               # Custom React hooks (useAuth, useOwnerOrders, etc.)
├── integrations/
│   └── supabase/       # Supabase client & auto-generated types
├── lib/                 # Utilities (cartContext, cafeContext, razorpay, validation)
├── pages/
│   ├── admin/          # Super admin dashboard (6 pages)
│   ├── app/            # Customer app (9 pages: menu, orders, bookings, rewards, etc.)
│   ├── owner/          # Owner dashboard (11 pages: orders, menu, staff, KDS, billing, etc.)
│   └── staff/          # Staff portal (5 pages: dashboard, shift, join, KDS)
├── services/           # API service layer (orderService, bookingService, etc.)
└── test/               # Unit & integration tests
```

---

## 🔒 Security

CafeBoost implements a defense-in-depth security model:

- **Row Level Security (RLS)** on all 30 tables — tenant isolation at the database level
- **Privilege Manifest** — blanket REVOKE + explicit GRANT per function (deny-by-default)
- **Timing-safe HMAC** verification on Razorpay webhooks
- **Service-role-only** payment capture RPC (prevents free-order exploit)
- **Role escalation prevention** — `handle_new_user` always assigns 'customer'; owner promotion via `become_cafe_owner()` RPC only
- **Cafe-scoped refund authorization** — prevents cross-tenant refund attacks
- **Direct INSERT blocking** on orders/bookings — must use atomic RPCs

See [FULL_AUDIT_REPORT.md](FULL_AUDIT_REPORT.md) for the complete security audit.

---

## 🔒 License
**Proprietary and Confidential.**
Copyright (c) 2026 CafeBoost. All rights reserved.
Refer to the [LICENSE](LICENSE) file for full legal restrictions.
