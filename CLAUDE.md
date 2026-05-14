# CafeBoost - Developer Documentation

## Project Overview

**CafeBoost** is a QR-based cafe ordering platform with:
- Multi-tenant cafe management (SaaS)
- Real-time order tracking (KDS - Kitchen Display System)
- Loyalty & rewards system with points
- Table booking/reservations
- Payment processing via Razorpay
- Staff management and shift tracking

## Tech Stack

| Layer | Technology |
|-------|-------------|
| Frontend | React 18 + Vite + TypeScript (Deployed on Vercel) |
| Styling | Tailwind CSS + Radix UI |
| State | TanStack Query + React Context |
| Backend | Supabase (PostgreSQL + Edge Functions) |
| Auth | Supabase Auth |
| Payments | Razorpay |
| Error Tracking | Sentry |
| Testing | Vitest |

## Directory Structure

```
src/
├── components/          # Shared UI components
│   └── ui/              # Radix UI primitives
├── hooks/               # Custom React hooks (useAuth, useNotifications, etc.)
├── integrations/
│   └── supabase/       # Supabase client & types
├── lib/                 # Utilities (cartContext, etc.)
├── pages/
│   ├── app/            # Customer-facing pages (Menu, Orders, Rewards)
│   ├── owner/          # Cafe owner dashboard (Analytics, Menu, Staff)
│   └── staff/          # Staff-facing pages (Dashboard, History)
├── services/           # API service layer (orderService, etc.)
└── test/               # Test setup & utilities
```

## Database Schema

### Core Tables
- **cafes** - Multi-tenant cafe records
- **profiles** - User profiles with roles (owner, customer, staff)
- **cafe_staff** - Staff assignments to cafes
- **menu_items** - Cafe menu items
- **orders** - Customer orders
- **order_items** - Individual items in orders
- **bookings** - Table reservations
- **loyalty_memberships** - Customer loyalty enrollment
- **loyalty_transactions** - Points earned/redeemed
- **notifications** - Push notifications

### Enums
- `app_role`: owner, customer
- `order_status`: placed, accepted, preparing, ready, served, completed, delivered, cancelled
- `booking_status`: pending, confirmed, checked_in, no_show, cancelled, completed
- `payment_status`: pending, paid, failed, refunded
- `order_source`: qr, app, walk_in, table

### Security
- Row Level Security (RLS) enabled on all tables
- Proper policies for owner/staff/customer access
- Service role used only in edge functions

## Edge Functions

Located in `supabase/functions/`:
- `razorpay-create-order` - Creates Razorpay payment orders
- `razorpay-refund` - Processes refunds
- `razorpay-webhook` - Handles payment callbacks

## Environment Variables

Copy `.env.example` to `.env.local`:

| Variable | Description |
|----------|-------------|
| `VITE_SUPABASE_URL` | Supabase project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase anon key |
| `VITE_RAZORPAY_KEY_ID` | Razorpay key ID |
| `VITE_ENVIRONMENT` | development/staging/production |
| `VITE_SENTRY_DSN` | Sentry DSN (optional) |

## Running Locally

```bash
# Install dependencies
npm install

# Start dev server (port 8080)
npm run dev

# Run tests
npm run test

# Lint code
npm run lint

# Type check
npm run typecheck

# Build for production
npm run build
```

### Local Supabase

```bash
# Start local Supabase via CLI
npm run supabase:start

# This starts local Docker containers for:
# - Studio Dashboard (localhost:54321)
# - API (localhost:5433)
# - PostgreSQL (localhost:5432)
```

## Deployment

| Branch | Environment | Frontend (Vercel) | Infrastructure (Supabase) |
|--------|-------------|-------------------|----------------------------|
| `main` | Production | cafeboost.app | GitHub Actions (`deploy.yml`) |
| `develop` | Staging | staging.cafeboost.app | GitHub Actions (`deploy.yml`) |

- **Frontend:** Automatically deployed by Vercel on push to `main` or `develop`.
- **Infrastructure:** Database migrations and Edge Functions are deployed via GitHub Actions.
- **Secrets:** Supabase secrets must be set in GitHub (Actions Secrets), while frontend variables (VITE_*) must be set in the Vercel Dashboard.

## Architecture Notes

### Auth Session Handling
The Supabase client uses **tab-scoped session storage** to prevent session conflicts between multiple browser tabs (e.g., owner in one tab, customer in another). Each tab has a unique storage key.

### Query Client Configuration
```typescript
{
  staleTime: 300_000,      // 5 minutes
  gcTime: 600_000,        // 10 minutes
  refetchOnWindowFocus: false,
  retry: 1
}
```

### Lazy Loading
All route components are lazy-loaded for code splitting. The vendor chunks are:
- `vendor-react` - React core
- `vendor-ui` - Radix UI components
- `vendor-query` - TanStack Query
- `vendor-supabase` - Supabase client
- `vendor-charts` - Recharts (owner dashboard)
- `vendor-date` - Date utilities
- `vendor-forms` - Form utilities

## AI Agent Guidelines

When working on this codebase:

1. **Database Changes**: Create migrations in `supabase/migrations/` with format `YYYYMMDDHHMMSS_<description>.sql`. Test locally first.

2. **Edge Functions**: All functions go in `supabase/functions/`. They're deployed via GitHub Actions.

3. **Testing**: Run `npm run test` before committing. Add tests for new features.

4. **TypeScript**: Use explicit types. Avoid `any`.

5. **Breaking Changes**: If you're making breaking changes, create a migration script and test thoroughly.

6. **Environment-Specific Code**: Use `import.meta.env.VITE_ENVIRONMENT` to check environment.

## Common Tasks

### Creating a new cafe feature
1. Add migration to `supabase/migrations/`
2. Update TypeScript types in `src/integrations/supabase/types.ts`
3. Create service functions in `src/services/`
4. Add React components in appropriate page directory

### Adding a new API endpoint
1. Create edge function in `supabase/functions/`
2. Deploy via GitHub Actions (push to main/develop)
3. Add service function to call it from frontend

### Debugging production issues
1. Check Sentry for error details
2. Check Supabase logs in dashboard
3. Use staging environment to reproduce
