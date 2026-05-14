# Contributing to CafeBoost

## Development Setup

### Prerequisites
- Node.js 20+ (use `.nvmrc` to sync versions)
- Docker (required by Supabase CLI)
- npm

### Quick Start

```bash
# Clone the repo
git clone https://github.com/golepu/cafeboost.git
cd cafeboost

# Install dependencies
npm install

# Start local Supabase (uses Docker under the hood)
npm run supabase:start

# Copy environment file
cp .env.local.example .env.local
# Update with local Supabase credentials (see below)

# Start development
npm run dev
```

### Local Supabase Setup

After running `npm run supabase:start`, you'll see output like:
```
Started local Supabase: http://127.0.0.1:54321
         DB URL: postgresql://postgres:postgres@127.0.0.1:54322/postgres
      Studio URL: http://127.0.0.1:54321
    Inbucket: http://127.0.0.1:54324
```

Add these to your `.env.local`:
```
VITE_SUPABASE_URL=http://127.0.0.1:5433
VITE_SUPABASE_PUBLISHABLE_KEY=your-anon-key-from-supabase
```

To get the anon key, run: `npx supabase status`

### Environment Variables

| Variable | Description | Required |
|----------|-------------|----------|
| `VITE_SUPABASE_URL` | Supabase project URL | Yes |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase anon key | Yes |
| `VITE_RAZORPAY_KEY_ID` | Razorpay key (test/live) | No |

## Branch Strategy

- `main` - Production-ready code only
- `develop` - Staging environment integration
- `feature/*` - Feature development branches
- `fix/*` - Bug fix branches
- `hotfix/*` - Production hotfix branches

## Development Workflow

1. **Create a branch** from `develop` (or `main` for hotfixes)
2. **Make changes** following the coding standards
3. **Run checks** locally:
   ```bash
   npm run lint       # Lint code
   npm run typecheck  # TypeScript check
   npm run test       # Run tests
   ```
4. **Create a PR** to `develop` (or `main` for hotfixes)
5. **Wait for CI** to pass
6. **Request review** from code owners

## Coding Standards

- Use TypeScript with explicit types
- Run ESLint before committing
- Write tests for new features
- Follow the existing code style

## Testing

```bash
npm run test          # Run all tests
npm run test:watch   # Watch mode for development
npm run test:coverage # Generate coverage report
```

## Database Changes

### Local Development

```bash
# Start local Supabase
npm run supabase:start

# Push migrations to local
npm run supabase:push

# Generate TypeScript types from local DB
npm run supabase:generate-types

# Reset local database (clears all data)
npm run supabase:reset

# Open Supabase Studio in browser
npm run supabase:studio
```

### Adding Migrations
1. Create a new SQL file in `supabase/migrations/`
2. Use naming format: `YYYYMMDDHHMMSS_<description>.sql`
3. Test locally: `npm run supabase:push`
4. Migrations deploy automatically via CI when merged to main/develop

## Deployment

| Branch | Environment | Frontend (Vercel) | Infrastructure (Supabase) |
|--------|-------------|-------------------|----------------------------|
| `main` | Production | cafeboost.app | GitHub Actions (`deploy.yml`) |
| `develop` | Staging | staging.cafeboost.app | GitHub Actions (`deploy.yml`) |

- **Frontend:** Automatically deployed by Vercel on push to `main` or `develop`.
- **Infrastructure:** Database migrations and Edge Functions are deployed via GitHub Actions (`Deploy Infrastructure`).
- **Secrets:** Supabase secrets must be set in GitHub (Actions Secrets), while frontend variables (VITE_*) must be set in the Vercel Dashboard.

## Getting Help

- Open an issue for bugs or feature requests
- Check existing issues before creating new ones
- Tag your issue appropriately (bug, feature, enhancement)
