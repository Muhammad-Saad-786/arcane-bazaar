# Stripe Payments, Escrow, Connect & Security Rollout Guide

## 1. Environment Configuration

Copy [`.env.example`](../.env.example) values into your local `.env` (and Vercel Project Environment Variables for staging/production):

### Client-safe (`VITE_*`)
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`
- `VITE_STRIPE_PUBLISHABLE_KEY` (`pk_test_...` for sandbox, `pk_live_...` for production)

### Server-only (NEVER prefix with `VITE_`)
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `STRIPE_SECRET_KEY` (`sk_test_...` for sandbox, `sk_live_...` for production)
- `STRIPE_WEBHOOK_SECRET` (`whsec_...`)
- `STRIPE_MODE` (`sandbox` or `live` — server fails closed if this does not match the `STRIPE_SECRET_KEY` prefix)
- `STRIPE_3DS_POLICY` (`automatic` default, or `any` to force 3D Secure on every card)
- `APP_URL` (e.g. `http://localhost:5173` locally, `https://zazastore.games` in production)
- `ALLOWED_ORIGINS` (comma-separated strict CORS allowlist)
- `MIN_DEPOSIT_USD=5`, `MAX_DEPOSIT_USD=1000`
- `PAYMENT_TELEMETRY_SALT` (32+ char random secret for privacy-preserving IP/UA velocity hashing)
- `RESEND_API_KEY` & `EMAIL_FROM` (optional; when unset, emails are safely logged in `arcane_payments.email_outbox`)

## 2. Database Migration Sequence

Apply the six payment migrations in order after migrations `0000`–`0005` (test on a staging copy first):

1. `supabase/migrations/202612270006_stripe_payments_foundation.sql` — Private `arcane_payments` schema, `wallets.sandbox_balance`, `payment_mode` isolation, `payment_sessions`, webhook deduplication, and atomic card checkout RPCs.
2. `supabase/migrations/202612270007_wallet_deposits.sql` — Min/max enforced wallet deposit sessions, mode-isolated crediting, and server-gated sandbox wallet checkout.
3. `supabase/migrations/202612270008_stripe_escrow_integration.sql` — Card & sandbox TradeShield escrow lifecycle, tiered seller commission deduction (8%/7%/6%/5%), and dispute/chargeback holds.
4. `supabase/migrations/202612270009_stripe_refunds.sql` — Crash-safe two-phase Stripe refunds for cancellations, disputes, admin refunds, and `charge.refunded` webhook sync.
5. `supabase/migrations/202612270010_seller_payouts_connect.sql` — Mode-isolated Stripe Connect Express onboarding accounts, two-phase seller payout reservation/rollback, and payout webhooks.
6. `supabase/migrations/202612270011_fraud_admin_monitoring.sql` — Multi-signal fraud velocity & Radar alerts, chargeback evidence tracking, payment reconciliation views, and email outbox.

Run `supabase/preflight.sql` after applying to confirm zero `BLOCK` findings.

## 3. Local Sandbox Testing with Stripe CLI

1. Start the local API server and Vite frontend:
   ```powershell
   npm run dev:all
   ```
2. Forward Stripe Sandbox webhooks to your local raw-body webhook endpoint:
   ```powershell
   stripe listen --forward-to http://localhost:3001/api/stripe/webhook
   ```
3. Copy the printed `whsec_...` signing secret into `STRIPE_WEBHOOK_SECRET` in `.env` and restart `npm run dev:all`.
4. Recommended Stripe Sandbox webhook events to enable in your Stripe Dashboard endpoint (`https://zazastore.games/api/stripe/webhook`):
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded`
   - `checkout.session.async_payment_failed`
   - `checkout.session.expired`
   - `payment_intent.payment_failed`
   - `payment_intent.canceled`
   - `charge.refunded`
   - `charge.dispute.created`
   - `charge.dispute.updated`
   - `charge.dispute.closed`
   - `account.updated`
   - `transfer.reversed`
   - `payout.paid`
   - `payout.failed`

## 4. Security Architecture Summary

- **Zero-trust pricing & mode isolation**: All USD totals are calculated from PostgreSQL on the server; `payment_mode` (`sandbox` vs `live`) is derived strictly from `STRIPE_SECRET_KEY` and enforced in every DB RPC and webhook `livemode` check.
- **Session & AAL2 enforcement**: Every `/api/payments/*` endpoint cryptographically verifies the Supabase JWT and cross-checks `auth.sessions` and `auth.mfa_factors` via `payments_verify_actor_session`. Admin payment operations require an unbanned admin with verified TOTP MFA at `aal2`.
- **Private schema lockdown**: All `payments_*` service-role RPCs and `arcane_payments.*` tables are revoked from `public`, `anon`, and `authenticated`.
- **Duplicate payment & race protection**: Client `checkoutKey` + Stripe `idempotencyKey` + unique DB indexes + advisory locks + automatic immediate Stripe refund if an exclusive listing sells out mid-checkout.
