# Push Notifications Setup

CafeBoost uses Web Push (VAPID) for both owner alerts (new orders, bookings)
and customer alerts (order ready, accepted).

## Why customer push may not work

Customer push is triggered by a **DB trigger** (`push_notify_order_ready`)
that calls the `send-push` edge function via `pg_net`. This requires two
**Supabase Vault secrets** to be set. Without them the trigger silently
skips (returns `new` without sending).

## Required Vault secrets

Set these in your Supabase project → Settings → Vault (or via CLI):

```bash
# 1. The base URL of your Supabase project (no trailing slash)
supabase secrets set push_edge_url=https://<your-project-ref>.supabase.co

# 2. A shared secret between the DB trigger and the send-push function
#    Generate: openssl rand -hex 24
supabase secrets set push_internal_secret=<your-random-hex>

# 3. Also set as a regular edge function secret (send-push reads it via Deno.env)
supabase secrets set PUSH_INTERNAL_SECRET=<same-value-as-above>
```

> **Important:** `push_internal_secret` must be set in BOTH Vault (for the
> DB trigger to read via `_get_push_auth()`) AND as an edge function secret
> (for `send-push` to verify the `X-Push-Secret` header). They must be the
> same value.

## VAPID keys

```bash
# Generate once — keep the private key secret
npx web-push generate-vapid-keys --json

# Set in Vercel (frontend env var)
VITE_VAPID_PUBLIC_KEY=<publicKey>

# Set in Supabase edge functions
supabase secrets set VAPID_PUBLIC_KEY=<publicKey>   # MUST match VITE_VAPID_PUBLIC_KEY exactly
supabase secrets set VAPID_PRIVATE_KEY=<privateKey>
supabase secrets set VAPID_SUBJECT=mailto:hello@cafeboost.app
```

## Cross-browser support

| Browser | Support | Notes |
|---|---|---|
| Chrome/Edge (Android + Desktop) | Full | Requires VAPID |
| Firefox | Full | `topic` header ignored (harmless) |
| Safari iOS 16.4+ | PWA only | Must be installed to home screen |
| Safari macOS Ventura+ | Full | |
| Samsung Internet | Full | Via FCM, same as Chrome |

## Testing push end-to-end

1. Open the app as a customer, go to **Orders** page.
2. Grant notification permission when prompted by `PushEnablePrompt`.
3. Verify a row exists in `push_subscriptions` table for your user.
4. Place an order (or use an existing pending order).
5. In the owner dashboard, accept the order.
6. Customer should receive: **"Order accepted"**
7. When kitchen marks it ready: **"Your order is ready!"**

### If push doesn't arrive, check in order:
1. Supabase → Edge Functions → `send-push` → Logs (VAPID errors show here)
2. `push_subscriptions` table — is there a row for the customer's user_id?
3. Vault secrets — `push_edge_url` and `push_internal_secret` both set?
4. Edge function secrets — `PUSH_INTERNAL_SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` set?
5. VAPID key mismatch — `VITE_VAPID_PUBLIC_KEY` (Vercel) must equal `VAPID_PUBLIC_KEY` (Supabase secrets)
